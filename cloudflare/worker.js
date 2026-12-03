import { secureRequest, readBody, positive } from './security.mjs';
export { RequestGate } from './security.mjs';
const MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const DEFAULT_DAILY_LIMIT = 50;
const DEFAULT_USER_DAILY_LIMIT = 5;
const MAX_PROMPT_LENGTH = 5000;
const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TEST_USERS = ["test_user_dev", "test_user_prod"];
const DEFAULT_TEST_LIMITS = { test_user_dev: 10, test_user_prod: 5 };

export default { fetch(request, env) { return secureRequest(request, env, handleAuthorized); } };
async function handleAuthorized(request, env, identity) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "NOSIA AI", version: "0.2.5", managedTestLimits: true }, {
        headers: { "Cache-Control": "no-store" }
      });
    }

    if (url.pathname === "/admin/limits") {
      if (!isAuthorized(request, env.DEV_ADMIN_SECRET)) return jsonError("Unauthorized", 401);
      if (!env.USAGE_LIMITER) return jsonError("Usage limiter is not configured", 503);
      if (!["GET", "PUT"].includes(request.method)) return jsonError("Method not allowed", 405);
      if (request.method === "GET") return env.USAGE_LIMITER.getByName("global").fetch("https://usage-limiter/limits");
      let body;
      try { body = new TextDecoder().decode(await readBody(request, 1024, positive(env.UPLOAD_TIMEOUT_MS, 20000))); }
      catch (error) { return jsonError(error.message, error.status || 400); }
      try { JSON.parse(body); } catch { return jsonError("Invalid JSON", 400); }
      return env.USAGE_LIMITER.getByName("global").fetch("https://usage-limiter/limits", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body
      });
    }

    if (request.method === "GET" && url.pathname === "/admin/stats") {
      if (!isAuthorized(request, env.ADMIN_SECRET)) {
        return jsonError("Unauthorized", 401);
      }
      if (!env.USAGE_LIMITER) {
        return jsonError("Usage limiter is not configured", 503);
      }
      const response = await env.USAGE_LIMITER.getByName("global").fetch(
        "https://usage-limiter/stats"
      );
      if (!response.ok) return response;
      const stats = await response.json();
      return Response.json({ ...stats, cloudflare: await readCloudflareUsage(env, stats.day) }, {
        headers: { "Cache-Control": "no-store" }
      });
    }

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(renderTestPage(), {
        headers: { "Content-Type": "text/html; charset=UTF-8", "Cache-Control": "no-store" }
      });
    }

    if (request.method !== "POST") {
      return jsonError("Method not allowed", 405, { allow: "GET, POST" });
    }

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (contentLength > positive(env.MAX_REQUEST_BYTES, 24 * 1024 * 1024)) return jsonError("Request body exceeds 24 MB", 413);

    let reservation = null;
    let limiter = null;
    const startedAt = Date.now();

    try {
      const type = request.headers.get('Content-Type') || '';
      if (!type.toLowerCase().startsWith('multipart/form-data;')) return jsonError('Expected multipart/form-data', 415);
      let data;
      try {
        const bytes = await readBody(request, positive(env.MAX_REQUEST_BYTES, 24 * 1024 * 1024), positive(env.UPLOAD_TIMEOUT_MS, 20000));
        data = await new Response(bytes, { headers: { 'Content-Type': type } }).formData();
      } catch (error) { return jsonError(error.message || 'Invalid multipart body', error.status || 400); }

      const prompt = String(data.get("prompt") || "").trim();
      if (!prompt) return jsonError("Prompt is required", 400);
      if (prompt.length > MAX_PROMPT_LENGTH) {
        return jsonError(`Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer`, 413);
      }

      if (!env.AI || typeof env.AI.run !== "function") {
        return jsonError("Workers AI binding (AI) is not configured", 503);
      }
      if (!env.USAGE_LIMITER) {
        return jsonError("Usage limiter binding (USAGE_LIMITER) is not configured", 503);
      }

      const maxImageBytes = readPositiveInt(env.MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES);
      const references = [];
      const imageDimensions = [];

      for (let index = 0; index < 4; index += 1) {
        const file = getReferenceFile(data, index);
        if (!file) continue;

        if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
          return jsonError(`Reference ${index + 1}: use PNG, JPEG or WebP`, 415);
        }
        if (file.size > maxImageBytes) {
          return jsonError(`Reference ${index + 1}: file exceeds the ${formatBytes(maxImageBytes)} limit`, 413);
        }

        const dimensions = await getImageDimensions(file);
        if (!dimensions) {
          return jsonError(`Reference ${index + 1}: image dimensions could not be read`, 400);
        }
        if (dimensions.width >= 512 || dimensions.height >= 512) {
          return jsonError(`Reference ${index + 1}: FLUX.2 Klein 4B requires reference images smaller than 512 × 512 pixels`, 400);
        }

        references.push({ file, index: references.length });
        imageDimensions.push(dimensions);
      }

      const aspect = chooseAspect(String(data.get("aspectRatio") || "auto"), imageDimensions);
      const { width, height } = dimensionsForAspect(aspect);
      const suppliedSeed = String(data.get("seed") || "").trim();
      const seed = suppliedSeed === "" ? randomSeed() : Number(suppliedSeed);

      if (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647) {
        return jsonError("Seed must be an integer between 0 and 2147483647", 400);
      }

      const userId = identity;

      // Fail closed: never start a paid AI request when usage data is unavailable.
      const neuronUsage = await readCloudflareUsage(env, new Date().toISOString().slice(0, 10));
      if (!neuronUsage.available) {
        return Response.json({
          error: "Generation is temporarily paused because daily Neurons usage could not be verified.",
          code: "NEURON_USAGE_UNAVAILABLE"
        }, { status: 503, headers: { "Cache-Control": "no-store" } });
      }
      if (neuronUsage.usedNeurons >= neuronUsage.stopAtNeurons) {
        return Response.json({
          error: "NOSIA has reached its daily safety limit. Generation will resume when the daily allowance resets.",
          code: "DAILY_NEURON_SAFETY_LIMIT",
          usedNeurons: neuronUsage.usedNeurons,
          dailyNeuronLimit: neuronUsage.dailyLimit,
          stopAtNeurons: neuronUsage.stopAtNeurons,
          stopPercent: neuronUsage.stopPercent,
          remainingBeforeStop: 0
        }, { status: 429, headers: { "Cache-Control": "no-store" } });
      }

      const requestId = crypto.randomUUID();
      limiter = env.USAGE_LIMITER.getByName("global");

      const reserveResponse = await limiter.fetch("https://usage-limiter/reserve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          userId,
          dailyLimit: readPositiveInt(env.DAILY_GENERATION_LIMIT, DEFAULT_DAILY_LIMIT),
          userDailyLimit: readPositiveInt(env.USER_DAILY_GENERATION_LIMIT, DEFAULT_USER_DAILY_LIMIT),
          seed,
          width,
          height
        })
      });
      const reserveResult = await reserveResponse.json();

      if (!reserveResponse.ok) {
        return Response.json(reserveResult, {
          status: reserveResponse.status,
          headers: { "Cache-Control": "no-store" }
        });
      }
      reservation = { requestId, userId };

      const modelForm = new FormData();
      modelForm.append("prompt", prompt);
      modelForm.append("width", String(width));
      modelForm.append("height", String(height));
      modelForm.append("seed", String(seed));

      for (const { file, index } of references) {
        modelForm.append(`input_image_${index}`, file, file.name || `reference-${index + 1}`);
      }

      const modelRequest = new Response(modelForm);
      const result = await env.AI.run(MODEL, {
        multipart: {
          body: modelRequest.body,
          contentType: modelRequest.headers.get("content-type")
        }
      });

      if (!result || typeof result.image !== "string" || !result.image) {
        throw new Error("Workers AI returned an empty or unsupported image response");
      }

      const imageBytes = Uint8Array.from(atob(result.image), character => character.charCodeAt(0));
      const filename = `nosia-${new Date().toISOString().replace(/[:.]/g, "-")}-${requestId.slice(0, 8)}.png`;
      const durationMs = Date.now() - startedAt;

      await limiter.fetch("https://usage-limiter/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, durationMs })
      });
      reservation = null;

      return new Response(imageBytes, {
        headers: {
          "Content-Type": "image/png",
          "Content-Disposition": `inline; filename="${filename}"`,
          "X-Nosia-Filename": filename,
          "X-Nosia-Seed": String(seed),
          "X-Nosia-Width": String(width),
          "X-Nosia-Height": String(height),
          "X-Nosia-Request-Id": requestId,
          "Cache-Control": "no-store"
        }
      });
    } catch (error) {
      if (reservation && limiter) {
        try {
          await limiter.fetch("https://usage-limiter/release", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requestId: reservation.requestId,
              userId: reservation.userId,
              durationMs: Date.now() - startedAt,
              error: safeErrorMessage(error)
            })
          });
        } catch {
          // Preserve the original generation error if usage logging also fails.
        }
      }

      return jsonError("Image generation failed. Check the Worker logs for details.", 500);
    }
}

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function isAuthorized(request, secret) {
  if (!secret) return false;
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  return token === secret;
}

function jsonError(message, status, extraHeaders = {}) {
  return Response.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders }
  });
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}

function readPositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function normalizeUserId(value) {
  const userId = String(value || "test_user_prod").trim();
  if (!userId || userId.length > 128 || !/^[a-zA-Z0-9._:@-]+$/.test(userId)) {
    throw new Error("Invalid user identifier");
  }
  return userId === "test-user" ? "test_user_dev" : userId;
}

function getReferenceFile(data, index) {
  const candidates = index === 0
    ? ["image0", "image_0", "input_image_0", "image"]
    : [`image${index}`, `image_${index}`, `input_image_${index}`];

  for (const key of candidates) {
    const value = data.get(key);
    if (value instanceof File && value.size > 0) return value;
  }
  return null;
}

function chooseAspect(requested, references) {
  if (requested === "square" || requested === "portrait" || requested === "landscape") {
    return requested;
  }
  if (references.length > 0) {
    const first = references[0];
    if (first.width > first.height) return "landscape";
    if (first.height > first.width) return "portrait";
  }
  return "square";
}

function dimensionsForAspect(aspect) {
  if (aspect === "portrait") return { width: 768, height: 1024 };
  if (aspect === "landscape") return { width: 1024, height: 768 };
  return { width: 1024, height: 1024 };
}

function randomSeed() {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0] % 2147483648;
}

function formatBytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function getImageDimensions(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.type === "image/png") return readPngDimensions(bytes);
  if (file.type === "image/jpeg") return readJpegDimensions(bytes);
  if (file.type === "image/webp") return readWebpDimensions(bytes);
  return null;
}

function readPngDimensions(bytes) {
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function readJpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;

  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;

    if (sofMarkers.has(marker)) {
      if (segmentLength < 7) return null;
      return {
        height: (bytes[offset + 3] << 8) | bytes[offset + 4],
        width: (bytes[offset + 5] << 8) | bytes[offset + 6]
      };
    }
    offset += segmentLength;
  }
  return null;
}

function readWebpDimensions(bytes) {
  if (bytes.length < 30 ||
      String.fromCharCode(...bytes.slice(0, 4)) !== "RIFF" ||
      String.fromCharCode(...bytes.slice(8, 12)) !== "WEBP") return null;

  const chunk = String.fromCharCode(...bytes.slice(12, 16));
  if (chunk === "VP8X") {
    return {
      width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
      height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16)
    };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    return {
      width: ((bytes[26] & 0x3f) << 8) | bytes[27],
      height: ((bytes[28] & 0x3f) << 8) | bytes[29]
    };
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
    return {
      width: 1 + (((b2 & 0x3f) << 8) | b1),
      height: 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))
    };
  }
  return null;
}

function renderTestPage() {
  return `<!doctype html>
<html lang="bg">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NOSIA AI v0.2.5</title></head>
<body style="font-family:Arial;max-width:680px;margin:32px auto;padding:0 16px">
  <h1>NOSIA AI v0.2.5</h1>
  <p>Тестова форма. За интеграция изпращайте multipart/form-data от защитения backend на NOSIA.</p>
  <form id="generate" method="POST" enctype="multipart/form-data">
    <label>Тестова парола:</label><br>
    <input id="credential" type="password" autocomplete="off" required><br><br>
    <label>Prompt:</label><br>
    <textarea name="prompt" rows="6" style="width:100%" required></textarea><br><br>
    <label>Референции (до 4 изображения, всяко под 512 × 512 px):</label><br>
    <input type="file" name="image0" accept="image/png,image/jpeg,image/webp"><br>
    <input type="file" name="image1" accept="image/png,image/jpeg,image/webp"><br>
    <input type="file" name="image2" accept="image/png,image/jpeg,image/webp"><br>
    <input type="file" name="image3" accept="image/png,image/jpeg,image/webp"><br><br>
    <label>Формат:</label><br>
    <select name="aspectRatio">
      <option value="auto" selected>Автоматично според референцията (или квадрат)</option>
      <option value="square">Квадрат</option>
      <option value="portrait">Портрет</option>
      <option value="landscape">Пейзаж</option>
    </select><br><br>
    <label>Seed (по желание; празно = случаен):</label><br>
    <input name="seed" type="number" min="0" max="2147483647"><br><br>
    <button type="submit">Генерирай</button>
  </form>
  <p style="color:#666;font-size:13px">Резултатът се връща като PNG с уникално име. Дневните лимити се управляват от локалния административен панел. Броячите се обновяват по UTC.</p>
  <p id="status" role="status"></p>
  <script>
  document.getElementById('generate').addEventListener('submit', async function(event) {
    event.preventDefault();
    const status = document.getElementById('status');
    const button = this.querySelector('button'); button.disabled = true;
    try {
      const response = await fetch('/', { method: 'POST', headers: { Authorization: 'Bearer ' + document.getElementById('credential').value }, body: new FormData(this) });
      if (!response.ok) { const data = await response.json(); throw new Error(data.error || ('HTTP ' + response.status)); }
      const link = document.createElement('a'); const url = URL.createObjectURL(await response.blob());
      link.href = url; link.download = response.headers.get('X-Nosia-Filename') || 'nosia-hero.png';
      link.textContent = 'Download PNG'; status.replaceChildren(link);
      link.addEventListener('click', () => setTimeout(() => URL.revokeObjectURL(url), 1000), { once: true });
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  </script>
</body></html>`;
}

export class UsageLimiter {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const day = new Date().toISOString().slice(0, 10);
    const key = `usage:${day}`;

    if (url.pathname === "/limits" && ["GET", "PUT"].includes(request.method)) {
      let input;
      if (request.method === "PUT") {
        try { input = await request.json(); } catch { return jsonError("Invalid JSON", 400); }
        const maximum = readPositiveInt(this.env.DAILY_GENERATION_LIMIT, DEFAULT_DAILY_LIMIT);
        if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
            !input.limits || Object.keys(input.limits).length !== TEST_USERS.length ||
            TEST_USERS.some(user => !Number.isSafeInteger(input.limits[user]) || input.limits[user] < 0 || input.limits[user] > maximum)) {
          return jsonError(`Both user limits must be integers between 0 and ${maximum}`, 400);
        }
      }
      const result = await this.ctx.storage.transaction(async transaction => {
        const settings = await transaction.get("test-user-limits") || { revision: 0, limits: { ...DEFAULT_TEST_LIMITS } };
        if (input) {
          if (input.revision !== settings.revision) return { conflict: true };
          settings.limits = { ...input.limits };
          settings.revision += 1;
          await transaction.put("test-user-limits", settings);
        }
        const usage = await transaction.get(key) || emptyUsageState();
        return {
          day, revision: settings.revision,
          dailyLimit: readPositiveInt(this.env.DAILY_GENERATION_LIMIT, DEFAULT_DAILY_LIMIT), total: usage.total,
          users: TEST_USERS.map(userId => ({
            userId, limit: settings.limits[userId], used: usedByUser(usage, userId),
            remaining: Math.max(0, settings.limits[userId] - usedByUser(usage, userId))
          }))
        };
      });
      if (result.conflict) return jsonError("Limits were changed elsewhere. Refresh before saving.", 409);
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }

    if (url.pathname === "/stats" && request.method === "GET") {
      const state = await this.ctx.storage.get(key) || emptyUsageState();
      return Response.json({
        day,
        total: state.total,
        dailyLimit: readPositiveInt(this.env.DAILY_GENERATION_LIMIT, DEFAULT_DAILY_LIMIT),
        userDailyLimit: readPositiveInt(this.env.USER_DAILY_GENERATION_LIMIT, DEFAULT_USER_DAILY_LIMIT),
        users: state.users,
        errors: state.errors,
        recentEvents: state.events
      });
    }

    if (request.method !== "POST") return jsonError("Method not allowed", 405);
    const input = await request.json();

    if (url.pathname === "/reserve") {
      const result = await this.ctx.storage.transaction(async transaction => {
        const state = await transaction.get(key) || emptyUsageState();
        const userKey = `u:${input.userId}`;
        const userCount = usedByUser(state, input.userId);
        const settings = await transaction.get("test-user-limits");
        const userDailyLimit = TEST_USERS.includes(input.userId)
          ? (settings?.limits || DEFAULT_TEST_LIMITS)[input.userId] : input.userDailyLimit;
        if (state.total >= input.dailyLimit) {
          return { allowed: false, reason: "daily_limit", total: state.total, limit: input.dailyLimit };
        }
        if (userCount >= userDailyLimit) {
          return { allowed: false, reason: "user_daily_limit", userCount, limit: userDailyLimit };
        }

        state.total += 1;
        state.users[userKey] = (state.users[userKey] || 0) + 1;
        state.events.unshift({
          requestId: input.requestId,
          status: "processing",
          timestamp: new Date().toISOString(),
          seed: input.seed,
          width: input.width,
          height: input.height
        });
        state.events = state.events.slice(0, 50);
        await transaction.put(key, state);
        return { allowed: true, total: state.total, userCount: userCount + 1 };
      });

      if (!result.allowed) {
        return Response.json({
          error: result.reason === "daily_limit" ? "Daily NOSIA generation limit reached" : "Daily user generation limit reached",
          code: result.reason,
          ...result
        }, { status: 429 });
      }
      return Response.json(result);
    }

    if (url.pathname === "/complete" || url.pathname === "/release") {
      const failed = url.pathname === "/release";
      const result = await this.ctx.storage.transaction(async transaction => {
        const state = await transaction.get(key) || emptyUsageState();
        const event = state.events.find(item => item.requestId === input.requestId);
        if (event) {
          event.status = failed ? "failed" : "success";
          event.durationMs = input.durationMs;
          if (failed) {
            state.total = Math.max(0, state.total - 1);
            const userKey = input.userId ? `u:${input.userId}` : null;
            if (userKey && state.users[userKey]) {
              state.users[userKey] = Math.max(0, state.users[userKey] - 1);
            }
            state.errors += 1;
            event.error = String(input.error || "Generation failed").slice(0, 200);
          }
          await transaction.put(key, state);
        }
        return { ok: true };
      });
      return Response.json(result);
    }

    return jsonError("Not found", 404);
  }
}

function emptyUsageState() {
  return { total: 0, users: {}, errors: 0, events: [] };
}

function usedByUser(state, userId) {
  const current = state.users[`u:${userId}`] || 0;
  // The local proxy used this identity before DEV/PROD were separated.
  // Include its existing daily usage without copying or changing the total.
  return current + (userId === "test_user_dev" ? (state.users["u:test-user"] || 0) : 0);
}

function readPercentage(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : fallback;
}

async function readCloudflareUsage(env, day) {
  const dailyLimit = readPositiveInt(env.DAILY_NEURON_LIMIT, 10000);
  const stopPercent = readPercentage(env.NEURON_STOP_PERCENT, 80);
  const stopAtNeurons = Math.floor(dailyLimit * stopPercent / 100);
  const unavailable = reason => ({ available: false, day, dailyLimit, stopPercent, stopAtNeurons, usedNeurons: null, remainingNeurons: null, reason });
  if (!env.CF_ANALYTICS_TOKEN || !/^[a-f0-9]{32}$/i.test(env.CF_ACCOUNT_ID || "")) return unavailable("Analytics credentials not configured");
  try {
    const query = `{ viewer { accounts(filter: { accountTag: "${env.CF_ACCOUNT_ID}" }) {
      aiInferenceAdaptiveGroups(limit: 100, filter: { date: "${day}" }) {
        count sum { totalNeurons } dimensions { date modelId }
      }
    } } }`;
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.CF_ANALYTICS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return unavailable("Analytics HTTP " + response.status);
    const result = await response.json();
    if (result.errors?.length) return unavailable("Analytics GraphQL error");
    const accounts = result.data?.viewer?.accounts;
    const groups = accounts?.[0]?.aiInferenceAdaptiveGroups;
    if (accounts?.length !== 1 || !Array.isArray(groups) || groups.length >= 100) return unavailable("Analytics response missing or incomplete");
    if (groups.some(g => !Number.isFinite(g.sum?.totalNeurons) || g.sum.totalNeurons < 0 || !Number.isFinite(g.count) || g.count < 0)) return unavailable("Invalid analytics values");
    const usedNeurons = groups.reduce((sum, g) => sum + g.sum.totalNeurons, 0);
    const requests = groups.reduce((sum, g) => sum + g.count, 0);
    return { available: true, day, dailyLimit, stopPercent, stopAtNeurons, usedNeurons, remainingNeurons: Math.max(0, dailyLimit - usedNeurons), remainingBeforeStop: Math.max(0, stopAtNeurons - usedNeurons), usedPercent: usedNeurons / dailyLimit * 100, stopReached: usedNeurons >= stopAtNeurons, requests, averageNeurons: requests ? usedNeurons / requests : null, source: "Cloudflare GraphQL Analytics", estimated: true, fetchedAt: new Date().toISOString(), models: groups.map(g => ({ model: g.dimensions?.modelId, requests: g.count, neurons: g.sum.totalNeurons })) };
  } catch {
    return unavailable("Analytics request failed or timed out");
  }
}
