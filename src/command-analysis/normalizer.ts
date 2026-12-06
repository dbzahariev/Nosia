import type { Token } from './models';

// Normalize token contents only: offsets always refer to the unmodified UTF-16 input.
export function normalizeWord(text: string): string { return text.normalize('NFC').toLocaleLowerCase('bg'); }
export function tokenize(text: string, offset = 0): Token[] {
  return [...text.matchAll(/#[\p{L}\p{N}]+|[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu)].map(match => ({
    text: match[0], normalized: normalizeWord(match[0]).replace('’', "'"),
    startIndex: offset + match.index!, endIndex: offset + match.index! + match[0].length,
  }));
}
