// Read-only public release verification. No UI clicks or AI requests.
// Usage: node scripts/verify-public-release.mjs <report-directory>
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const report = path.resolve(process.argv[2] || 'docs/reports/NOS-26/release-v0.15.0');
const expected = JSON.parse(await fs.readFile('package.json', 'utf8')).version;
const sites = [
  { name: 'github', url: 'https://dbzahariev.github.io/Nosia/' },
  { name: 'cloudflare', url: 'https://nosia.dbzahariev.workers.dev/' },
];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
for (const site of sites) {
  site.assets = [];
  site.excluded = [];
  const manifest = JSON.parse(await fs.readFile(path.join(report, site.name + '-assets.json'), 'utf8'));
  for (const asset of manifest) {
    // Repository directory placeholder; not referenced by the application.
    // Only this exact path is excluded. All other assets retain HTTP/hash checks.
    if (asset.file === 'templates/.gitkeep') {
      site.excluded.push({ file: asset.file, reason: 'Git directory placeholder; unused by application' });
      continue;
    }
    const url = new URL(asset.file, site.url);
    url.searchParams.set('release-check', expected);
    const response = await fetch(url, { signal: AbortSignal.timeout(30000), cache: 'no-store' });
    assert.equal(response.status, 200, site.name + ': ' + asset.file);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(sha(bytes), asset.sha256, site.name + ': asset hash ' + asset.file);
    site.assets.push({ file: asset.file, status: response.status, sha256: sha(bytes) });
  }
}

// Isolate each public origin: navigation must not reuse a previous rendered surface.
for (const site of sites) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'nosia-public-release-'));
  const browser = spawn(process.env.NOSIA_HEADLESS_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
    '--disable-background-networking', '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  let socket, send;
  try {
    let port;
    for (let i = 0; i < 150; i++) {
      try { port = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
      catch { await delay(100); }
    }
    assert(port, 'Headless browser unavailable');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data), item = pending.get(message.id);
      if (item) { pending.delete(message.id); message.error ? item.reject(Error(JSON.stringify(message.error))) : item.resolve(message.result); }
    };
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error('CDP timeout: ' + method)); }, 15000);
      pending.set(key, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
      socket.send(JSON.stringify({ id: key, method, params }));
    });
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    // Loading the frontend is allowed; AI endpoints and model downloads are blocked.
    await send('Network.setBlockedURLs', { urls: ['*generate*', '*api.nosia*', '*nosia-ai*', '*mediapipe*', '*storage.googleapis.com*'] });
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const targetUrl = site.url + '?release-check=' + expected;
    await send('Page.navigate', { url: targetUrl });
    let value;
    for (let i = 0; i < 100; i++) {
      const result = await send('Runtime.evaluate', { expression: `({title:document.title,header:document.querySelector('header')?.textContent || '',url:location.href,ready:document.readyState})`, returnByValue: true });
      value = result.result.value;
      if (value?.url === targetUrl && value.ready === 'complete' && value.header.includes('v' + expected + ' · ПРЕГЛЕД')) break;
      await delay(200);
    }
    assert.equal(value.url, targetUrl, site.name + ': current document URL');
    assert.equal(value.ready, 'complete', site.name + ': document loaded');
    assert.equal(value.title, 'Nosia – v' + expected, site.name + ': title');
    assert(value.header.includes('v' + expected + ' · ПРЕГЛЕД'), site.name + ': header');
    site.browser = { title: value.title, headerVersion: expected, url: value.url, ready: value.ready };
    // DOM version checks can finish before fonts/images have painted.
    await send('Runtime.evaluate', {
      expression: 'Promise.all([document.fonts.ready, ...[...document.images].map(i=>i.decode().catch(()=>{}))]).then(()=>new Promise(r=>setTimeout(r,500)))',
      awaitPromise: true,
    });
    const screenshot = await send('Page.captureScreenshot', { format: 'webp', quality: 90 });
    await fs.writeFile(path.join(report, site.name + '.webp'), Buffer.from(screenshot.data, 'base64'));
  } finally {
    if (send) try { await send('Browser.close'); } catch {}
    socket?.close();
    for (let i = 0; i < 30 && browser.exitCode === null; i++) await delay(100);
    if (browser.exitCode === null) {
      const kill = spawn('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      await new Promise(resolve => kill.on('exit', resolve));
    }
  }
}
await fs.writeFile(path.join(report, 'public-sites.json'), JSON.stringify({ checkedAt: new Date().toISOString(), version: expected, sites }, null, 2) + '\n');
console.log(JSON.stringify({ pass: true, version: expected, sites: sites.map(site => ({ name: site.name, assets: site.assets.length, browser: site.browser })) }));
