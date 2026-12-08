import { analyzeCommands, renderCommand } from '../command-analysis/parser';
import { DictionaryIndex, fallbackDictionary } from '../command-analysis/dictionary';
import { detectConflicts } from '../command-analysis/conflict-detector';
import { tokenize } from '../command-analysis/normalizer';
import type { StructuredCommand } from '../command-analysis/models';
import { renderGarmentColors } from './template-adapter';
import { glassesCommands, glassesPresence, glassesText } from './glasses-state';
import type { EditOptions, EditorControls, Language, PromptBinding, PromptDocument, PromptProposal, TemplateCatalog, TextPair } from './models';

const languages:Language[]=['bg','en'];
const defaultIndex=new DictionaryIndex(fallbackDictionary);
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
export const documentKey=(document:PromptDocument):string=>JSON.stringify(document);
const unique=(text:string,part:string)=>!!part&&text.split(part).length===2;
const semantics=(c:StructuredCommand)=>[c.target,c.action,c.value.negated,c.value.color?.hex,c.value.previousColor?.hex,[...c.value.modifiers].sort(),c.value.relatedTarget];
const sameValue=(a:StructuredCommand,b:StructuredCommand)=>JSON.stringify(semantics(a))===JSON.stringify(semantics(b));
const colorCommand=(target:string,hex:string,index=defaultIndex)=>analyzeCommands(`Make ${target} ${hex}`,index).commands[0];

/** Preserve known spans after manual edits; never re-identify a changed span by guessing. */
export function reconcileDocument(document:PromptDocument,texts:TextPair):PromptDocument {
  const next=clone(document);next.texts=clone(texts);
  next.bindings=next.bindings.filter(binding=>languages.every(lang=>unique(texts[lang],binding.text[lang])));
  return next;
}

export function createDocument(texts:TextPair,catalog:TemplateCatalog,controls:EditorControls,index=defaultIndex):PromptDocument {
  const doc:PromptDocument={texts:clone(texts),catalog:clone(catalog),controls:clone(controls),bindings:[]};
  if(languages.every(lang=>unique(texts[lang],catalog.colorBlock[lang])))doc.bindings.push({id:'garment-colors',targets:['shirt','trousers'],text:clone(catalog.colorBlock),kind:'colors',commands:clone(['shirt','trousers'].map(target=>colorCommand(target,controls.colors[target],index)))});
  // Album snapshots may contain the editor's exact independent garment block.
  if(!doc.bindings.length&&controls.colors.shirt&&controls.colors.trousers) {
    try {
      const block=renderGarmentColors(doc);
      if(languages.every(lang=>unique(texts[lang],block[lang])))doc.bindings.push({id:'garment-colors',targets:['shirt','trousers'],text:block,kind:'colors',commands:clone(['shirt','trousers'].map(target=>colorCommand(target,controls.colors[target],index)))});
    } catch { /* Custom catalogs need not contain a garment template. */ }
  }
  const modes=[controls.glassesMode,...(['auto','yes','no'] as const).filter(mode=>mode!==controls.glassesMode)];
  const candidates=[...(controls.colors.glasses?modes.filter(mode=>glassesPresence(catalog,mode)!=='absent').map(mode=>({mode,hex:controls.colors.glasses})):[]),...modes.map(mode=>({mode,hex:undefined}))];
  for(const {mode,hex} of candidates)if(!doc.bindings.some(binding=>binding.id==='glasses')) {
    const text=glassesText(catalog,mode,hex),presence=glassesPresence(catalog,mode);
    if(languages.every(lang=>unique(texts[lang],text[lang])))doc.bindings.push({id:'glasses',targets:['glasses'],text,kind:'glasses',presence,commands:clone(glassesCommands(presence,hex))});
  }
  // A manual prompt is editable only through unambiguous corresponding BG/EN commands.
  if(texts.bg.length>20000||texts.en.length>20000)return doc;
  const bg=analyzeCommands(texts.bg,index),en=analyzeCommands(texts.en,index);
  for(const command of en.commands.filter(command=>command.status==='recognized')) {
    if(!command.value.negated&&doc.bindings.some(binding=>binding.targets.includes(command.target!)))continue;
    const peers=bg.commands.filter(other=>other.status==='recognized'&&sameValue(other,command));
    if(peers.length!==1||!command.value.negated&&en.commands.filter(other=>other.target===command.target&&!other.value.negated).length!==1)continue;
    const pair={bg:peers[0].originalText,en:command.originalText};
    for(const lang of languages) {
      const source=lang==='bg'?peers[0]:command;
      if(texts[lang][source.endIndex]==='.')pair[lang]+='.';
    }
    if(doc.bindings.some(binding=>languages.every(lang=>binding.text[lang].includes(pair[lang]))))continue;
    if(languages.every(lang=>unique(texts[lang],pair[lang]))) {
      doc.bindings.push({id:'command:'+command.target,targets:[command.target!],text:pair,kind:command.value.negated?'prohibition':'command',commands:[clone(command)]});
      if(command.value.color&&!command.value.negated&&command.action!=='remove')doc.controls.colors[command.target!]=command.value.color.hex;
    }
  }
  return doc;
}

function safeBinding(doc:PromptDocument,binding:PromptBinding,target:string,index=defaultIndex):boolean {
  for(const lang of languages) {
    if(!unique(doc.texts[lang],binding.text[lang]))return false;
    let residual=doc.texts[lang],baseline=doc.catalog.prompt[lang];
    for(const known of doc.bindings) {
      residual=residual.replace(known.text[lang],'');baseline=baseline.replace(known.text[lang],'');
    }
    baseline=baseline.replace(doc.catalog.colorBlock[lang],'');
    for(const mode of ['auto','yes','no'] as const)baseline=baseline.replace(doc.catalog.glasses[mode][lang],'');
    const addedLines=residual.split('\n').filter(line=>line.trim()&&!baseline.split('\n').includes(line));
    if(addedLines.some(line=>index.match(tokenize(line)).some(match=>match.entry.id===target)))return false;
  }
  return true;
}
function replaceBinding(doc:PromptDocument,binding:PromptBinding,text:TextPair):void {
  for(const lang of languages) {
    if(!unique(doc.texts[lang],binding.text[lang]))throw Error('ambiguous');
    doc.texts[lang]=doc.texts[lang].replace(binding.text[lang],text[lang]);
  }
  binding.text=clone(text);
}
function appendBinding(doc:PromptDocument,command:StructuredCommand,kind:'command'|'prohibition'):void {
  const id=(kind==='prohibition'?'prohibition:':'command:')+JSON.stringify(semantics(command));
  if(doc.bindings.some(binding=>binding.id===id))return;
  const text={bg:command.textBg,en:command.textEn};
  for(const lang of languages)doc.texts[lang]+=(doc.texts[lang]?'\n\n':'')+text[lang];
  doc.bindings.push({id,targets:[command.target!],kind,text,commands:[clone(command)]});
}
function replaceGlasses(doc:PromptDocument,binding:PromptBinding,mode:'auto'|'yes'|'no',hex?:string):void {
  const presence=glassesPresence(doc.catalog,mode),commands=glassesCommands(presence,hex);
  const prohibitions=doc.bindings.filter(other=>other.kind==='prohibition'&&other.targets.includes('glasses')).flatMap(other=>other.commands);
  if(presence==='unknown'&&prohibitions.length)throw Error('ambiguous');
  if(detectConflicts(clone([...prohibitions,...commands])).length)throw Error('conflict');
  replaceBinding(doc,binding,glassesText(doc.catalog,mode,hex));binding.presence=presence;binding.commands=clone(commands);
  doc.controls.glassesMode=mode;
  if(hex&&presence!=='absent')doc.controls.colors.glasses=hex;else delete doc.controls.colors.glasses;
}
/** The explicit auto UI choice is distinct from the instruction to preserve the current glasses. */
export function setGlassesModeDocument(document:PromptDocument,mode:'auto'|'yes'|'no',index=defaultIndex):PromptDocument {
  const next=clone(document),binding=next.bindings.find(binding=>binding.kind==='glasses');
  if(!binding||!safeBinding(next,binding,'glasses',index))throw Error('ambiguous');
  replaceGlasses(next,binding,mode);return next;
}
function applyCommand(doc:PromptDocument,command:StructuredCommand,options:EditOptions,index=defaultIndex):void {
  const target=command.target!;
  const binding=doc.bindings.find(binding=>binding.kind!=='prohibition'&&binding.targets.includes(target));
  if(binding&&!safeBinding(doc,binding,target,index))throw Error('ambiguous');
  if(command.value.negated&&binding?.kind==='glasses'&&binding.presence==='unknown')throw Error('ambiguous');
  // Existing prohibitions must remain compatible; a new prohibition cannot contradict current state.
  const comparisons=doc.bindings.filter(other=>command.value.negated||other.kind==='prohibition').flatMap(other=>other.commands);
  if(detectConflicts(clone([...comparisons,command])).length)throw Error('conflict');
  if(command.value.negated){appendBinding(doc,command,'prohibition');return;}
  if(!binding&&command.action==='change') {
    if(!options.missing[target])throw Error('missing');
    if(options.missing[target]==='skip')return;
  }
  if(!binding) {
    // Unknown manual references are not an absent object and cannot be overwritten by adding.
    if(languages.some(lang=>index.match(tokenize(doc.texts[lang])).some(match=>match.entry.id===target)))throw Error('ambiguous');
    let addition=command;
    if(command.action==='change') {
      const entry=index.byId.get(target)!;
      const words=command.value.modifiers.map(id=>index.byId.get(id)!.en).join(' ');
      addition=analyzeCommands(`Add ${words} ${command.value.color?.hex??''} ${entry.aliases.en[0]}`,index).commands[0];
      if(addition.status!=='recognized')throw Error('unsupported');
    }
    appendBinding(doc,addition,'command');if(command.value.color)doc.controls.colors[target]=command.value.color.hex;return;
  }
  const current=binding.commands.find(other=>other.target===target);
  if(command.value.previousColor&&current?.value.color?.hex!==command.value.previousColor.hex&&current?.value.color?.hex!==command.value.color?.hex)throw Error('ambiguous');
  if(command.action==='remove'&&command.value.color&&current?.value.color?.hex!==command.value.color.hex)throw Error('ambiguous');
  if(binding.kind==='colors') {
    if(command.action==='preserve')return;
    if(!command.value.color||!(command.action==='add'||command.action==='change')||command.value.modifiers.some(modifier=>modifier!=='bright'))throw Error('unsupported');
    if(doc.controls.colors[target]===command.value.color.hex)return;
    doc.controls.colors[target]=command.value.color.hex;
    replaceBinding(doc,binding,renderGarmentColors(doc));
    binding.commands=clone(['shirt','trousers'].map(id=>colorCommand(id,doc.controls.colors[id],index)));return;
  }
  if(binding.kind==='glasses') {
    if(command.value.modifiers.some(modifier=>modifier!=='bright'))throw Error('unsupported');
    if(command.action==='preserve') {
      if(command.value.color&&command.value.color.hex!==doc.controls.colors.glasses)throw Error('ambiguous');
      return;
    }
    if(command.action==='change'&&binding.presence==='unknown')throw Error('ambiguous');
    if(command.action==='change'&&binding.presence==='absent') {
      if(!options.missing[target])throw Error('missing');
      if(options.missing[target]==='skip')return;
    }
    if(command.action==='remove'&&command.value.color&&doc.controls.colors.glasses!==command.value.color.hex)throw Error('ambiguous');
    const mode=command.action==='remove'?'no':command.action==='add'||command.action==='change'?'yes':null;
    if(!mode)throw Error('unsupported');
    replaceGlasses(doc,binding,mode,mode==='no'?undefined:command.value.color?.hex);return;
  }
  if(command.action==='preserve')return;
  if(current?.action==='remove'&&command.action==='change') {
    if(!options.missing[target])throw Error('missing');
    if(options.missing[target]==='skip')return;
  }
  if(current&&['add','change'].includes(current.action??'')&&['add','change'].includes(command.action??'')&&
    current.value.color&&current.value.color.hex===command.value.color?.hex&&
    JSON.stringify([...current.value.modifiers].sort())===JSON.stringify([...command.value.modifiers].sort())&&
    current.value.relatedTarget===command.value.relatedTarget)return;
  const normalized=clone(command);delete normalized.value.previousColor;
  // Render the state without repeating the old-color precondition in the applied instruction.
  if(command.value.previousColor) {
    renderCommand(normalized,index);
  }
  replaceBinding(doc,binding,{bg:normalized.textBg,en:normalized.textEn});binding.commands=[normalized];
  if(command.action==='remove')delete doc.controls.colors[target];
  else if(command.value.color)doc.controls.colors[target]=command.value.color.hex;
}

export function proposeEdit(document:PromptDocument,source:string,options:EditOptions={confirmPartial:false,missing:{}},index=defaultIndex):PromptProposal {
  const analysis=analyzeCommands(source,index),proposal:PromptProposal={source,analysis,base:documentKey(document),options:clone(options),issues:[]};
  if(analysis.conflicts.length){proposal.issues.push({code:'conflict'});return proposal;}
  if(!analysis.commands.some(command=>command.status==='recognized')){analysis.requiresConfirmation=false;proposal.issues.push({code:analysis.status==='ambiguous'?'ambiguous':'unsupported'});return proposal;}
  const next=clone(document);
  for(const command of analysis.commands.filter(command=>command.status==='recognized')) {
    // A rejected command must not leave mutations in the candidate document.
    const candidate=clone(next);
    try { applyCommand(candidate,command,options,index);Object.assign(next,candidate); }
    catch(error) {
      const code=(error as Error).message as 'ambiguous'|'unsupported';
      if(code==='unsupported') {
        command.status='unsupported';
        command.warnings.push(command.action==='remove'&&document.bindings.some(binding=>binding.kind==='colors'&&binding.targets.includes(command.target!))
          ?'Премахването на основни дрехи не се поддържа. Можете да промените цвета им.'
          :'Тази операция не се поддържа за текущия prompt.');
      } else proposal.issues.push({code,target:command.target!});
    }
  }
  const applicable=analysis.commands.some(command=>command.status==='recognized');
  analysis.status=analysis.commands.every(command=>command.status==='recognized')?'recognized':analysis.commands.some(command=>command.status!=='unsupported')?'ambiguous':'unsupported';
  analysis.requiresConfirmation=applicable&&analysis.commands.some(command=>command.status!=='recognized');
  if(!applicable){analysis.status='unsupported';proposal.issues.push({code:'unsupported'});}
  if(analysis.requiresConfirmation&&!options.confirmPartial)proposal.issues.push({code:'partial'});
  if(!proposal.issues.length)proposal.next=next;
  return proposal;
}
export function applyEdit(document:PromptDocument,proposal:PromptProposal,currentSource=proposal.source,index=defaultIndex):PromptDocument {
  if(proposal.base!==documentKey(document)||currentSource!==proposal.source)throw Error('stale');
  const checked=proposeEdit(document,proposal.source,proposal.options,index);
  if(!checked.next||checked.issues.length)throw Error(checked.issues[0]?.code??'unsupported');
  return checked.next;
}
