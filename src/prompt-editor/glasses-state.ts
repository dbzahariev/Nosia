import { analyzeCommands } from '../command-analysis/parser';
import type { GlassesPresence, TemplateCatalog, TextPair } from './models';

/** Auto may resolve to yes/no after detection; compare actual instructions, not just the mode label. */
export function glassesPresence(catalog:TemplateCatalog,mode:'auto'|'yes'|'no'):GlassesPresence {
  const same=(other:'yes'|'no')=>(['bg','en'] as const).every(lang=>catalog.glasses[mode][lang]===catalog.glasses[other][lang]);
  const yes=same('yes'),no=same('no');return yes===no?'unknown':yes?'present':'absent';
}
export function glassesCommands(presence:GlassesPresence,hex?:string) {
  if(presence==='unknown')return [];
  // Presence and preservation are both explicit in the yes template; no explicitly removes glasses.
  return analyzeCommands(presence==='present'?`Add ${hex??''} glasses. Preserve glasses.`:'Remove glasses.').commands;
}
export function glassesText(catalog:TemplateCatalog,mode:'auto'|'yes'|'no',hex?:string):TextPair {
  const text={...catalog.glasses[mode]};
  if(hex&&glassesPresence(catalog,mode)!=='absent') {
    const color=analyzeCommands(`Add ${hex} glasses`).commands[0].value.color!;
    text.bg+=` Използвай точно ${color.hex} (${color.rgb}) за рамките на очилата.`;
    text.en+=` Use exactly ${color.hex} (${color.rgb}) for the glasses frames.`;
  }
  return text;
}
