import type { AnalysisResult, Lexeme, StructuredCommand } from './models';
import { DictionaryIndex, fallbackDictionary } from './dictionary';
import { tokenize } from './normalizer';
import { suggestSpelling } from './spell-checker';
import { CommandContext } from './context-resolver';
import { applyColorModifiers, commandColor } from './color-adapter';
import { detectConflicts } from './conflict-detector';
import { normalizeSuggestionTerm, suggestionCollectionText } from './suggestion-privacy.mjs';

const targetCategories = ['accessory','clothing','appearance','pose'];
type SharedVerb={entry:Lexeme;normalized:string};
type Segment={text:string;start:number;sharedVerb?:SharedVerb};
function segments(text: string, index: DictionaryIndex): Segment[] {
  const result: {text:string;start:number}[]=[];
  for(const sentence of text.matchAll(/[^,;.!?\n]+/gu)) {
    const tokens=tokenize(sentence[0],sentence.index),matches=index.match(tokens);
    const cuts=[sentence.index!];
    for(let i=0;i<tokens.length;i++) {
      if(!['и','а','and'].includes(tokens[i].normalized))continue;
      const nextAction=matches.find(match=>match.entry.category==='action' && match.first>i && match.first<=i+3);
      if(nextAction && matches.some(match=>match.entry.category==='action' && match.last<i))cuts.push(tokens[i].endIndex);
    }
    cuts.push(sentence.index!+sentence[0].length);
    for(let i=0;i<cuts.length-1;i++) {
      let raw=text.slice(cuts[i],cuts[i+1]);
      // Conjunction belongs to the boundary, not the preceding command.
      if(i<cuts.length-2)raw=raw.replace(/(?:\s+)(?:и|а|and)\s*$/iu,'');
      const leading=raw.length-raw.trimStart().length;
      raw=raw.trim(); if(raw)result.push({text:raw,start:cuts[i]+leading});
    }
  }
  return result.flatMap(segment=>coordinatedSegments(segment,index));
}

/** Inherit only one explicit positive change verb across complete, independently valid clauses. */
function coordinatedSegments(segment:Segment,index:DictionaryIndex):Segment[] {
  const tokens=tokenize(segment.text),matches=index.match(tokens),actions=matches.filter(match=>match.entry.category==='action');
  if(actions.length!==1||actions[0].entry.action!=='change'||matches.some(match=>['negation','reference'].includes(match.entry.category)))return [segment];
  const boundaries=tokens.filter(token=>['и','а','and'].includes(token.normalized));
  const cuts:number[]=[];
  for(let i=0;i<boundaries.length;i++) {
    const following=segment.text.slice(boundaries[i].endIndex,boundaries[i+1]?.startIndex??segment.text.length);
    if(index.match(tokenize(following)).some(match=>targetCategories.includes(match.entry.category)))cuts.push(boundaries[i].startIndex);
  }
  if(!cuts.length)return [segment];
  const verb:SharedVerb={entry:actions[0].entry,normalized:tokens[actions[0].first].normalized};
  const parts:Segment[]=[];let offset=0;
  for(const end of [...cuts,segment.text.length]) {
    const raw=segment.text.slice(offset,end),leading=raw.length-raw.trimStart().length;
    parts.push({text:raw.trim(),start:segment.start+offset+leading,...(parts.length?{sharedVerb:verb}:{})});
    offset=boundaries.find(token=>token.startIndex===end)?.endIndex??end;
  }
  // An incomplete tail, mixed scope or unsupported word invalidates inheritance for the whole group.
  if(parts.some(part=>parseSegment(part.text,part.start,index,new CommandContext(),part.sharedVerb).status!=='recognized'))return [segment];
  return parts;
}

export function renderCommand(command: StructuredCommand, index: DictionaryIndex): void {
  if(command.status!=='recognized' || !command.action || !command.target)return;
  const target=index.byId.get(command.target)!;
  const action=index.dictionary.entries.find(entry=>entry.action===command.action)!;
  const value=command.value;
  const mods=value.modifiers.map(id=>index.byId.get(id)!);
  const prefixEn=mods.filter(entry=>entry.id==='bright').map(entry=>entry.en+' ').join('');
  const color=value.color ? prefixEn+value.color.nameEn : '';
  const old=value.previousColor?.nameEn;
  const related=value.relatedTarget?index.byId.get(value.relatedTarget):undefined;
  let en='';
  if(command.action==='change') {
    const modifier=mods.filter(entry=>entry.id!=='bright').map(entry=>entry.en).join(' ');
    en=modifier ? `Make the ${target.en} ${modifier}${color?' and '+color:''}`
      : `Change the ${old?old+' ':''}${target.en}${color?' to '+color:''}`;
  } else {
    en=`${action.en} ${command.action==='add'&&target.articleEn?target.articleEn+' ':''}${color?color+' ':''}${target.en}`;
    const remaining=mods.filter(entry=>entry.id!=='bright').map(entry=>entry.en).join(' ');
    if(remaining)en+=' '+remaining;
  }
  if(related)en+=' on the '+related.en;
  if(value.negated)en='Do not '+en[0].toLowerCase()+en.slice(1);
  command.textEn=en+'.';
  const attrs=[...mods.map(entry=>entry.bg),value.color?.nameBg].filter(Boolean).join(' ');
  command.textBg=(value.negated?'Не '+(action.negativeBg??action.bg.toLocaleLowerCase('bg')):action.bg)+' '+target.bg+
    (value.previousColor?' от '+value.previousColor.nameBg:'')+(attrs?' — '+attrs:'')+
    (related?' върху '+related.bg:'')+'.';
}

function parseSegment(raw: string, start: number, index: DictionaryIndex, context: CommandContext, sharedVerb?:SharedVerb): StructuredCommand {
  const tokens=tokenize(raw,start),matches=index.match(tokens);
  const actions=matches.filter(match=>match.entry.category==='action');
  if(!actions.length&&sharedVerb)actions.push({entry:sharedVerb.entry,first:-1,last:-1,startIndex:start,endIndex:start});
  const targets=matches.filter(match=>targetCategories.includes(match.entry.category));
  const hasReference=matches.some(match=>match.entry.category==='reference');
  const resolution=context.resolve(targets,hasReference);
  const negations=matches.filter(match=>match.entry.category==='negation');
  const actionNegations=negations.filter(match=>match.entry.negationScope==='action' &&
    actions.length===1 && match.last<actions[0].first);
  const command:StructuredCommand={originalText:raw,startIndex:start,endIndex:start+raw.length,status:'recognized',
    action:actions.length===1?actions[0].entry.action!:null,target:resolution.target,
    value:{modifiers:matches.filter(match=>match.entry.category==='modifier').map(match=>match.entry.id),
      negated:actionNegations.length>0,relatedTarget:resolution.relatedTarget},
    textBg:'',textEn:'',suggestions:[],conflicts:[],warnings:[],unknownTokens:[]};
  if(resolution.warning)command.warnings.push(resolution.warning);
  if(negations.some(match=>!actionNegations.includes(match)))
    command.warnings.push('Изключване на характеристика или неясен обхват на отрицанието. Уточнете с отделна команда.');
  if(actions.length!==1)command.warnings.push(actions.length?'Неясни действия. Разделете командата.':'Липсва поддържано действие.');
  const covered=new Set(matches.flatMap(match=>Array.from({length:match.last-match.first+1},(_,i)=>match.first+i)));
  const colors: {first:number;last:number;value:ReturnType<typeof commandColor>}[]=[];
  for(const match of matches.filter(match=>match.entry.category==='color'))colors.push({...match,value:commandColor(match.entry.hex!,match.entry)});
  for(let i=0;i<tokens.length;i++)if(tokens[i].normalized.startsWith('#')) {
    try { colors.push({first:i,last:i,value:commandColor(tokens[i].text)}); covered.add(i); }
    catch { command.warnings.push('Невалиден HEX цвят: '+tokens[i].text); }
  }
  colors.sort((a,b)=>a.first-b.first);
  // Copulas are grammatical only between one change target and a following color.
  const colorTransitions=new Set<number>();
  if(command.action==='change'&&targets.length===1) {
    const first=targets[0].last+1;
    if(tokens[first]?.normalized==='да'&&['е','бъде','стане'].includes(tokens[first+1]?.normalized)&&
      colors.some(color=>color.first>=first+2&&tokens.slice(first+2,color.first).every((_,offset)=>covered.has(first+2+offset)))) {
      covered.add(first);covered.add(first+1);colorTransitions.add(first+1);
    }
  }
  const between=(start:number,end:number,words:string[])=>tokens.slice(start,end).some((token,offset)=>words.includes(token.normalized)||words.includes('стане')&&colorTransitions.has(start+offset));
  if(colors.length===1)command.value.color=colors[0].value;
  else if(colors.length===2 && command.action==='change' && targets.length===1 &&
      (colors[0].last<targets[0].first && colors[1].first>targets[0].last &&
        between(targets[0].last+1,colors[1].first,['to','into','на','стане','станат']) ||
       between(targets[0].last+1,colors[0].first,['from','от']) &&
        between(colors[0].last+1,colors[1].first,['to','into','на','стане','станат']))) {
    command.value.previousColor=colors[0].value;command.value.color=colors[1].value;
  } else if(colors.length===2 && command.action==='change' && targets.length===1 &&
      between(targets[0].last+1,colors[0].first,['to','into','на']) &&
      between(colors[0].last+1,colors[1].first,['from','от'])) {
    command.value.previousColor=colors[1].value;command.value.color=colors[0].value;
  } else if(colors.length>1)command.warnings.push('Неясни стар и нов цвят. Посочете ги изрично за един обект.');
  if(command.value.previousColor && command.value.modifiers.includes('bright'))
    command.warnings.push('Уточнете дали модификаторът „ярко“ описва стария или новия цвят в отделна команда.');
  if(command.value.color && !command.value.previousColor) {
    try { command.value.color=applyColorModifiers(command.value.color,command.value.modifiers,index.byId.get(command.value.color.lexemeId!)); }
    catch(error) { command.warnings.push((error as Error).message); }
  }
  if(colors.length===1 && command.action==='change' && targets.length===1 &&
      (colors[0].last<targets[0].first && !['make','направи','оцвети'].includes(sharedVerb?.normalized??tokens[actions[0].first].normalized) ||
       tokens.some(token=>['from','от'].includes(token.normalized)))) {
    command.value.previousColor=colors[0].value;delete command.value.color;
    command.warnings.push('Посочен е стар цвят, но липсва новият цвят.');
  }
  for(let i=0;i<tokens.length;i++)if(!covered.has(i)) {
    command.warnings.push('Неразпознат текст: '+tokens[i].text);
    const suggestion=suggestSpelling(tokens[i],index);if(suggestion)command.suggestions.push(suggestion);
    if(actions.length===1 && !suggestion?.candidates.length && normalizeSuggestionTerm(tokens[i].text))command.unknownTokens.push(tokens[i]);
  }
  // Symbols and numbers are not silently dropped by tokenization.
  let residue=raw;
  for(const token of [...tokens].reverse())residue=residue.slice(0,token.startIndex-start)+' '.repeat(token.endIndex-token.startIndex)+residue.slice(token.endIndex-start);
  if(/[^\s'’"“”():—–-]/u.test(residue))command.warnings.push('Неподдържани символи в командата.');
  if(command.action==='change' && !command.value.negated && !command.value.color && !command.value.modifiers.length)command.warnings.push('Липсва нова стойност за промяната.');
  if(matches.filter(match=>match.entry.category==='negation').length>1)command.warnings.push('Няколко отрицания. Уточнете смисъла на командата.');
  if(command.value.modifiers.includes('shorter')&&command.value.modifiers.includes('longer'))command.warnings.push('Противоречиви модификатори в една команда.');
  if(command.value.modifiers.includes('bright')&&!command.value.color)command.warnings.push('Посочете цвят за модификатора „ярко“.');
  if(tokens.length && ['and','with','from','to','into','on','и','а','с','със','от','на','да'].includes(tokens.at(-1)!.normalized))
    command.warnings.push('Недовършена команда. Уточнете текста след свързващата дума.');
  if(command.warnings.length)command.status=command.action && command.target?'ambiguous':'unsupported';
  if(resolution.warning?.startsWith('Неясна') || targets.length>1)command.status='ambiguous';
  renderCommand(command,index);
  context.remember(command.target?[command.target]:[],command.status==='recognized');
  // The shared-verb group named several objects; a later pronoun must not silently choose the last one.
  if(sharedVerb)context.remember([],false);
  return command;
}

export function analyzeCommands(text: string, index=new DictionaryIndex(fallbackDictionary)): AnalysisResult {
  if(text.length>20000)throw new Error('Текстът е твърде дълъг. Максимум 20000 знака.');
  const context=new CommandContext();
  const commands=segments(text,index).map(segment=>parseSegment(segment.text,segment.start,index,context,segment.sharedVerb));
  const safeTokens=new Set(tokenize(suggestionCollectionText(text)).map(token=>`${token.startIndex}:${token.endIndex}`));
  for(const command of commands)command.unknownTokens=command.unknownTokens.filter(token=>safeTokens.has(`${token.startIndex}:${token.endIndex}`));
  const conflicts=detectConflicts(commands);
  const all=commands.length>0 && commands.every(command=>command.status==='recognized');
  return {originalText:text,status:all?'recognized':commands.some(command=>command.status!=='unsupported')?'ambiguous':'unsupported',
    commands,conflicts,requiresConfirmation:!all};
}
