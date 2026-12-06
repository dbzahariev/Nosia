import { describeColor } from '../color-description';
import type { AnalysisResult, ColorControlChange, CommandColor, Lexeme } from './models';

export function commandColor(hex: string, entry?: Lexeme): CommandColor {
  if(!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex))throw new Error('Невалиден HEX цвят.');
  const info=describeColor(hex);
  return {hex:info.hex,rgb:info.rgb,nameBg:entry?.bg??info.bg,nameEn:entry?.en??info.en,descriptionBg:info.bg,descriptionEn:info.en,
    source:entry?'dictionary':'hex',lexemeId:entry?.id};
}
export function applyColorModifiers(color:CommandColor,modifiers:string[],entry?:Lexeme):CommandColor {
  // An explicit numeric color always wins; qualitative words must never rewrite it.
  if(color.source==='hex'||!modifiers.includes('bright'))return color;
  const hex=entry?.shades?.bright;
  if(!hex)throw new Error('Липсва речникова стойност за яркия нюанс. Уточнете точен HEX.');
  return commandColor(hex,entry);
}
// Bidirectional data adapters only, without subscribing to or writing UI controls.
export const colorFromControl = (hex: string): CommandColor => commandColor(hex);
export function colorChangesForControls(result: AnalysisResult, confirmedPartial=false): ColorControlChange[] {
  if(result.requiresConfirmation&&!confirmedPartial)throw new Error('Потвърдете изрично частичния цветови резултат.');
  return result.commands.filter(command=>command.status==='recognized' && !command.conflicts.length &&
    !command.value.negated && (command.action==='add'||command.action==='change') && command.value.color && command.target)
    .map(command=>({target:command.target!,hex:command.value.color!.hex}));
}
