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
export type AlbumRecord = AlbumInput & { name: string; number: number; mimeType: string };

@Injectable({ providedIn: 'root' })
export class AlbumService {
  readonly revision = signal(0);
  private database?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('nosia-album', 1);
      let blocked = false;
      request.onupgradeneeded = () => {
        request.result.createObjectStore('images', { keyPath: 'id' });
        request.result.createObjectStore('meta', { keyPath: 'key' });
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
    work: (tx: IDBTransaction, done: (value: T) => void) => void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Album transaction aborted'));
      // Resolve only after commit, never on an individual write's success event.
      try { work(tx, value => { result = value; }); }
      catch (error) { tx.abort(); reject(error); }
    });
  }

  async add(input: AlbumInput): Promise<AlbumRecord> {
    if (!input.id || !(input.image instanceof Blob) || !input.image.type.startsWith('image/')) {
      throw new Error('Invalid album image');
    }
    const record = await this.transaction<AlbumRecord>(['images', 'meta'], 'readwrite', (tx, done) => {
      const images = tx.objectStore('images');
      const existing = images.get(input.id);
      existing.onsuccess = () => {
        if (existing.result) { done(existing.result); return; }
        const meta = tx.objectStore('meta');
        const sequence = meta.get('sequence');
        sequence.onsuccess = () => {
          const number = (sequence.result?.value ?? 0) + 1;
          // Explicit whitelist: never persist an uploaded original, credentials or UI state.
          const next: AlbumRecord = {
            id: input.id, number, name: 'Знаменосец ' + String(number).padStart(3, '0'),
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
    await this.transaction<void>(['images'], 'readwrite', (tx, done) => {
      const images = tx.objectStore('images');
      const request = images.get(id);
      request.onsuccess = () => {
        if (request.result) images.put({ ...request.result, name });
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
