import { Injectable, signal } from '@angular/core';

export type AlbumMetadata = {
  pose: string;
  colorHex: string;
  style: 'preserve' | 'illustrated';
  glasses: { mode: 'auto' | 'yes' | 'no'; detected: 'analyzing' | 'yes' | 'no' | 'uncertain' };
  prompt: string;
  appVersion: string;
};
export type AlbumInput = AlbumMetadata & { id: string; image: Blob; generatedAt: string; seed?: string };
export type AlbumRecord = AlbumInput & { name: string; number: number; mimeType: string; nameKey: string; originalName?: string };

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
      const request = indexedDB.open('nosia-album', 2);
      let blocked = false;
      request.onupgradeneeded = event => {
        if (event.oldVersion < 1) {
          request.result.createObjectStore('images', { keyPath: 'id' });
          request.result.createObjectStore('meta', { keyPath: 'key' });
        }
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
    const record = await this.transaction<AlbumRecord>(['images', 'meta'], 'readwrite', (tx, done) => {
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
          // Explicit whitelist: never persist an uploaded original, credentials or UI state.
          const next: AlbumRecord = {
            id: input.id, number, name: numberedName(number), nameKey: nameKey(numberedName(number)),
            image: input.image, mimeType: input.image.type, generatedAt: input.generatedAt,
            pose: input.pose, colorHex: input.colorHex, style: input.style,
            glasses: { mode: input.glasses.mode, detected: input.glasses.detected },
            seed: input.seed, prompt: input.prompt, appVersion: input.appVersion
          };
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
    await this.transaction<void>(['images'], 'readwrite', (tx, done) => {
      tx.objectStore('images').delete(id);
      done(undefined);
    });
    this.revision.update(value => value + 1);
  }
}
