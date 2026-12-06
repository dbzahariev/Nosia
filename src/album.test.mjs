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
  vm.runInNewContext(js, { exports, Blob, crypto, AbortController, signal, Error, Date, ...globals,
    require: name => name === '@angular/core' ? {
      Injectable: () => value => value, Component: () => value => value,
      ViewChild: () => () => {}, signal, input: signal, output: () => ({ emit() {} }), effect() {}, ...angular
    } : {} });
  return exports;
}

// Small test-only IndexedDB double: asynchronous requests, shared persistence,
// serialized transactions, structured cloning and atomic commit/rollback.
// No dependency or production storage implementation is replaced by it.
function indexedDatabase() {
  const state = { stores: new Map(), queue: Promise.resolve(), version: 0, uniqueNames: false, failOpen: false, failWrite: false, failCommit: false, failUpgrade: false };
  const connections = [];
  const api = {
    open(name, version) {
      assert.equal(name, 'nosia-album'); assert.equal(version, 3);
      const request = {};
      setImmediate(() => {
        if (state.failOpen) { request.error = new Error('Storage unavailable'); request.onerror(); return; }
        const db = {
          close() {},
          createObjectStore(name) { state.stores.set(name, new Map()); },
          transaction(names, mode) {
            const jobs = []; const tx = {}; let aborted = false; let local; let newIndex = false;
            tx.abort = () => { aborted = true; };
            tx.objectStore = name => {
              assert.ok(names.includes(name));
              const requestFor = (operation, key, value) => {
                const req = {};
                jobs.push(() => {
                  try {
                    if (mode === 'readwrite' && ['put', 'add', 'delete'].includes(operation) &&
                        (state.failWrite || state.failStore === name)) {
                      state.failWrite = false; throw new Error('QuotaExceededError');
                    }
                    const store = local.get(name);
                    if (operation === 'get') req.result = structuredClone(store.get(key));
                    if (operation === 'getAll') req.result = structuredClone([...store.values()]);
                    if (operation === 'delete') store.delete(key);
                    if (operation === 'add' || operation === 'put') {
                      const id = name === 'meta' ? value.key : value.id;
                      if (operation === 'add' && store.has(id)) throw new Error('ConstraintError');
                      if (name === 'images' && (state.uniqueNames || newIndex) && value.nameKey !== undefined &&
                          [...store.values()].some(record => record.id !== id && record.nameKey === value.nameKey)) throw new Error('ConstraintError');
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
                delete: key => requestFor('delete', key),
                createIndex(index, key, options) {
                  assert.equal(index, 'nameKey'); assert.equal(key, 'nameKey'); assert.equal(options.unique, true);
                  newIndex = true;
                }
              };
            };
            state.queue = state.queue.then(() => new Promise(resolve => {
              local = structuredClone(state.stores);
              const pump = () => {
                if (aborted) { tx.onabort?.(); resolve(); return; }
                const job = jobs.shift();
                if (job) { job(); setImmediate(pump); return; }
                if ((state.failCommit && mode === 'readwrite') || (state.failUpgrade && mode === 'versionchange')) {
                  state.failCommit = false; state.failUpgrade = false; tx.error = new Error('Commit failed'); tx.onabort?.();
                } else {
                  if (mode !== 'readonly') { state.stores = local; state.uniqueNames ||= newIndex; }
                  tx.oncomplete?.();
                }
                resolve();
              };
              setImmediate(pump);
            }));
            return tx;
          }
        };
        connections.push(db); request.result = db;
        if (state.version < version) {
          const previousStores = structuredClone(state.stores);
          const upgrade = db.transaction(['images', 'meta', 'originals'], 'versionchange');
          request.transaction = upgrade;
          upgrade.oncomplete = () => { state.version = version; request.onsuccess(); };
          upgrade.onabort = () => { state.stores = previousStores; request.error = upgrade.error; request.onerror(); };
          request.onupgradeneeded({ oldVersion: state.version });
        } else request.onsuccess();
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
  const context={shirt:'#123456',trousers:'#654321',API_KEY:'must not persist',vest:'invalid'};
  const saved = await album.add({ ...input, promptBg:'Запазен контекст, не превод',editorColors:context, originalPhoto: 'must not persist', API_KEY: 'must not persist' });
  context.shirt='#FFFFFF';
  assert.equal(saved.name, 'Знаменосец 001'); assert.equal(saved.id, input.id);
  const actual = await album.get(input.id);
  assert.equal(actual.mimeType, 'image/webp'); assert.equal(await actual.image.text(), 'original encoded bytes');
  for (const key of ['generatedAt', 'pose', 'colorHex', 'style', 'seed', 'prompt', 'appVersion']) assert.equal(actual[key], input[key]);
  assert.equal(actual.glasses.mode, 'auto'); assert.equal(actual.glasses.detected, 'yes');
  assert.equal(actual.API_KEY, undefined); assert.equal(actual.originalPhoto, undefined);
  assert.equal(actual.promptBg,'Запазен контекст, не превод');
  assert.deepEqual(JSON.parse(JSON.stringify(actual.editorColors)),{shirt:'#123456',trousers:'#654321'});
  const reopened=await f.create().get(input.id);assert.equal(reopened.promptBg,actual.promptBg);assert.deepEqual(reopened.editorColors,actual.editorColors);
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
  assert.equal([...f.state.stores.keys()].sort().join(','), 'images,meta,originals', 'No AI counters or quota stores');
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
  const records = []; const deleted = []; const revoked = []; const urlBlobs = []; const questions = []; let confirmation = false; let nextUrl = 0;
  const album = {
    revision: signal(0), getAll: async () => records,
    getOriginalLinks: async id => records.filter(record => record.originalId === id),
    delete: async id => { deleted.push(id); records.splice(records.findIndex(r => r.id === id), 1); },
    rename: async (id, name) => { records.find(r => r.id === id).name = name.trim(); }
  };
  const { AlbumComponent } = load(componentSource, { inject: () => album }, {
    confirm: question => { questions.push(question); return confirmation; },
    URL: { createObjectURL: blob => { urlBlobs.push(blob); return 'blob:' + (++nextUrl); }, revokeObjectURL: url => revoked.push(url) },
    fetch() { throw new Error('Album operations must not contact Worker'); }
  });
  const c = new AlbumComponent();
  const dialog = { open: false, getBoundingClientRect: () => ({left:10,top:10,right:500,bottom:500}), showModal() { this.open = true; }, close() { this.open = false; } };
  c.viewer = { nativeElement: dialog };
  return { c, album, records, deleted, revoked, urlBlobs, questions, dialog, confirm: () => { confirmation = true; } };
}

test('album reuse button has BG/EN labels, emits the selected record, and does not write storage', async () => {
  const f = componentFixture(), events = [];
  const record = { ...draft('reuse-one'), name: 'Saved', mimeType: 'image/webp' };
  f.records.push(record); await f.c.refresh(); f.c.openPreview(f.c.items()[0]);
  assert.equal(f.c.t('reuse'), 'Възстанови промпта и настройките');
  f.c.language.set('en'); assert.equal(f.c.t('reuse'), 'Restore prompt and settings');
  f.c.reuse.emit = item => events.push(item);
  f.c.reuse.emit(f.c.selected());
  assert.equal(events[0].id, record.id); assert.equal(events[0].prompt, record.prompt);
  assert.equal(f.records[0], record); assert.equal(f.deleted.length, 0);
  assert.equal(f.dialog.open, true, 'Parent closes only after accepting the restoration');
  assert.ok(componentSource.includes('(click)="reuse.emit(item)"'));
});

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

test('automatic naming skips a manually occupied next number and never reuses a deleted number', async () => {
  const f = indexedDatabase(), album = f.create();
  await album.add(draft()); const second = await album.add(draft());
  await album.rename(second.id, '  зНаМеНоСеЦ 003  ');
  const third = await album.add(draft()); assert.equal(third.name, 'Знаменосец 004');
  await album.delete(third.id);
  assert.equal((await f.create().add(draft())).name, 'Знаменосец 005');
});

test('manual rename rejects another image name ignoring case/edge whitespace, but accepts own name', async () => {
  const f = indexedDatabase(), album = f.create();
  const a = await album.add(draft()), b = await album.add(draft());
  await assert.rejects(album.rename(b.id, '  зНАМЕНОСЕЦ 001  '), /ALBUM_NAME_EXISTS/);
  assert.equal((await album.get(b.id)).name, b.name);
  await album.rename(a.id, a.name);
  await album.rename(a.id, '  зНАМЕНОСЕЦ 001  ');
  assert.equal((await album.get(a.id)).nameKey, 'знаменосец 001');
  assert.equal((await album.getAll()).length, 2);
});

test('concurrent tab renames to equivalent names permit exactly one writer', async () => {
  const f = indexedDatabase(), first = f.create(), second = f.create();
  const a = await first.add(draft()), b = await second.add(draft());
  const outcomes = await Promise.allSettled([first.rename(a.id, 'Моят герой'), second.rename(b.id, ' МОЯТ ГЕРОЙ ')]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(outcomes.find(r => r.status === 'rejected').reason.message, /ALBUM_NAME_EXISTS/);
  const records = await first.getAll(); assert.equal(new Set(records.map(r => r.nameKey)).size, 2);
});

for (const renameFirst of [true, false]) test(`concurrent add/rename serialize safely (rename first: ${renameFirst})`, async () => {
  const f = indexedDatabase(), a = f.create(), b = f.create();
  await a.getAll(); await b.getAll(); // Both connections are ready, as in two open tabs.
  const first = await a.add(draft());
  const operations = renameFirst ? [a.rename(first.id, 'Знаменосец 002'), b.add(draft())] :
    [b.add(draft()), a.rename(first.id, 'Знаменосец 002')];
  const results = await Promise.allSettled(operations);
  const records = await a.getAll(); assert.equal(new Set(records.map(r => r.nameKey)).size, 2);
  if (renameFirst) assert.ok(records.some(r => r.name === 'Знаменосец 003'));
  else assert.match(results[1].reason.message, /ALBUM_NAME_EXISTS/);
});

function legacyDatabase() {
  const f = indexedDatabase(); f.state.version = 1;
  const legacy = [
    { ...draft('old-one'), number: 1, name: 'Моят герой', mimeType: 'image/webp' },
    { ...draft('old-two'), number: 2, name: ' МОЯТ ГЕРОЙ ', mimeType: 'image/webp' },
    { ...draft('old-three'), number: 3, name: 'Моят герой (2)', mimeType: 'image/webp' }
  ];
  f.state.stores.set('images', new Map(legacy.map(r => [r.id, structuredClone(r)])));
  f.state.stores.set('meta', new Map([['sequence', { key: 'sequence', value: 20 }]]));
  return { ...f, legacy };
}

test('schema 2 repairs old duplicates without deleting images, altering metadata or resetting sequence', async () => {
  const f = legacyDatabase(), album = f.create(); const records = await album.getAll();
  assert.equal(records.length, 3); assert.equal(f.state.uniqueNames, true);
  assert.equal(new Set(records.map(r => r.nameKey)).size, 3);
  assert.equal((await album.get('old-one')).name, 'Моят герой');
  const repaired = await album.get('old-two');
  assert.equal(repaired.name, 'МОЯТ ГЕРОЙ (3)'); assert.equal(repaired.originalName, ' МОЯТ ГЕРОЙ ');
  assert.equal((await album.get('old-three')).name, 'Моят герой (2)');
  for (const before of f.legacy) {
    const after = await album.get(before.id);
    assert.equal(await after.image.text(), await before.image.text());
    for (const key of Object.keys(before).filter(key => key !== 'image' && key !== 'name')) {
      assert.equal(JSON.stringify(after[key]), JSON.stringify(before[key]));
    }
  }
  assert.equal((await album.add(draft())).name, 'Знаменосец 021');
  assert.equal((await f.create().get('old-two')).name, repaired.name);
});

test('failed legacy upgrade rolls back names and metadata and can be safely retried', async () => {
  const f = legacyDatabase(); f.state.failUpgrade = true;
  await assert.rejects(f.create().getAll()); assert.equal(f.state.version, 1);
  assert.equal(f.state.stores.get('images').get('old-two').name, ' МОЯТ ГЕРОЙ ');
  assert.equal(f.state.stores.get('meta').get('sequence').value, 20);
  assert.equal((await f.create().getAll()).length, 3); assert.equal(f.state.version, 3);
});

test('UI reports the dedicated duplicate-name message in BG/EN and keeps the rename draft', async () => {
  const f = componentFixture(); f.c.editingId.set('one'); f.c.draft.set('Existing');
  f.album.rename = async () => { throw new Error('ALBUM_NAME_EXISTS'); };
  await f.c.rename('one'); assert.equal(f.c.nameConflict(), true); assert.equal(f.c.error(), false);
  assert.equal(f.c.editingId(), 'one'); assert.equal(f.c.draft(), 'Existing');
  assert.equal(f.c.t('nameConflict'), 'Вече съществува изображение с това име.');
  f.c.language.set('en'); assert.equal(f.c.t('nameConflict'), 'An image with this name already exists.');
  f.album.rename = async () => {}; await f.c.rename('one'); assert.equal(f.c.nameConflict(), false);
});

const original = (bytes = 'full resolution original', name = 'photo.jpg') => ({
  image: new Blob([bytes], { type: 'image/jpeg' }), name
});

test('schema 3 preserves v2 records, blobs, names, metadata and sequence without inventing originals', async () => {
  const f = indexedDatabase(); f.state.version = 2; f.state.uniqueNames = true;
  const old = { ...draft('v2'), name: 'Запазено име', nameKey: 'запазено име', number: 12, mimeType: 'image/webp' };
  f.state.stores.set('images', new Map([[old.id, structuredClone(old)]]));
  f.state.stores.set('meta', new Map([['sequence', { key: 'sequence', value: 30 }]]));
  const album = f.create(), actual = await album.get(old.id);
  assert.deepEqual(actual, old); assert.equal(await actual.image.text(), await old.image.text());
  assert.equal(actual.originalId, undefined); assert.equal(f.state.stores.get('originals').size, 0);
  assert.equal((await album.add(draft())).number, 31);
});

test('original bytes, MIME and name survive reopen; content hashes deduplicate across tabs, not filenames', async () => {
  const f = indexedDatabase(), album = f.create();
  const input = original();
  const [a, b] = await Promise.all([
    album.add({ ...draft(), original: input }),
    f.create().add({ ...draft(), original: original(undefined, 'renamed.jpg') })
  ]);
  assert.equal(a.originalId, b.originalId); assert.match(a.originalId, /^[0-9a-f]{64}$/);
  const c = await album.add({ ...draft(), original: original('different bytes') });
  assert.notEqual(c.originalId, a.originalId); assert.equal(f.state.stores.get('originals').size, 2);
  const restored = await f.create().getOriginal(a.originalId);
  assert.equal(await restored.image.text(), await input.image.text());
  assert.equal(restored.mimeType, 'image/jpeg');
  // Either transaction may win after the asynchronous hashes complete.
  assert.ok(['photo.jpg', 'renamed.jpg'].includes(restored.name));
  assert.equal((await f.create().get(a.id)).originalId, a.originalId);
  assert.equal((await f.create().get(b.id)).originalId, a.originalId);
  assert.equal(a.original, undefined); assert.equal(b.original, undefined);
});

for (const names of [['photo.jpg', 'renamed.jpg'], ['renamed.jpg', 'photo.jpg']]) {
  test('first persisted original name survives a later duplicate: ' + names.join(' then '), async () => {
    const f = indexedDatabase(), album = f.create();
    const input = original(undefined, names[0]);
    const first = await album.add({ ...draft(), original: input });
    const second = await f.create().add({ ...draft(), original: original(undefined, names[1]) });
    const hash = Buffer.from(await crypto.subtle.digest('SHA-256', await input.image.arrayBuffer())).toString('hex');
    assert.equal(first.originalId, hash); assert.equal(second.originalId, hash);
    assert.equal(f.state.stores.get('originals').size, 1);
    const restored = await f.create().getOriginal(hash);
    assert.equal(restored.name, names[0]); assert.equal(restored.mimeType, 'image/jpeg');
    assert.equal(await restored.image.text(), await input.image.text());
    for (const record of [first, second]) {
      assert.equal((await f.create().get(record.id)).originalId, hash);
      assert.equal(record.original, undefined);
    }
  });
}

test('shared original is retained until final deletion, including concurrent deletes', async () => {
  const f = indexedDatabase(), album = f.create();
  const a = await album.add({ ...draft(), original: original() });
  const b = await album.add({ ...draft(), original: original() });
  const c = await album.add({ ...draft(), original: original() });
  await album.delete(a.id); assert.ok(await album.getOriginal(a.originalId));
  await Promise.all([album.delete(b.id), f.create().delete(c.id)]);
  assert.equal(await album.getOriginal(a.originalId), undefined);
  await album.delete('missing');
});

for (const failure of ['failWrite', 'failCommit']) test(`original/result/sequence rollback on ${failure}; deletion also rolls back`, async () => {
  const f = indexedDatabase(), album = f.create(); await album.getAll(); f.state[failure] = true;
  await assert.rejects(album.add({ ...draft(), original: original() }));
  assert.equal(f.state.stores.get('originals').size, 0); assert.equal((await album.getAll()).length, 0);
  assert.equal(f.state.stores.get('meta').size, 0);
  const saved = await album.add({ ...draft(), original: original() }); assert.equal(saved.number, 1);
  f.state[failure] = true; await assert.rejects(album.delete(saved.id));
  assert.ok(await album.get(saved.id)); assert.ok(await album.getOriginal(saved.originalId));
});

test('duplicate request delivery cannot create an orphan original with different input', async () => {
  const f = indexedDatabase(), album = f.create(), input = draft();
  const a = await album.add({ ...input, original: original() });
  const b = await album.add({ ...input, original: original('changed') });
  assert.equal(a.originalId, b.originalId); assert.equal(f.state.stores.get('originals').size, 1);
});

for (const store of ['images', 'meta', 'originals']) test(`failure writing ${store} rolls back every store`, async () => {
  const f = indexedDatabase(), album = f.create(); await album.getAll(); f.state.failStore = store;
  await assert.rejects(album.add({ ...draft(), original: original() }));
  for (const name of ['images', 'meta', 'originals']) assert.equal(f.state.stores.get(name).size, 0);
});

test('failed v2 to v3 migration preserves schema and records and retries safely', async () => {
  const f = indexedDatabase(); f.state.version = 2; f.state.uniqueNames = true;
  const old = { ...draft('old-v2'), number: 8, name: 'Saved', nameKey: 'saved' };
  f.state.stores.set('images', new Map([[old.id, structuredClone(old)]]));
  f.state.stores.set('meta', new Map([['sequence', { key: 'sequence', value: 8 }]]));
  f.state.failUpgrade = true; const album = f.create(); await assert.rejects(album.getAll());
  assert.equal(f.state.version, 2); assert.equal(f.state.stores.has('originals'), false);
  assert.deepEqual(f.state.stores.get('images').get(old.id), old);
  assert.equal((await album.getAll()).length, 1); assert.equal(f.state.version, 3);
  assert.equal((await album.add(draft())).number, 9);
});

function originalPreviewFixture() {
  const f = componentFixture();
  f.records.push({ ...draft('result'), originalId: 'original', name: 'Result', mimeType: 'image/webp' });
  const original = { id: 'original', ...{ image: new Blob(['actual original'], { type: 'image/jpeg' }), name: 'input.jpg', mimeType: 'image/jpeg' } };
  f.album.getOriginal = async id => { assert.equal(id, original.id); return original; };
  return { ...f, original };
}

async function linkedOriginalFixture() {
  const f = indexedDatabase(), album = f.create();
  const original = { image: new Blob(['shared input'], { type: 'image/png' }), name: 'shared.png' };
  const one = await album.add({ ...draft('one'), original });
  const two = await album.add({ ...draft('two'), original });
  const other = await album.add({ ...draft('other'), original: { ...original, image: new Blob(['unrelated'], { type: 'image/png' }) } });
  const legacy = await album.add(draft('legacy'));
  return { ...f, album, one, two, other, legacy };
}
async function assertPreserved(before, after) {
  assert.ok(after);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).filter(key => key !== 'originalId').sort());
  for (const key of Object.keys(before).filter(key => key !== 'originalId')) {
    if (key === 'image') assert.deepEqual(new Uint8Array(await after.image.arrayBuffer()), new Uint8Array(await before.image.arrayBuffer()));
    else assert.equal(JSON.stringify(after[key]), JSON.stringify(before[key]), key);
  }
}

test('NOS-19 links use IDs and current names after rename; detaching one then last preserves results and sequence', async () => {
  const f = await linkedOriginalFixture(), { album, one, two, other, legacy } = f;
  await album.rename(two.id, 'Актуално име');
  const renamed = await album.get(two.id), sequence = structuredClone(f.state.stores.get('meta'));
  const links = await album.getOriginalLinks(one.originalId);
  assert.equal(links.length, 2); assert.equal(links.find(r => r.id === two.id).name, 'Актуално име');
  await album.removeOriginal(one.originalId, one.id, links.map(r => r.id), false);
  await assertPreserved(one, await album.get(one.id));
  assert.ok(await album.getOriginal(one.originalId)); assert.equal((await album.get(two.id)).originalId, one.originalId);
  await album.removeOriginal(one.originalId, two.id, [two.id], false);
  await assertPreserved(renamed, await album.get(two.id));
  assert.equal(await album.getOriginal(one.originalId), undefined);
  assert.equal(JSON.stringify(await album.get(other.id)), JSON.stringify(other));
  assert.equal(JSON.stringify(await album.get(legacy.id)), JSON.stringify(legacy));
  assert.ok(await album.getOriginal(other.originalId)); assert.deepEqual(f.state.stores.get('meta'), sequence);
});

test('NOS-19 global removal clears all and only linked originalIds, keeping generated bytes and metadata', async () => {
  const f = await linkedOriginalFixture(), { album, one, two, other, legacy } = f;
  await album.removeOriginal(one.originalId, one.id, [two.id, one.id], true);
  for (const before of [one,two]) await assertPreserved(before, await album.get(before.id));
  assert.equal(await album.getOriginal(one.originalId), undefined);
  assert.equal(JSON.stringify(await album.get(other.id)), JSON.stringify(other));
  assert.equal(JSON.stringify(await album.get(legacy.id)), JSON.stringify(legacy));
  assert.ok(await album.getOriginal(other.originalId));
  const revision = album.revision();
  await assert.rejects(album.removeOriginal(one.originalId, one.id, [one.id,two.id], true), /ALBUM_ORIGINAL_SCOPE_CHANGED/);
  assert.equal(album.revision(), revision);
});

for (const everywhere of [false,true]) for (const failure of ['failWrite','failCommit','originals']) {
  test(`NOS-19 ${everywhere ? 'global' : 'last link'} rollback on ${failure}`, async () => {
    const f = await linkedOriginalFixture(), { album, one, two } = f;
    await album.removeOriginal(one.originalId, two.id, [one.id,two.id], false);
    const snapshot = structuredClone(f.state.stores), revision = album.revision();
    if (failure === 'originals') f.state.failStore = 'originals'; else f.state[failure] = true;
    await assert.rejects(album.removeOriginal(one.originalId, one.id, [one.id], everywhere));
    assert.deepEqual(f.state.stores, snapshot); assert.equal(album.revision(), revision);
  });
}

for (const change of ['added','removed','same-count-replaced']) test(`NOS-19 transaction rejects changed scope: ${change}`, async () => {
  const f = await linkedOriginalFixture(), { album, one, two } = f;
  const confirmed = [one.id,two.id];
  if (change !== 'added') await f.create().removeOriginal(one.originalId, two.id, confirmed, false);
  if (change !== 'removed') await f.create().add({ ...draft('new'), original: { image: new Blob(['shared input'], { type: 'image/png' }), name: 'shared.png' } });
  const snapshot = structuredClone(f.state.stores), revision = album.revision();
  await assert.rejects(album.removeOriginal(one.originalId, one.id, confirmed, true), /ALBUM_ORIGINAL_SCOPE_CHANGED/);
  assert.deepEqual(f.state.stores,snapshot); assert.equal(album.revision(),revision);
});

test('NOS-19 competing transactions commit only once; orphaned references and legacy records are safe', async () => {
  const f = await linkedOriginalFixture(), { album, one, two, legacy } = f;
  const outcomes = await Promise.allSettled([album.removeOriginal(one.originalId,one.id,[one.id,two.id],true),
    f.create().removeOriginal(one.originalId,one.id,[one.id,two.id],true)]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length,1);
  assert.match(outcomes.find(r => r.status === 'rejected').reason.message,/ALBUM_ORIGINAL_SCOPE_CHANGED/);
  await assert.rejects(album.removeOriginal('missing',legacy.id,[],false),/ALBUM_ORIGINAL_SCOPE_CHANGED/);
  const broken = f.state.stores.get('images').get(legacy.id); broken.originalId='missing';
  await album.removeOriginal('missing',legacy.id,[legacy.id],false);
  await assertPreserved(broken,await album.get(legacy.id));
});

async function originalManagementFixture() {
  const f = originalPreviewFixture();
  f.records.push({ ...draft('second'), originalId: 'original', name: 'Втори запис', mimeType:'image/webp' });
  let calls = 0;
  f.album.removeOriginal = async (id,current,expected,everywhere) => {
    calls++;
    assert.equal(id,'original'); assert.equal(current,'result'); assert.equal(expected.length,2);
    for (const record of f.records) if (record.originalId === id && (everywhere || record.id === current)) delete record.originalId;
  };
  await f.c.refresh(); f.c.openPreview(f.c.items()[0]); await f.c.viewOriginal();
  return { ...f, calls:()=>calls };
}

for (const everywhere of [false,true]) test(`NOS-19 UI cancel/commit returns to result and releases only original URL: ${everywhere}`, async () => {
  const f = await originalManagementFixture();
  await f.c.removeOriginal(everywhere);
  assert.equal(f.calls(),0); assert.ok(f.c.originalPreview()); assert.equal(f.revoked.length,0);
  assert.match(f.questions[0],everywhere?/Засегнати записи: 2/:/Оригиналната снимка ще остане/);
  f.confirm(); await f.c.removeOriginal(everywhere);
  assert.equal(f.calls(),1); assert.equal(f.c.originalPreview(),null); assert.equal(f.c.originalLinks().length,0);
  assert.equal(f.c.selected().id,'result'); assert.equal(f.c.selected().originalId,undefined);
  assert.deepEqual(f.revoked,['blob:3']); assert.equal(f.c.items().length,2); assert.equal(f.dialog.open,true);
  await f.c.removeOriginal(everywhere); assert.equal(f.calls(),1);
});

test('NOS-19 preview list refreshes renamed records and external removal invalidates original preview', async () => {
  const f = await originalManagementFixture();
  assert.equal(f.c.originalLinks().length,2);
  f.records[1].name='Преименуван запис'; await f.c.refresh();
  assert.equal(f.c.originalLinks().find(r=>r.id==='second').name,'Преименуван запис');
  delete f.records[0].originalId; await f.c.refresh();
  assert.equal(f.c.originalPreview(),null); assert.equal(f.c.selected().id,'result');
  assert.deepEqual(f.revoked,['blob:3']);
});

for(const reason of ['write','scope']) test(`NOS-19 UI failure preserves preview, links and Bulgarian warning: ${reason}`,async()=>{
  const f=await originalManagementFixture();f.confirm();const original=f.c.originalPreview();
  f.album.removeOriginal=async()=>{throw new Error(reason==='scope'?'ALBUM_ORIGINAL_SCOPE_CHANGED':'commit failed');};
  f.c.language.set('bg');await f.c.removeOriginal(true);
  assert.equal(f.c.originalPreview(),original);assert.equal(f.c.selected().originalId,'original');
  assert.equal(f.revoked.length,0);assert.equal(f.c.busy(),false);
  assert.match(f.c.originalMessage(),reason==='scope'?/потвърдете отново/:/не беше записана/);
});

test('NOS-19 UI prevents double execution and ignores stale pre-confirmation result after close',async()=>{
  const f=await originalManagementFixture();f.confirm();let resolve;
  f.album.getOriginalLinks=()=>new Promise(done=>{resolve=done;});
  const work=f.c.removeOriginal(true);await f.c.removeOriginal(true);assert.equal(f.calls(),0);
  f.c.closePreview();resolve(f.records);await work;
  assert.equal(f.calls(),0);assert.equal(f.c.selected(),null);assert.equal(f.c.busy(),false);
});

test('NOS-19 last-link confirmation warns about original deletion regardless of prompt preview language',async()=>{
  const f=await originalManagementFixture();f.records.splice(1,1);
  // The interface input is independent of the parent's BG/EN prompt preview.
  f.c.language.set('en');await f.c.removeOriginal(false);
  assert.match(f.questions[0],/последната връзка.*Оригиналната снимка също ще бъде изтрита/);
  assert.equal(f.calls(),0);assert.equal(f.records[0].originalId,'original');
  assert.equal(f.c.originalLinks().length,1);
});

test('NOS-19 in-flight mutation blocks reuse, reload and second mutation until committed',async()=>{
  const f=await originalManagementFixture();f.confirm();let finish,started;
  const ready=new Promise(resolve=>{started=resolve;});let calls=0;
  f.album.removeOriginal=()=>{calls++;started();return new Promise(resolve=>{finish=resolve;});};
  const work=f.c.removeOriginal(true);await ready;
  let emitted=false;f.c.useOriginal.emit=()=>{emitted=true;};f.c.reuseOriginal();
  await f.c.viewOriginal();await f.c.removeOriginal(false);
  assert.equal(calls,1);assert.equal(emitted,false);assert.ok(f.c.originalPreview());
  delete f.records[0].originalId;delete f.records[1].originalId;finish();await work;
  assert.equal(f.c.originalPreview(),null);assert.equal(f.c.busy(),false);
});

test('NOS-19 scope conflict reloads actual links and requires a separate confirmation',async()=>{
  const f=await originalManagementFixture();f.confirm();let calls=0;
  f.album.removeOriginal=async()=>{calls++;f.records.push({...draft('third'),originalId:'original',name:'Трети запис'});throw new Error('ALBUM_ORIGINAL_SCOPE_CHANGED');};
  await f.c.removeOriginal(true);
  assert.equal(calls,1);assert.equal(f.questions.length,1);assert.equal(f.c.originalLinks().length,3);
  assert.match(f.c.originalMessage(),/потвърдете отново/);assert.ok(f.c.originalPreview());
});

test('NOS-19 late original fetch cannot restore a removed link after album refresh',async()=>{
  const f=originalPreviewFixture();await f.c.refresh();f.c.openPreview(f.c.items()[0]);let finish;
  f.album.getOriginal=()=>new Promise(resolve=>{finish=resolve;});const pending=f.c.viewOriginal();
  f.records[0]={...f.records[0],originalId:undefined};await f.c.refresh();finish(f.original);await pending;
  assert.equal(f.c.originalPreview(),null);assert.equal(f.revoked.length,0);assert.equal(f.c.originalBusy(),false);
});

test('NOS-19 component with transactional storage preserves UI on abort and refreshes only committed data',async()=>{
  const storage=await linkedOriginalFixture(),f=componentFixture(),album=storage.album;
  for(const name of ['getAll','getOriginal','getOriginalLinks','removeOriginal'])f.album[name]=album[name].bind(album);
  await f.c.refresh();f.c.openPreview(f.c.items().find(r=>r.id===storage.one.id));await f.c.viewOriginal();f.confirm();
  const original=f.c.originalPreview(),generated=f.c.selected().url;
  storage.state.failCommit=true;await f.c.removeOriginal(true);
  assert.equal(f.c.originalPreview(),original);assert.equal(f.c.selected().originalId,storage.one.originalId);
  assert.equal(f.revoked.length,0);assert.match(f.c.originalMessage(),/не беше записана/);
  await f.c.removeOriginal(true);
  assert.equal(f.c.originalPreview(),null);assert.equal(f.c.selected().url,generated);
  assert.equal(f.c.items().find(r=>r.id===storage.one.id).originalId,undefined);
  assert.equal(f.c.items().find(r=>r.id===storage.two.id).originalId,undefined);
  assert.equal(f.c.items().find(r=>r.id===storage.other.id).originalId,storage.other.originalId);
  assert.deepEqual(f.revoked,[original.url]);assert.equal(f.c.items().length,4);
});

test('NOS-19 detached link discovered on opening never creates an obsolete original preview',async()=>{
  const f=originalPreviewFixture();await f.c.refresh();f.c.openPreview(f.c.items()[0]);
  f.album.getOriginalLinks=async()=>[];await f.c.viewOriginal();
  assert.equal(f.c.originalPreview(),null);assert.match(f.c.originalMessage(),/Връзката към оригинала е променена/);
  assert.equal(f.urlBlobs.length,1);
});

test('original preview/download uses original bytes and filename; returning/closing releases URLs', async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]);
  await f.c.viewOriginal();
  assert.equal(await f.c.originalPreview().image.text(), 'actual original');
  assert.equal(f.c.originalPreview().name, 'input.jpg');
  assert.equal(f.urlBlobs[1], f.original.image, 'Download URL is backed by the unmodified original Blob');
  assert.notEqual(f.c.originalPreview().url, f.c.selected().url);
  assert.ok(componentSource.includes('[download]="original.name"'));
  f.c.resetOriginal(); assert.deepEqual(f.revoked, ['blob:2']); assert.equal(f.c.selected().id, 'result');
  await f.c.viewOriginal(); f.c.closePreview(); assert.deepEqual(f.revoked, ['blob:2', 'blob:3']);
  assert.equal(f.c.selected(), null); f.c.ngOnDestroy(); assert.deepEqual(f.revoked, ['blob:2', 'blob:3', 'blob:1']);
});

for (const failure of ['legacy', 'missing', 'invalid', 'storage']) test(`original ${failure} preserves selected result without fallback`, async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]);
  if (failure === 'legacy') f.c.selected().originalId = undefined;
  f.album.getOriginal = async () => {
    if (failure === 'legacy') assert.fail('Legacy record must not fetch');
    if (failure === 'storage') throw new Error('Storage failed');
    return failure === 'missing' ? undefined : { ...f.original, image: null };
  };
  await f.c.viewOriginal();
  assert.equal(f.c.originalPreview(), null); assert.equal(f.c.selected().id, 'result');
  assert.ok(f.c.originalMessage()); assert.equal(f.revoked.length, 0); assert.equal(f.dialog.open, true);
});

for (const action of ['switch', 'close', 'destroy', 'back']) test(`late original response after ${action} is ignored without creating URLs`, async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]);
  let finish; f.album.getOriginal = () => new Promise(resolve => { finish = resolve; });
  const work = f.c.viewOriginal();
  if (action === 'switch') f.c.openPreview({ ...f.c.items()[0], id: 'other' });
  if (action === 'close') f.c.closePreview();
  if (action === 'destroy') f.c.ngOnDestroy();
  if (action === 'back') f.c.resetOriginal();
  finish(f.original); await work;
  assert.equal(f.c.originalPreview(), null); assert.equal(f.c.originalBusy(), false);
  assert.equal(f.revoked.filter(url => url !== 'blob:1').length, 0);
});

test('original reuse is blocked while generating; closing cancels in-flight reuse and ignores completion', async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]); await f.c.viewOriginal();
  let request; f.c.useOriginal.emit = value => { request = value; };
  f.c.generating.set(true); f.c.reuseOriginal(); assert.equal(request, undefined);
  f.c.generating.set(false); f.c.reuseOriginal(); assert.equal(request.original.name, 'input.jpg');
  assert.equal(request.isCurrent(), true); f.c.closePreview();
  assert.equal(request.signal.aborted, true); assert.equal(request.isCurrent(), false);
  request.done('late'); assert.equal(f.c.originalMessage(), '');
});

test('unreadable original returns to result and releases original URL', async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]); await f.c.viewOriginal();
  f.c.originalImageFailed(); assert.equal(f.c.originalPreview(), null); assert.equal(f.c.selected().id, 'result');
  assert.ok(f.c.originalMessage()); assert.deepEqual(f.revoked, ['blob:2']);
});

test('native close releases original; an old close event cannot clear a reopened preview', async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]); await f.c.viewOriginal();
  f.dialog.close(); f.c.onPreviewClosed(); assert.equal(f.c.selected(), null); assert.deepEqual(f.revoked, ['blob:2']);
  f.c.openPreview(f.c.items()[0]); f.c.onPreviewClosed(); assert.equal(f.c.selected().id, 'result');
});

test('dialog click handler preserves download default action and closes only on backdrop', async () => {
  const f = originalPreviewFixture(); await f.c.refresh(); f.c.openPreview(f.c.items()[0]); await f.c.viewOriginal();
  const original = f.c.originalPreview();
  // Angular interprets a false listener result as preventDefault, including bubbled clicks.
  const listener = componentSource.match(/\(click\)="(onViewerClick\(\$event\))"/);
  assert.ok(listener, 'Dialog must use the void handler rather than a false-producing && expression');
  const event = { target: { href: original.url, download: original.name }, preventDefault() { assert.fail('Download must not be cancelled'); } };
  assert.equal(f.c.onViewerClick(event), undefined);
  assert.equal(f.c.originalPreview(), original); assert.equal(f.dialog.open, true); assert.equal(f.revoked.length, 0);
  assert.equal(f.c.onViewerClick({ target: f.dialog, clientX:0, clientY:0 }), undefined);
  assert.equal(f.dialog.open, true); assert.equal(f.c.originalPreview(), null); assert.equal(f.c.selected().id, 'result'); assert.deepEqual(f.revoked, ['blob:2']);
});

for (const action of ['x','escape','backdrop']) test(`NOS-20 ${action} returns from original to the same result, then to album`, async () => {
  const f=originalPreviewFixture();await f.c.refresh();f.c.openPreview(f.c.items()[0]);await f.c.viewOriginal();
  const result=f.c.selected();let prevented=0;
  const dismiss=()=>{
    if(action==='x')f.c.dismissPreview();
    if(action==='escape')f.c.onViewerCancel({preventDefault(){prevented++;}});
    if(action==='backdrop')f.c.onViewerClick({target:f.dialog,clientX:0,clientY:0});
  };
  dismiss();assert.equal(f.c.originalPreview(),null);assert.equal(f.c.selected(),result);assert.equal(f.dialog.open,true);
  assert.deepEqual(f.revoked,['blob:2']);
  dismiss();assert.equal(f.c.selected(),null);assert.equal(f.dialog.open,false);
  if(action==='escape')assert.equal(prevented,2);
});

test('NOS-20 dialog padding and internal controls preserve preview; prompt reuse still closes the entire viewer',async()=>{
  const f=originalPreviewFixture();await f.c.refresh();f.c.openPreview(f.c.items()[0]);await f.c.viewOriginal();
  f.c.onViewerClick({target:f.dialog,clientX:20,clientY:20});assert.ok(f.c.originalPreview());
  f.c.onViewerClick({target:{tagName:'BUTTON'},clientX:0,clientY:0});assert.ok(f.c.originalPreview());
  f.c.closePreview();assert.equal(f.dialog.open,false);assert.equal(f.c.selected(),null);
  assert.deepEqual(f.revoked,['blob:2']);
});

test('NOS-20 original dismissal retains Bulgarian navigation and current result in either interface input',async()=>{
  const f=originalPreviewFixture();await f.c.refresh();f.c.openPreview(f.c.items()[0]);await f.c.viewOriginal();
  f.c.language.set('en');f.c.onViewerCancel({preventDefault(){}});
  assert.equal(f.c.previewTitle(),'Result');assert.equal(f.c.selected().id,'result');assert.equal(f.c.t('original'),'Преглед на оригинала');
});

test('original title uses result name in Bulgarian and returns to result title', async () => {
  const f = originalPreviewFixture(); f.records[0].name = 'Знаменосец 007';
  await f.c.refresh(); f.c.openPreview(f.c.items()[0]); assert.equal(f.c.previewTitle(), 'Знаменосец 007');
  await f.c.viewOriginal(); assert.equal(f.c.previewTitle(), 'Преглед на оригинала. Знаменосец 007');
  assert.notEqual(f.c.previewTitle(), f.original.name);
  f.c.language.set('en'); assert.equal(f.c.previewTitle(), 'Преглед на оригинала. Знаменосец 007');
  f.c.resetOriginal(); assert.equal(f.c.previewTitle(), 'Знаменосец 007');
  assert.ok(componentSource.includes('[attr.aria-label]="previewTitle()"'));
  assert.match(componentSource, /<h3[^>]*>\{\{previewTitle\(\)\}\}<\/h3>/);
});

test('album exposes complete saved prompt as text-only and two independent reuse actions', async () => {
  const f = componentFixture(), events = [];
  const record = { ...draft('prompt-preview'), name: 'Запазено', prompt: '<script>not executable</script>\n\nFull manual EN instructions' };
  f.records.push(record); await f.c.refresh(); f.c.openPreview(f.c.items()[0]);
  assert.equal(f.c.selected().prompt, record.prompt);
  assert.match(componentSource, /<pre[^>]*>\{\{item.prompt\}\}<\/pre>/);
  assert.ok(!componentSource.includes('[innerHTML]')); assert.ok(!componentSource.includes('<textarea'));
  assert.ok(componentSource.includes('(click)="reuse.emit(item)"'));
  assert.ok(componentSource.includes('(click)="reusePrompt.emit(item)"'));
  assert.ok(componentSource.includes('[disabled]="generating()"'));
  assert.equal(f.c.t('reuse'), 'Възстанови промпта и настройките');
  f.c.reusePrompt.emit = value => events.push(value); f.c.reusePrompt.emit(f.c.selected());
  assert.equal(events[0].prompt, record.prompt); assert.equal(f.records[0], record); assert.equal(f.deleted.length, 0);
});
