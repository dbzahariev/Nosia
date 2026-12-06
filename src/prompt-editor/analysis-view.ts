import type { AnalysisResult, CommandStatus, StructuredCommand } from '../command-analysis/models';
import { analyzeCommands } from '../command-analysis/parser';
import type { Language } from './models';

export interface Highlight { startIndex:number; endIndex:number; text:string; status:CommandStatus|null; commandIndex:number|null }
export interface Correction { source:string; startIndex:number; endIndex:number; original:string; text:string; id:string }

/** Use original UTF-16 offsets, retaining every separator, space and code point. */
export function highlights(source:string,result:AnalysisResult|null):Highlight[] {
  if(!result||result.originalText!==source)return [{startIndex:0,endIndex:source.length,text:source,status:null,commandIndex:null}];
  if(!result.commands.length)return [{startIndex:0,endIndex:source.length,text:source,status:source.trim()?'unsupported':null,commandIndex:null}];
  const spans:Highlight[]=[];let end=0;
  for(const [commandIndex,command] of result.commands.entries()) {
    if(command.startIndex<end||command.endIndex>source.length||source.slice(command.startIndex,command.endIndex)!==command.originalText)
      return [{startIndex:0,endIndex:source.length,text:source,status:null,commandIndex:null}];
    if(command.startIndex>end)spans.push({startIndex:end,endIndex:command.startIndex,text:source.slice(end,command.startIndex),status:null,commandIndex:null});
    spans.push({...command,text:source.slice(command.startIndex,command.endIndex),commandIndex});end=command.endIndex;
  }
  if(end<source.length)spans.push({startIndex:end,endIndex:source.length,text:source.slice(end),status:null,commandIndex:null});
  return spans;
}

/** Only dictionary spelling candidates that make the affected command unambiguous. */
export function corrections(result:AnalysisResult,command:StructuredCommand):Correction[] {
  if(!result.commands.includes(command)||command.status==='recognized'||command.conflicts.length)return [];
  const choices:Correction[]=[];
  for(const suggestion of command.suggestions)for(const candidate of suggestion.candidates) {
    if(suggestion.startIndex<command.startIndex||suggestion.endIndex>command.endIndex||result.originalText.slice(suggestion.startIndex,suggestion.endIndex)!==suggestion.original)continue;
    const text=result.originalText.slice(0,suggestion.startIndex)+candidate.text+result.originalText.slice(suggestion.endIndex);
    if(text.length>20000)continue;
    const updated=analyzeCommands(text);
    const affected=updated.commands.find(c=>c.startIndex<=suggestion.startIndex&&c.endIndex>=suggestion.startIndex+candidate.text.length);
    if(affected?.status==='recognized'&&!affected.conflicts.length)choices.push({source:result.originalText,...suggestion,text:candidate.text,id:candidate.id});
  }
  return choices;
}

export function replaceCorrection(source:string,result:AnalysisResult,choice:Correction):string {
  if(source!==result.originalText||choice.source!==source||!result.commands.some(command=>corrections(result,command).some(c=>
    c.startIndex===choice.startIndex&&c.endIndex===choice.endIndex&&c.original===choice.original&&c.text===choice.text&&c.id===choice.id)))throw Error('stale');
  return source.slice(0,choice.startIndex)+choice.text+source.slice(choice.endIndex);
}

const reasons:Record<string,string>={
  'Липсва поддържан обект.':'No supported object was identified. Name the object explicitly.',
  'Посочени са няколко обекта. Уточнете отделните команди.':'Several objects were named. Use separate explicit commands.',
  'Неясна препратка. Посочете изрично обекта.':'The reference is ambiguous. Name the object explicitly.',
  'Липсва поддържано действие.':'No supported action was identified.',
  'Неясни действия. Разделете командата.':'The actions are ambiguous. Split the command.',
  'Изключване на характеристика или неясен обхват на отрицанието. Уточнете с отделна команда.':'An attribute exclusion or scope of negation is ambiguous. Use a separate command.',
  'Неясни стар и нов цвят. Посочете ги изрично за един обект.':'The old and new colors are ambiguous. Specify them for one object.',
  'Уточнете дали модификаторът „ярко“ описва стария или новия цвят в отделна команда.':'Clarify whether bright describes the old or the new color in a separate command.',
  'Посочен е стар цвят, но липсва новият цвят.':'An old color is specified, but the new color is missing.',
  'Неподдържани символи в командата.':'The command contains unsupported symbols.',
  'Липсва нова стойност за промяната.':'The change has no new value.',
  'Няколко отрицания. Уточнете смисъла на командата.':'Several negations were found. Clarify the intended meaning.',
  'Противоречиви модификатори в една команда.':'The command has conflicting modifiers.',
  'Посочете цвят за модификатора „ярко“.':'Specify a color for the bright modifier.',
  'Липсва речникова стойност за яркия нюанс. Уточнете точен HEX.':'This bright shade has no dictionary value. Specify an exact HEX color.',
  'Недовършена команда. Уточнете текста след свързващата дума.':'The command is incomplete. Complete the text after the connecting word.',
};
export function problemReasons(command:StructuredCommand,language:Language):string[] {
  if(command.conflicts.length)return [language==='bg'?'Противоречиви инструкции за един и същ обект. Уточнете желания резултат.':'Conflicting instructions for the same object. Clarify the intended result.'];
  if(language==='bg')return [...command.warnings];
  return [...new Set(command.warnings.map(w=>reasons[w]??(w.startsWith('Неразпознат текст: ')?'Unrecognized text: '+w.slice('Неразпознат текст: '.length):
    w.startsWith('Невалиден HEX цвят: ')?'Invalid HEX color: '+w.slice('Невалиден HEX цвят: '.length):'This attribute is not supported unambiguously. Specify a supported value.')))];
}
