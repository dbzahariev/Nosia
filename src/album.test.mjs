import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const serviceSource = await readFile(new URL('./album.service.ts', import.meta.url), 'utf8');
const componentSource = await readFile(new URL('./album.component.ts', import.meta.url), 'utf8');
function signal(initial) {
  let value = initial;
  const read = () => value;
  read.set = next => { value = next; };
  read.update = fn => { value = fn(value); };
  return read;
}
function load(source, angular, globals = {}) {
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true
  } }).outputText;
  const exports = {};
  vm.runInNewContext(js, { exports, Blob, signal, Error, Date, ...globals,
    require: name => name === '@angular/core' ? {
      Injectable: () => value => value, Component: () => value => value,
      ViewChild: () => () => {}, signal, input: signal, effect() {}, ...angular
    } : {} });
  return exports;
}

// Small test-only IndexedDB double: asynchronous requests, shared persistence,
// serialized transactions, structured cloning and atomic commit/rollback.
// No dependency or production storage implementation is replaced by it.
function indexedDatabase() {
  const state = { stores: new Map(), queue: Promise.resolve(), created: false, failOpen: false, failWrite: false, failCommit: false };
  const connections = [];
  const api = {
    open(name, version) {
      assert.equal(name, 'nosia-album'); assert.equal(version, 1);
      const request = {};
      setImmediate(() => {
        if (state.failOpen) { request.error = new Error('Storage unavailable'); request.onerror(); return; }
        const db = {
          close() {},
          createObjectStore(name) { state.stores.set(name, new Map()); },
          transaction(names, mode) {
            const jobs = []; const tx = {}; let aborted = false; let local;
            tx.abort = () => { aborted = true; };
            tx.objectStore = name => {
              assert.ok(names.includes(name));
              const requestFor = (operation, key, value) => {
                const req = {};
                jobs.push(() => {
                  try {
                    if (mode === 'readwrite' && ['put', 'add', 'delete'].includes(operation) && state.failWrite) {
                      state.failWrite = false; throw new Error('QuotaExceededError');
                    }
                    const store = local.get(name);
                    if (operation === 'get') req.result = structuredClone(store.get(key));
                    if (operation === 'getAll') req.result = structuredClone([...store.values()]);
                    if (operation === 'delete') store.delete(key);
                    if (operation === 'add' || operation === 'put') {
                      const id = name === 'images' ? value.id : value.key;
                      if (operation === 'add' && store.has(id)) throw new Error('ConstraintError');
                      store.set(id, structuredClone(value));
                    }
                    req.onsuccess?.();
                  } catch (error) { req.error = error; tx.error = error; aborted = true; req.onerror?.(); }
                });
                return req;
              };
              return {
                get: key => requestFor('get', key), getAll: () => requestFor('getAll'),
                add: value => requestFor('add', null, value), put: value => requestFor('put', null, value),
                delete: key => requestFor('delete', key)
              };
            };
            state.queue = state.queue.then(() => new Promise(resolve => {
              local = structuredClone(state.stores);
              const pump = () => {
                if (aborted) { tx.onabort?.(); resolve(); return; }
                const job = jobs.shift();
                if (job) { job(); setImmediate(pump); return; }
                if (state.failCommit && mode === 'readwrite') {
                  state.failCommit = false; tx.error = new Error('Commit failed'); tx.onabort?.();
                } else { if (mode === 'readwrite') state.stores = local; tx.oncomplete?.(); }
                resolve();
              };
              setImmediate(pump);
            }));
            return tx;
          }
        };
        connections.push(db); request.result = db;
        if (!state.created) { request.onupgradeneeded(); state.created = true; }
        request.onsuccess();
      });
      return request;
    }
  };
  const { AlbumService } = load(serviceSource, {}, { indexedDB: api, fetch() { throw new Error('Network forbidden'); } });
  return { state, api, connections, create: () => new AlbumService() };
}
const draft = (id = crypto.randomUUID()) => ({
  id, image: new Blob(['original encoded bytes'], { type: 'image/webp' }),
  generatedAt: '2026-12-04T10:00:00.000Z', pose: 'templates/pose-01.png', colorHex: '#273731',
  style: 'preserve', glasses: { mode: 'auto', detected: 'yes' }, seed: '42',
  prompt: 'The exact submitted English prompt', appVersion: '0.14.0'
});

test('album creates/reads original Blob records and whitelists metadata without credentials or original photos', async () => {
  const f = indexedDatabase(), album = f.create(), input = draft();
  const saved = await album.add({ ...input, originalPhoto: 'must not persist', API_KEY: 'must not persist' });
  assert.equal(saved.name, 'Знаменосец 001'); assert.equal(saved.id, input.id);
  const actual = await album.get(input.id);
  assert.equal(actual.mimeType, 'image/webp'); assert.equal(await actual.image.text(), 'original encoded bytes');
  for (const key of ['generatedAt', 'pose', 'colorHex', 'style', 'seed', 'prompt', 'appVersion']) assert.equal(actual[key], input[key]);
  assert.equal(actual.glasses.mode, 'auto'); assert.equal(actual.glasses.detected, 'yes');
  assert.equal(actual.API_KEY, undefined); assert.equal(actual.originalPhoto, undefined);
  assert.equal((await album.getAll()).length, 1); assert.equal(await album.get('missing'), undefined);
});

test('sequence persists across service instances and deletions never reuse numbers', async () => {
  const f = indexedDatabase(), first = f.create();
  const one = await first.add(draft()), two = await first.add(draft());
  await first.delete(two.id); await first.delete(one.id);
  const next = await f.create().add(draft());
  assert.equal(next.name, 'Знаменосец 003'); assert.notEqual(next.id, one.id);
  assert.equal((await f.create().getAll()).length, 1);
});

test('simultaneous duplicate deliveries are idempotent and numbering is atomic across tabs', async () => {
  const f = indexedDatabase(), input = draft('same-request');
  const [a, b] = await Promise.all([f.create().add(input), f.create().add(input)]);
  assert.equal(a.id, b.id); assert.equal(a.number, b.number);
  const [two, three] = await Promise.all([f.create().add(draft()), f.create().add(draft())]);
  assert.deepEqual([two.number, three.number], [2, 3]);
  assert.equal((await f.create().getAll()).length, 3);
});

test('rename/delete are local, preserve image bytes/sequence, and newest records come first', async () => {
  const f = indexedDatabase(), album = f.create();
  const first = await album.add(draft());
  const second = await album.add({ ...draft(), generatedAt: '2026-12-04T11:00:00.000Z' });
  await album.rename(first.id, '  Моят герой  ');
  const renamed = await album.get(first.id);
  assert.equal(renamed.name, 'Моят герой'); assert.equal(await renamed.image.text(), await first.image.text());
  assert.deepEqual((await album.getAll()).map(r => r.id), [second.id, first.id]);
  await assert.rejects(album.rename(first.id, '  '));
  await assert.rejects(album.rename(first.id, 'x'.repeat(121)));
  await album.delete(second.id); assert.equal(await album.get(second.id), undefined);
  assert.equal((await album.getAll()).length, 1);
  assert.equal([...f.state.stores.keys()].sort().join(','), 'images,meta', 'No AI counters or quota stores');
});

for (const failure of ['failWrite', 'failCommit']) test(`${failure} rolls back image and sequence, and errors can be retried`, async () => {
  const f = indexedDatabase(), album = f.create(); f.state[failure] = true;
  await assert.rejects(album.add(draft()));
  assert.equal((await album.getAll()).length, 0); assert.equal(album.revision(), 0);
  assert.equal((await album.add(draft())).name, 'Знаменосец 001');
});

test('unavailable IndexedDB is reported and reopening recovers without network access', async () => {
  const f = indexedDatabase(), album = f.create(); f.state.failOpen = true;
  await assert.rejects(album.getAll()); f.state.failOpen = false;
  assert.equal((await album.add(draft())).number, 1);
  f.connections.at(-1).onversionchange(); assert.equal((await album.getAll()).length, 1);
});

test('separate browser/origin databases have independent numbering', async () => {
  const a = indexedDatabase(), b = indexedDatabase();
  await a.create().add(draft()); await a.create().add(draft());
  assert.equal((await b.create().add(draft())).name, 'Знаменосец 001');
});

function componentFixture() {
  const records = []; const deleted = []; const revoked = []; let confirmation = false; let nextUrl = 0;
  const album = {
    revision: signal(0), getAll: async () => records,
    delete: async id => { deleted.push(id); records.splice(records.findIndex(r => r.id === id), 1); },
    rename: async (id, name) => { records.find(r => r.id === id).name = name.trim(); }
  };
  const { AlbumComponent } = load(componentSource, { inject: () => album }, {
    confirm: () => confirmation,
    URL: { createObjectURL: () => 'blob:' + (++nextUrl), revokeObjectURL: url => revoked.push(url) },
    fetch() { throw new Error('Album operations must not contact Worker'); }
  });
  const c = new AlbumComponent();
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  c.viewer = { nativeElement: dialog };
  return { c, album, records, deleted, revoked, dialog, confirm: () => { confirmation = true; } };
}

test('album UI confirms deletion and releases URLs only when removed/destroyed, not on rename', async () => {
  const f = componentFixture(); f.records.push({ ...draft('one'), name: 'Знаменосец 001', mimeType: 'image/webp' });
  await f.c.refresh(); const card = f.c.items()[0];
  f.c.openPreview(card); assert.equal(f.dialog.open, true);
  await f.c.remove(card); assert.equal(f.deleted.length, 0);
  f.c.beginRename(card); f.c.draft.set('Ново име'); await f.c.rename(card.id); await f.c.refresh();
  assert.equal(f.c.items()[0].url, card.url); assert.equal(f.revoked.length, 0);
  assert.equal(f.c.filename(f.c.items()[0]), 'Ново име.webp');
  f.confirm(); await f.c.remove(card); await f.c.refresh();
  assert.equal(f.c.items().length, 0); assert.equal(f.dialog.open, false);
  assert.deepEqual(f.revoked, ['blob:1']);
  f.records.push({ ...draft('two'), name: 'Друго', mimeType: 'image/png' }); await f.c.refresh();
  f.c.ngOnDestroy(); assert.deepEqual(f.revoked, ['blob:1', 'blob:2']);
});

test('album UI handles storage errors and offers BG/EN labels without any network calls', async () => {
  const f = componentFixture();
  assert.equal(f.c.t('title'), 'Моят албум'); f.c.language.set('en'); assert.equal(f.c.t('title'), 'My Album');
  f.album.getAll = async () => { throw new Error('IDB failed'); };
  await f.c.refresh(); assert.equal(f.c.error(), true); assert.equal(f.c.loading(), false);
  f.album.getAll = async () => []; await f.c.refresh(); assert.equal(f.c.error(), false);
});

test('a late album load after component teardown cannot create leaked object URLs', async () => {
  const f = componentFixture(); let resolve;
  f.album.getAll = () => new Promise(done => { resolve = done; });
  const pending = f.c.refresh(); f.c.ngOnDestroy();
  resolve([{ ...draft(), name: 'Late', mimeType: 'image/webp' }]); await pending;
  assert.equal(f.c.items().length, 0); assert.equal(f.revoked.length, 0);
});
