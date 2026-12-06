import { Injectable, signal } from '@angular/core';

export type AlbumMetadata = {
  pose: string;
  colorHex: string;
  style: 'preserve' | 'illustrated';
  glasses: { mode: 'auto' | 'yes' | 'no'; detected: 'analyzing' | 'yes' | 'no' | 'uncertain' };
  prompt: string;
  promptBg?: string;
  editorColors?: Record<string, string>;
  appVersion: string;
};
export type AlbumOriginalInput = { image: Blob; name: string };
export type AlbumOriginal = AlbumOriginalInput & { id: string; mimeType: string };
export type AlbumInput = AlbumMetadata & { id: string; image: Blob; generatedAt: string; seed?: string; original?: AlbumOriginalInput };
export type AlbumRecord = Omit<AlbumInput, 'original'> & { originalId?: string; name: string; number: number; mimeType: string; nameKey: string; originalName?: string };

const nameKey = (name: string): string => name.trim().toLowerCase();
const numberedName = (number: number): string => 'Знаменосец ' + String(number).padStart(3, '0');

function migrateNames(records: AlbumRecord[]): AlbumRecord[] {
  const reserved = new Set(records.map(record => nameKey(record.name)));
  const seen = new Set<string>();
  return records.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id)).map(record => {
    let name = record.name.trim();
    if (seen.has(nameKey(name))) {
      let suffix = 2;
      do {
        const ending = ' (' + suffix++ + ')';
        name = record.name.trim().slice(0, 120 - ending.length) + ending;
      } while (reserved.has(nameKey(name)));
      reserved.add(nameKey(name));
    }
    seen.add(nameKey(name));
    return { ...record, name, nameKey: nameKey(name),
      ...(name !== record.name ? { originalName: record.originalName ?? record.name } : {}) };
  });
}

@Injectable({ providedIn: 'root' })
export class AlbumService {
  readonly revision = signal(0);
  private database?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('nosia-album', 3);
      let blocked = false;
      request.onupgradeneeded = event => {
        if (event.oldVersion < 1) {
          request.result.createObjectStore('images', { keyPath: 'id' });
          request.result.createObjectStore('meta', { keyPath: 'key' });
        }
        if (event.oldVersion < 3) request.result.createObjectStore('originals', { keyPath: 'id' });
        if (event.oldVersion >= 2) return;
        const images = request.transaction!.objectStore('images');
        const existing = images.getAll();
        existing.onsuccess = () => {
          for (const record of migrateNames(existing.result)) images.put(record);
          images.createIndex('nameKey', 'nameKey', { unique: true });
        };
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => { blocked = true; reject(new Error('Album database upgrade blocked')); };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { db.close(); this.database = undefined; };
        db.onclose = () => { this.database = undefined; };
        resolve(db);
      };
    }).catch(error => { this.database = undefined; throw error; });
  }

  private async transaction<T>(stores: string[], mode: IDBTransactionMode,
    work: (tx: IDBTransaction, done: (value: T) => void, fail: (error: Error) => void) => void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result: T;
      let failure: Error | undefined;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('Album transaction aborted'));
      // Resolve only after commit, never on an individual write's success event.
      try { work(tx, value => { result = value; }, error => { failure = error; tx.abort(); }); }
      catch (error) { tx.abort(); reject(error); }
    });
  }

  async add(input: AlbumInput): Promise<AlbumRecord> {
    if (!input.id || !(input.image instanceof Blob) || !input.image.type.startsWith('image/')) {
      throw new Error('Invalid album image');
    }
    // Hash before opening a transaction: Web Crypto awaits must not let IDB auto-commit.
    const original = input.original;
    const context = {
      ...(typeof input.promptBg === 'string' && input.promptBg.trim() ? { promptBg: input.promptBg } : {}),
      ...(input.editorColors ? { editorColors: Object.fromEntries(Object.entries(input.editorColors)
        .filter(([target, hex]) => /^(shirt|trousers|glasses|kalpak|belt|ornaments|sleeves|boots|vest|hair|beard|pose)$/.test(target) && /^#[0-9a-f]{6}$/i.test(hex))) } : {})
    };
    if (original && (!(original.image instanceof Blob) || !original.image.type.startsWith('image/'))) {
      throw new Error('Invalid album original');
    }
    const originalId = original ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
      await original.image.arrayBuffer())), byte => byte.toString(16).padStart(2, '0')).join('') : undefined;
    const record = await this.transaction<AlbumRecord>(['images', 'meta', 'originals'], 'readwrite', (tx, done) => {
      const images = tx.objectStore('images');
      const existing = images.getAll();
      existing.onsuccess = () => {
        const duplicate = existing.result.find((record: AlbumRecord) => record.id === input.id);
        if (duplicate) { done(duplicate); return; }
        const names = new Set(existing.result.map((record: AlbumRecord) => record.nameKey));
        const meta = tx.objectStore('meta');
        const sequence = meta.get('sequence');
        sequence.onsuccess = () => {
          let number = (sequence.result?.value ?? 0) + 1;
          while (names.has(nameKey(numberedName(number)))) number++;
          // Explicit whitelist: original bytes live only in the separate local store.
          const next: AlbumRecord = {
            id: input.id, ...(originalId ? { originalId } : {}), number, name: numberedName(number), nameKey: nameKey(numberedName(number)),
            image: input.image, mimeType: input.image.type, generatedAt: input.generatedAt,
            pose: input.pose, colorHex: input.colorHex, style: input.style,
            glasses: { mode: input.glasses.mode, detected: input.glasses.detected },
            seed: input.seed, prompt: input.prompt, appVersion: input.appVersion, ...context
          };
          if (original && originalId) {
            const originals = tx.objectStore('originals');
            const request = originals.get(originalId);
            request.onsuccess = () => {
              if (!request.result) originals.add({ id: originalId, image: original.image,
                name: original.name, mimeType: original.image.type } satisfies AlbumOriginal);
            };
          }
          images.add(next);
          meta.put({ key: 'sequence', value: number });
          done(next);
        };
      };
    });
    this.revision.update(value => value + 1);
    return record;
  }

  async getAll(): Promise<AlbumRecord[]> {
    const records = await this.transaction<AlbumRecord[]>(['images'], 'readonly', (tx, done) => {
      const request = tx.objectStore('images').getAll();
      request.onsuccess = () => done(request.result);
    });
    return records.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || b.number - a.number);
  }

  get(id: string): Promise<AlbumRecord | undefined> {
    return this.transaction(['images'], 'readonly', (tx, done) => {
      const request = tx.objectStore('images').get(id);
      request.onsuccess = () => done(request.result);
    });
  }

  getOriginal(id: string): Promise<AlbumOriginal | undefined> {
    return this.transaction(['originals'], 'readonly', (tx, done) => {
      const request = tx.objectStore('originals').get(id);
      request.onsuccess = () => done(request.result);
    });
  }

  async getOriginalLinks(originalId: string): Promise<AlbumRecord[]> {
    return (await this.getAll()).filter(record => record.originalId === originalId);
  }

  async removeOriginal(originalId: string, currentId: string, confirmedIds: readonly string[], everywhere: boolean): Promise<void> {
    await this.transaction<void>(['images', 'originals'], 'readwrite', (tx, done, fail) => {
      const images = tx.objectStore('images');
      const request = images.getAll();
      request.onsuccess = () => {
        const linked: AlbumRecord[] = request.result.filter((record: AlbumRecord) => record.originalId === originalId);
        const actual = linked.map(record => record.id).sort();
        const expected = [...confirmedIds].sort();
        if (!linked.some(record => record.id === currentId) || actual.length !== expected.length ||
            actual.some((id, index) => id !== expected[index])) {
          fail(new Error('ALBUM_ORIGINAL_SCOPE_CHANGED')); return;
        }
        for (const record of linked) if (everywhere || record.id === currentId) {
          const { originalId: removed, ...preserved } = record;
          images.put(preserved);
        }
        if (everywhere || linked.length === 1) tx.objectStore('originals').delete(originalId);
        done(undefined);
      };
    });
    this.revision.update(value => value + 1);
  }

  async rename(id: string, name: string): Promise<void> {
    name = name.trim();
    if (!name || name.length > 120) throw new Error('Invalid album name');
    await this.transaction<void>(['images'], 'readwrite', (tx, done, fail) => {
      const images = tx.objectStore('images');
      const request = images.getAll();
      request.onsuccess = () => {
        const records: AlbumRecord[] = request.result;
        if (records.some(record => record.id !== id && record.nameKey === nameKey(name))) {
          fail(new Error('ALBUM_NAME_EXISTS')); return;
        }
        const own = records.find(record => record.id === id);
        if (own) images.put({ ...own, name, nameKey: nameKey(name) });
        done(undefined);
      };
    });
    this.revision.update(value => value + 1);
  }

  async delete(id: string): Promise<void> {
    await this.transaction<void>(['images', 'originals'], 'readwrite', (tx, done) => {
      const images = tx.objectStore('images');
      const request = images.getAll();
      request.onsuccess = () => {
        const records: AlbumRecord[] = request.result;
        const own = records.find(record => record.id === id);
        images.delete(id);
        if (own?.originalId && !records.some(record => record.id !== id && record.originalId === own.originalId)) {
          tx.objectStore('originals').delete(own.originalId);
        }
        done(undefined);
      };
    });
    this.revision.update(value => value + 1);
  }
}
