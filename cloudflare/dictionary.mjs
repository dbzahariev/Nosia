import { validateDictionary } from '../src/command-analysis/dictionary-validation.mjs';
import { readBody, positive } from './security.mjs';
import { normalizeSuggestionTerm } from '../src/command-analysis/suggestion-privacy.mjs';

const ROOT = '/api/nosia/admin/dictionary';
const MAX_BYTES = 262144;
const fields = new Set(['id','category','bg','en','aliases','action','hex','parent','articleEn','negativeBg','negationScope','shades']);
const categories = ['action','accessory','clothing','appearance','color','pose','modifier','negation','grammar','reference'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const response = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control':'no-store', ...headers } });
const validRevision = value => Number.isSafeInteger(value) && value >= 0;
const SUGGESTIONS = '/api/nosia/dictionary/suggestions';
const SUGGESTION_ORIGINS = new Set(['https://dbzahariev.github.io','https://nosia.dbzahariev.workers.dev']);

async function collectSuggestions(request, env, db, approvedOnly) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) throw fail('Нужни са JSON данни.');
  let input;
  try { input = JSON.parse(new TextDecoder().decode(await readBody(request,4096,positive(env.UPLOAD_TIMEOUT_MS,20000)))); }
  catch(error) { throw fail('Невалидни предложения.',error.status || 400); }
  if (!input || Array.isArray(input) || Object.keys(input).join(',') !== 'terms' || !Array.isArray(input.terms) ||
      input.terms.length > 10 || input.terms.some(term => typeof term !== 'string')) throw fail('Невалидни предложения.');
  const dictionary = publicDictionary(await load(db),approvedOnly);
  const known = new Set(dictionary.entries.flatMap(entry => [entry.bg,entry.en,...entry.aliases.bg,...entry.aliases.en])
    .flatMap(phrase => phrase.normalize('NFC').toLowerCase().match(/\p{L}+/gu) || []));
  const terms = new Map();
  for (const term of input.terms) {
    const normalized = normalizeSuggestionTerm(term);
    if (normalized && !known.has(normalized) && !terms.has(normalized)) terms.set(normalized,term.trim().normalize('NFC'));
  }
  const now = new Date().toISOString();
  const statements = [...terms].map(([normalized,term]) => db.prepare(`INSERT INTO dictionary_suggestions
    (term, normalized_term, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(normalized_term) DO UPDATE SET occurrence_count = occurrence_count + 1,
    last_seen_at = excluded.last_seen_at WHERE dictionary_suggestions.status = 'pending'`).bind(term,normalized,now,now));
  let accepted = 0;
  if (statements.length) {
    const results = await db.batch(statements);
    if (results.length !== statements.length || results.some(result => !result.success)) throw fail('Предложенията не са записани.',503);
    accepted = results.reduce((sum,result) => sum + Number(result.meta.changes),0);
  }
  return {accepted,ignored:input.terms.length-accepted};
}

export function validateRows(rows) {
  try { return checkedRows(rows); }
  catch(error) { throw fail(error instanceof Error ? error.message : 'Невалиден речник.'); }
}
function checkedRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000 || new TextEncoder().encode(JSON.stringify(rows)).length > MAX_BYTES)
    throw fail('Неподдържан размер на речника.');
  for (const row of rows) {
    if (!row || Object.keys(row).sort().join(',') !== 'active,approved,lexeme' || typeof row.active !== 'boolean' || typeof row.approved !== 'boolean' ||
        !row.lexeme || typeof row.lexeme !== 'object' || Object.keys(row.lexeme).some(key => !fields.has(key))) throw fail('Невалиден запис.');
    const e = row.lexeme;
    if (!categories.includes(e.category) || !e.aliases || Object.keys(e.aliases).sort().join(',') !== 'bg,en' ||
        ['bg','en'].some(lang => !Array.isArray(e.aliases[lang]) || e.aliases[lang].length > 40)) throw fail('Невалидни синоними.');
    if (e.category === 'modifier' && !['bright','shorter','longer','flagBearer'].includes(e.id)) throw fail('Неподдържан модификатор. Нова дума не добавя граматическо правило.');
    if (e.action !== undefined && e.category !== 'action' || e.negationScope !== undefined && e.category !== 'negation' ||
        e.hex !== undefined && e.category !== 'color' || e.negativeBg !== undefined && e.category !== 'action') throw fail('Неподдържана характеристика за категорията.');
  }
  // Validate both the complete namespace (including disabled aliases) and the effective dictionary.
  validateDictionary({ schemaVersion:1, revision:'validation', entries:rows.map(row => row.lexeme) });
  validateDictionary({ schemaVersion:1, revision:'validation', entries:rows.filter(row => row.active).map(row => row.lexeme) });
  return rows;
}

export function publicDictionary(snapshot, approvedOnly = false) {
  return validateDictionary({ schemaVersion:1, revision:String(snapshot.revision), entries:snapshot.rows.filter(row => row.active && (!approvedOnly || row.approved)).map(row => row.lexeme) });
}

async function load(db) {
  if (!db) throw fail('Облачният речник не е конфигуриран.', 503);
  const row = await db.prepare('SELECT revision, payload FROM dictionary_state WHERE id = 1').first();
  if (!row || !validRevision(row.revision)) throw fail('Речникът не е инициализиран.', 503);
  return { revision:row.revision, rows:validateRows(JSON.parse(row.payload)) };
}

async function save(db, expected, rows) {
  validateRows(rows);
  const result = await db.prepare('UPDATE dictionary_state SET payload = ?, revision = revision + 1 WHERE id = 1 AND revision = ?')
    .bind(JSON.stringify(rows), expected).run();
  if (!result.success) throw fail('Неуспешен запис в D1.', 503);
  if (result.meta.changes !== 1) throw fail('Речникът е променен от друг администратор. Обнови преди нов запис.', 409);
  return { revision:expected + 1, rows };
}

export function publication(dev, prod) {
  const merged = new Map(prod.rows.map(row => [row.lexeme.id, row]));
  const changes = [];
  for (const row of dev.rows.filter(row => row.approved)) {
    const previous = merged.get(row.lexeme.id);
    if (JSON.stringify(previous) !== JSON.stringify(row)) {
      changes.push({ id:row.lexeme.id, before:previous ?? null, after:row });
      merged.set(row.lexeme.id, row);
    }
  }
  const rows = [...merged.values()];
  validateRows(rows); // Partial approval cannot publish dangling parents or conflicting aliases.
  return { devRevision:dev.revision, prodRevision:prod.revision, changes, rows };
}

async function authorized(request, env) {
  const secret = env.DICTIONARY_ADMIN_SECRET;
  const others = [env.DEV_GENERATION_SECRET, env.PROD_GENERATION_SECRET, env.DEV_ADMIN_SECRET, env.ADMIN_SECRET];
  if (!secret || others.includes(secret)) throw fail('Нужен е отделен административен ключ за речника.', 503);
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') || '')?.[1] || '';
  const hash = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a,b] = await Promise.all([hash(token),hash(secret)]);
  let difference = 0;
  for (let i=0;i<a.length;i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

export async function dictionaryRequest(request, env) {
  const url = new URL(request.url), path = url.pathname;
  const isPublic = path === '/api/nosia/dictionary';
  const isProdSuggestion = path === SUGGESTIONS, isDevSuggestion = path === ROOT+'/suggestions';
  if (!isPublic && !isProdSuggestion && path !== ROOT && !path.startsWith(ROOT + '/')) return null;
  const origin = request.headers.get('Origin');
  const cors = isProdSuggestion ? { 'Vary':'Origin', ...(SUGGESTION_ORIGINS.has(origin) ? {'Access-Control-Allow-Origin':origin} : {}) } : {};
  let gate, lease;
  try {
    if (isProdSuggestion) {
      if (!SUGGESTION_ORIGINS.has(origin)) throw fail('Неразрешен произход.',403);
      if (!['POST','OPTIONS'].includes(request.method)) return response({error:'Непозволен метод.'},405,{...cors,Allow:'POST, OPTIONS'});
      if (!env.EDGE_RATE_LIMITER) throw fail('Защитата не е конфигурирана.',503);
      const allowed = await env.EDGE_RATE_LIMITER.limit({key:'suggestions:prod:'+(request.headers.get('CF-Connecting-IP') || 'unknown')});
      if (!allowed.success) return response({error:'Изчакай преди изпращане на предложения.'},429,{...cors,'Retry-After':'60'});
      if (request.method === 'OPTIONS') {
        if (request.headers.get('Access-Control-Request-Method') !== 'POST' ||
            (request.headers.get('Access-Control-Request-Headers') || '').split(',').some(header => header.trim() && header.trim().toLowerCase() !== 'content-type')) throw fail('Неразрешена заявка.',403);
        return response({},200,{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type'});
      }
      return response(await collectSuggestions(request,env,env.DICTIONARY_PROD,true),200,cors);
    }
    if (isPublic) {
      if (request.method !== 'GET') return response({error:'Публичният речник е само за четене.'}, 405, {Allow:'GET'});
      if (!env.EDGE_RATE_LIMITER || !(await env.EDGE_RATE_LIMITER.limit({key:'dictionary:' + (request.headers.get('CF-Connecting-IP') || 'unknown')})).success)
        return response({error:'Изчакай преди ново зареждане на речника.'}, 429, {'Access-Control-Allow-Origin':'*','Retry-After':'60'});
      return response(publicDictionary(await load(env.DICTIONARY_PROD),true), 200, {'Access-Control-Allow-Origin':'*','Cache-Control':'public, max-age=60'});
    }
    // Authorize before reading bodies or touching D1. No cross-origin administrative access.
    if (!await authorized(request, env)) {
      if (!env.EDGE_RATE_LIMITER) throw fail('Защитата не е конфигурирана.', 503);
      const allowed = await env.EDGE_RATE_LIMITER.limit({key:'dictionary-invalid:' + (request.headers.get('CF-Connecting-IP') || 'unknown')});
      return response({error:'Неразрешен административен достъп.'}, allowed.success ? 401 : 429);
    }
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) throw fail('Неразрешен произход.', 403);
    const methods = isDevSuggestion ? ['POST'] : path === ROOT ? ['GET','PUT'] : path === ROOT+'/read' || path === ROOT+'/preview' ? ['GET'] : path === ROOT+'/publish' ? ['POST'] : [];
    if (!methods.length) throw fail('Непознат адрес за речника.', 404);
    if (!methods.includes(request.method)) return response({error:'Непозволен метод.'}, 405, {Allow:methods.join(', ')});
    if (!env.REQUEST_GATE) throw fail('Административната защита не е конфигурирана.', 503);
    gate = env.REQUEST_GATE.getByName('global');
    const admitted = await gate.fetch('https://request-gate/acquire', {method:'POST', body:JSON.stringify({role:'limits-admin'})});
    if (!admitted.ok) return response({error:'Административният лимит е достигнат.'}, admitted.status, {'Retry-After':admitted.headers.get('Retry-After') || '60'});
    lease = (await admitted.json()).lease;
    if (isDevSuggestion) return response(await collectSuggestions(request,env,env.DICTIONARY_DEV,false));
    const dev = await load(env.DICTIONARY_DEV);
    if (path === ROOT+'/read') return response(publicDictionary(dev));
    if (path === ROOT && request.method === 'GET') return response(dev);
    if (path === ROOT+'/preview') {
      const plan = publication(dev, await load(env.DICTIONARY_PROD));
      return response({devRevision:plan.devRevision, prodRevision:plan.prodRevision, changes:plan.changes});
    }
    let input;
    try { input = JSON.parse(new TextDecoder().decode(await readBody(request, MAX_BYTES, positive(env.UPLOAD_TIMEOUT_MS,20000)))); }
    catch(error) { throw fail('Невалидни данни за речника.', error.status || 400); }
    if (path === ROOT) {
      if (!input || Object.keys(input).sort().join(',') !== 'revision,rows' || !validRevision(input.revision)) throw fail('Невалидна ревизия.');
      if (dev.revision !== input.revision) throw fail('Конфликт на ревизии. Обнови речника.',409);
      validateRows(input.rows);
      const ids = new Set(input.rows.map(row => row.lexeme.id));
      if (dev.rows.some(row => !ids.has(row.lexeme.id))) throw fail('Съществуващ запис не може да се изтрива или преименува. Използвай деактивиране.');
      return response(await save(env.DICTIONARY_DEV, input.revision, input.rows));
    }
    if (!input || Object.keys(input).sort().join(',') !== 'confirm,devRevision,prodRevision' || input.confirm !== true ||
        !validRevision(input.devRevision) || !validRevision(input.prodRevision)) throw fail('Потвърди конкретния преглед на промените.');
    const prod = await load(env.DICTIONARY_PROD);
    if (dev.revision !== input.devRevision || prod.revision !== input.prodRevision) throw fail('Промените са остарели. Прегледай ги отново.',409);
    const plan = publication(dev, prod);
    if (!plan.changes.length) return response({revision:prod.revision, published:0});
    const saved = await save(env.DICTIONARY_PROD, prod.revision, plan.rows);
    return response({revision:saved.revision, published:plan.changes.length});
  } catch(error) {
    return response({error:error.status ? error.message : 'Облачният речник е недостъпен.'}, error.status || 503, isPublic ? {'Access-Control-Allow-Origin':'*'} : cors);
  } finally {
    if (gate && lease) {
      try { await gate.fetch('https://request-gate/release', {method:'POST',body:JSON.stringify({lease})}); }
      catch { /* Existing manual recovery applies; do not expire running operations. */ }
    }
  }
}
