import builtIn from './dictionary.json';
import type { CommandDictionary, Lexeme, Match, Token } from './models';
import { tokenize } from './normalizer';

export { validateDictionary } from './dictionary-validation.mjs';
import { validateDictionary } from './dictionary-validation.mjs';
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
  return environment === 'development' ? '/api/nosia/admin/dictionary/read' : 'https://nosia.dbzahariev.workers.dev/api/nosia/dictionary';
}
export class DictionaryRepository {
  private current = fallbackDictionary;
  private refreshSequence = 0;
  readonly warnings: string[] = [];
  constructor(private readonly environment: DictionaryEnvironment, private readonly cache?: DictionaryCache) {
    try { const cached = cache?.getItem(this.key); if (cached) this.current = validateDictionary(JSON.parse(cached)); }
    catch { this.warnings.push('Кешираният речник е невалиден. Използва се вграденият речник.'); }
  }
  private get key() { return 'nosia-command-dictionary-d1-v1-' + this.environment; }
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
