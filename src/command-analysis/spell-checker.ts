import type { Suggestion, Token } from './models';
import { DictionaryIndex } from './dictionary';
import { tokenize } from './normalizer';

// Optimal string alignment distance, including one adjacent transposition.
export function spellingDistance(a: string, b: string): number {
  const x = [...a], y = [...b];
  const rows = Array.from({ length: x.length + 1 }, () => Array<number>(y.length + 1).fill(0));
  for (let i=0;i<=x.length;i++) rows[i][0]=i;
  for (let j=0;j<=y.length;j++) rows[0][j]=j;
  for (let i=1;i<=x.length;i++) for (let j=1;j<=y.length;j++) {
    rows[i][j]=Math.min(rows[i-1][j]+1,rows[i][j-1]+1,rows[i-1][j-1]+(x[i-1]===y[j-1]?0:1));
    if(i>1 && j>1 && x[i-1]===y[j-2] && x[i-2]===y[j-1])rows[i][j]=Math.min(rows[i][j],rows[i-2][j-2]+1);
  }
  return rows[x.length][y.length];
}
export function suggestSpelling(token: Token, dictionary: DictionaryIndex): Suggestion | undefined {
  if (token.normalized.startsWith('#') || token.normalized.length < 3 || token.normalized.length > 48) return;
  const candidates = new Map<string, { id: string; text: string; distance: number }>();
  for (const entry of dictionary.dictionary.entries) {
    if (['grammar','reference'].includes(entry.category)) continue;
    for (const alias of [...entry.aliases.bg,...entry.aliases.en]) {
      const words=tokenize(alias); if(words.length!==1)continue;
      const distance=spellingDistance(token.normalized,words[0].normalized);
      if(distance>0 && distance<=(token.normalized.length>7?2:1)) {
        const old=candidates.get(entry.id);
        if(!old || distance<old.distance)candidates.set(entry.id,{id:entry.id,text:alias,distance});
      }
    }
  }
  const sorted=[...candidates.values()].sort((a,b)=>a.distance-b.distance || a.text.localeCompare(b.text,'bg'));
  return sorted.length ? {original:token.text,startIndex:token.startIndex,endIndex:token.endIndex,candidates:sorted.slice(0,8)} : undefined;
}
