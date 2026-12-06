import builtIn from './dictionary.json';
import type { Category, CommandDictionary, Lexeme, Match, Token } from './models';
import { tokenize } from './normalizer';

const categories: Category[] = ['action','accessory','clothing','appearance','color','pose','modifier','negation','grammar','reference'];
export function validateDictionary(input: unknown): CommandDictionary {
  if (!input || typeof input !== 'object') throw new Error('Невалиден речник.');
  const data = input as CommandDictionary;
  if (data.schemaVersion !== 1 || typeof data.revision !== 'string' || !data.revision.trim() ||
      !Array.isArray(data.entries) || !data.entries.length || data.entries.length > 10000)
    throw new Error('Неподдържана структура на речника.');
  const ids = new Set<string>(), aliases = new Map<string, string>();
  for (const entry of data.entries) {
    if (!entry || !/^[a-z][a-zA-Z0-9]*$/.test(entry.id) || ids.has(entry.id) || !categories.includes(entry.category) ||
        typeof entry.bg !== 'string' || typeof entry.en !== 'string' || !entry.aliases)
      throw new Error('Невалиден речников запис.');
    ids.add(entry.id);
    if(entry.articleEn!==undefined && !['a','an'].includes(entry.articleEn))throw new Error('Невалиден английски член.');
    if(entry.negativeBg!==undefined && (typeof entry.negativeBg!=='string' || !entry.negativeBg.trim()))throw new Error('Невалидно отрицание.');
    if(entry.category==='negation' && !['action','attribute'].includes(entry.negationScope!))throw new Error('Липсва обхват на отрицанието.');
    if(entry.parent!==undefined && typeof entry.parent!=='string')throw new Error('Невалиден родител.');
    if(entry.shades!==undefined) {
      if(entry.category!=='color'||!entry.shades||typeof entry.shades!=='object'||Array.isArray(entry.shades)||
        Object.values(entry.shades).some(hex=>typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex)))throw new Error('Невалидна речникова стойност за нюанс.');
    }
    if (entry.category === 'action' && !['add','remove','change','preserve'].includes(entry.action!)) throw new Error('Невалидно действие.');
    if (entry.category === 'color' && !/^#[0-9a-f]{6}$/i.test(entry.hex!)) throw new Error('Невалиден речников HEX.');
    for (const language of ['bg','en'] as const) {
      const words = entry.aliases[language];
      if (!Array.isArray(words) || !words.length) throw new Error('Липсва езиков вариант.');
      for (const word of words) {
        if (typeof word !== 'string' || !word.trim() || word.length > 160 || !tokenize(word).length) throw new Error('Невалиден синоним.');
        const key = tokenize(word).map(token => token.normalized).join(' ');
        if (aliases.has(key) && aliases.get(key) !== entry.id) throw new Error('Двусмислен речников синоним.');
        aliases.set(key, entry.id);
      }
    }
  }
  for (const entry of data.entries) if (entry.parent && (!ids.has(entry.parent) || entry.parent === entry.id)) throw new Error('Невалиден родител.');
  const entries=new Map(data.entries.map(entry=>[entry.id,entry]));
  const completed=new Set<string>();
  for(const entry of data.entries) {
    const chain=new Set<string>();let current:Lexeme|undefined=entry;
    // Iterative traversal also handles a valid deep hierarchy without stack overflow.
    while(current&&!completed.has(current.id)) {
      if(chain.has(current.id))throw new Error('Циклична родителска зависимост в речника.');
      chain.add(current.id);current=current.parent?entries.get(current.parent):undefined;
    }
    for(const id of chain)completed.add(id);
    for(const modifier of Object.keys(entry.shades??{}))if(entries.get(modifier)?.category!=='modifier')throw new Error('Невалиден модификатор на нюанс.');
  }
  // Isolate consumers from remote/cached objects and subsequent mutation.
  const clone = JSON.parse(JSON.stringify(data)) as CommandDictionary;
  for (const entry of clone.entries) {
    if(entry.shades)Object.freeze(entry.shades);
    Object.freeze(entry.aliases.bg); Object.freeze(entry.aliases.en); Object.freeze(entry.aliases); Object.freeze(entry);
  }
  Object.freeze(clone.entries);
  return Object.freeze(clone);
}
export const fallbackDictionary = validateDictionary(builtIn);

export class DictionaryIndex {
  readonly byId: ReadonlyMap<string, Lexeme>;
  private readonly phrases: { words: string[]; entry: Lexeme }[];
  constructor(readonly dictionary: CommandDictionary) {
    this.dictionary = dictionary = validateDictionary(dictionary);
    this.byId = new Map(dictionary.entries.map(entry => [entry.id, entry]));
    this.phrases = dictionary.entries.flatMap(entry => [...entry.aliases.bg, ...entry.aliases.en]
      .map(alias => ({ words: tokenize(alias).map(token => token.normalized), entry })))
      .sort((a,b) => b.words.length - a.words.length);
  }
  match(tokens: Token[]): Match[] {
    const matches: Match[] = [];
    for (let first = 0; first < tokens.length;) {
      const found = this.phrases.find(phrase => phrase.words.every((word, i) => tokens[first+i]?.normalized === word));
      if (!found) { first++; continue; }
      const last = first + found.words.length - 1;
      matches.push({ entry: found.entry, first, last, startIndex: tokens[first].startIndex, endIndex: tokens[last].endIndex });
      first = last + 1;
    }
    return matches;
  }
}

export interface DictionaryCache { getItem(key: string): string | null; setItem(key: string, value: string): void }
export type DictionaryTransport = (url: string) => Promise<unknown>;
export type DictionaryEnvironment = 'development' | 'production';
export function dictionaryUrl(environment: DictionaryEnvironment): string {
  const branch = environment === 'development' ? 'develop' : 'main';
  return `https://raw.githubusercontent.com/dbzahariev/Nosia/${branch}/src/command-analysis/dictionary.json`;
}
export class DictionaryRepository {
  private current = fallbackDictionary;
  private refreshSequence = 0;
  readonly warnings: string[] = [];
  constructor(private readonly environment: DictionaryEnvironment, private readonly cache?: DictionaryCache) {
    try { const cached = cache?.getItem(this.key); if (cached) this.current = validateDictionary(JSON.parse(cached)); }
    catch { this.warnings.push('Кешираният речник е невалиден. Използва се вграденият речник.'); }
  }
  private get key() { return 'nosia-command-dictionary-v1-' + this.environment; }
  snapshot(): CommandDictionary { return this.current; }
  // Explicit separate operation. No automatic fetching, tokens or administrative writes.
  async refresh(transport: DictionaryTransport): Promise<boolean> {
    const sequence=++this.refreshSequence;
    try {
      const next = validateDictionary(await transport(dictionaryUrl(this.environment)));
      // Only the most recently requested refresh may publish or persist a snapshot.
      if(sequence!==this.refreshSequence)return false;
      this.current = next;
      try { this.cache?.setItem(this.key, JSON.stringify(next)); }
      catch { this.warnings.push('Речникът е зареден, но локалният кеш не е достъпен.'); }
      return true;
    } catch {
      if(sequence===this.refreshSequence)this.warnings.push('Речникът не е зареден. Запазен е последният валиден локален речник.');
      return false;
    }
  }
}
