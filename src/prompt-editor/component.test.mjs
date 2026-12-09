import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import ts from 'typescript';
import { loadTypeScript } from '../../scripts/load-typescript.mjs';
const {createDocument,documentKey}=loadTypeScript('src/prompt-editor/editor.ts');
const {CommandAnalysisService}=loadTypeScript('src/command-analysis/command-analysis.service.ts');
const {DictionarySuggestions}=loadTypeScript('src/prompt-editor/dictionary-suggestions.ts');
const signal=value=>{const read=()=>value;read.set=next=>value=next;read.update=fn=>value=fn(value);return read;};
function fixture(options={}){
  const callbacks=[],timers=new Map();let sequence=0,now=0;
  const clock={set(fn,delay){const id=++sequence;timers.set(id,{fn,at:now+delay});return id;},clear(id){timers.delete(id);}};
  const saved=options.saved??new Map(),requests=[];
  const storage=options.storage??{getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value)};
  const transport=(url,init)=>{requests.push({url,...init});return options.transport?options.transport(url,init):Promise.resolve({});};
  const angular={Component:()=>value=>value,signal,input:Object.assign(value=>signal(value),{required:()=>signal(null)}),output:()=>({emit(){}}),effect:fn=>callbacks.push(fn)};
  const file=path.resolve('src/prompt-editor/prompt-editor.component.ts');
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:9,module:1,experimentalDecorators:true}}).outputText;
  const module={exports:{}};
  const require=id=>id==='@angular/core'?angular:id.endsWith('command-analysis.service')?{CommandAnalysisService:class extends CommandAnalysisService{constructor(){super(undefined,clock);}}}:id.endsWith('dictionary-suggestions')?{DictionarySuggestions:class extends DictionarySuggestions{constructor(){super(storage,clock,transport);}}}:loadTypeScript(path.resolve(path.dirname(file),id)+'.ts');
  vm.runInThisContext(`(function(require,module,exports){${js}\n})`,{filename:file})(require,module,module.exports);
  const component=new module.exports.PromptEditorComponent();
  const texts={bg:'Промени ризата в жълта.',en:'Make shirt yellow.'};
  let doc=createDocument(texts,{prompt:texts,colorBlock:{bg:'',en:''},baseColor:'#FFFF00',glasses:{auto:{bg:'',en:''},yes:{bg:'',en:''},no:{bg:'',en:''}}},{colors:{shirt:'#FFFF00'},glassesMode:'auto'});
  component.document=()=>doc;component.change.emit=transaction=>{assert.equal(transaction.base,documentKey(doc));doc=transaction.next;transaction.accept();};
  const effects=()=>callbacks.forEach(fn=>fn());effects();
  return{c:component,requests,saved,doc:()=>doc,replace:value=>{doc=value;effects();},effects,tick(ms){now+=ms;for(const [id,timer]of timers)if(timer.at<=now){timers.delete(id);timer.fn();}},timers};
}
test('500ms debounce restarts; original stays untouched until Apply; one Undo restores texts and controls',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.edit('Make shirt blue');f.tick(499);assert.equal(f.c.proposal(),null);assert.deepEqual(f.doc(),before);
  f.c.edit('Make shirt green');f.tick(499);assert.equal(f.c.proposal(),null);f.tick(1);assert.ok(f.c.proposal().next);assert.deepEqual(f.doc(),before);
  f.c.apply();f.effects();assert.equal(f.doc().controls.colors.shirt,'#008000');assert.ok(f.c.canUndo());
  f.c.undo();f.effects();assert.deepEqual(f.doc(),before);assert.equal(f.c.canUndo(),false);f.c.undo();assert.deepEqual(f.doc(),before);f.c.ngOnDestroy();
});
test('Undo retains only the last successful apply, never a full history',()=>{
  const f=fixture();f.c.edit('Make shirt green');f.tick(500);f.c.apply();const green=structuredClone(f.doc());
  f.c.edit('Make shirt blue');f.tick(500);f.c.apply();f.c.undo();assert.deepEqual(f.doc(),green);assert.equal(f.c.canUndo(),false);f.c.ngOnDestroy();
});
test('repeating Apply is idempotent and keeps the previous successful Undo',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.edit('Make shirt green');f.tick(500);f.c.apply();
  const green=structuredClone(f.doc());f.c.edit('Make shirt green');f.tick(500);f.c.apply();assert.equal(f.c.message(),'unchanged');assert.deepEqual(f.doc(),green);f.c.undo();assert.deepEqual(f.doc(),before);f.c.ngOnDestroy();
});
test('manual external edits invalidate both a pending analysis and an already prepared proposal',()=>{
  const f=fixture();f.c.edit('Make shirt green');const next=structuredClone(f.doc());next.texts.en+=' Custom text.';f.replace(next);f.tick(500);assert.equal(f.c.proposal(),null);
  f.c.edit('Make shirt blue');f.tick(500);assert.ok(f.c.proposal());f.replace({...f.doc(),texts:{...f.doc().texts,en:f.doc().texts.en+' More.'}});assert.equal(f.c.proposal(),null);f.c.apply();assert.equal(f.doc().controls.colors.shirt,'#FFFF00');f.c.ngOnDestroy();
});
test('NOS-35 internal proposal preserves both languages; controls and errors remain Bulgarian',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.edit('Make shirt green');f.tick(500);
  const proposal=f.c.proposal(),bg=f.c.preview('bg'),en=f.c.preview('en');
  for(const lang of ['en','bg','en']){f.c.previewLanguage.set(lang);assert.equal(f.c.proposal(),proposal);assert.equal(f.c.preview('bg'),bg);assert.equal(f.c.preview('en'),en);assert.equal(f.c.t().apply,'Приложи промените');assert.equal(f.c.promptLanguage(),'bg');}
  assert.deepEqual(f.doc(),before);f.c.edit('Add glasses. Remove glasses.');f.tick(500);assert.match(f.c.issueLabel('conflict'),/противоречиви/);f.c.ngOnDestroy();
});

test('NOS-35 successful fragments hide clarification while warnings and corrections stay accessible',()=>{
const f=fixture();
f.c.edit('Make pants green. Make shrit blue.');
f.tick(500);

f.c.selectFragment(1);
assert.ok(f.c.selectedFragment());

assert.ok(f.c.correctionChoices().some(choice=>choice.text==='shirt'));  f.c.selectFragment(0);assert.equal(f.c.selectedFragment(),undefined);assert.deepEqual(f.c.correctionChoices(),[]);
  f.c.selectAt(5);assert.equal(f.c.selectedFragment(),undefined);
  f.c.edit('Add glasses. Remove glasses.');f.tick(500);f.c.selectFragment(0);
  assert.ok(f.c.selectedFragment().conflicts.length);assert.ok(f.c.reasons().length);f.c.ngOnDestroy();
});
test('color input stages a proposal without loops or early mutation',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.stageColor('shirt','#212a18');f.tick(500);assert.deepEqual(f.doc(),before);f.c.apply();assert.equal(f.doc().controls.colors.shirt,'#212A18');assert.equal(f.timers.size,0);f.c.ngOnDestroy();
});
test('rejected transaction leaves original and Undo untouched',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.change.emit=()=>{};f.c.edit('Make shirt green');f.tick(500);f.c.apply();assert.deepEqual(f.doc(),before);assert.equal(f.c.message(),'stale');assert.equal(f.c.canUndo(),false);f.c.ngOnDestroy();
});
test('destroy cancels analysis and collection timers',()=>{const f=fixture();f.c.edit('Make shirt green');assert.equal(f.timers.size,2);f.c.ngOnDestroy();assert.equal(f.timers.size,0);});

test('NOS-35 QA 10142: consent appears only for applicable/problematic mixtures',()=>{
  const f=fixture();
  for(const [text,consent,applicable] of [['махни риз',false,false],['Добави Марвин',false,false],['Направи ризата зелена',false,true],['Направи ризата зелена. Добави Марвин.',true,false],['Добави очила. Премахни очилата.',false,false]]){
    f.c.edit(text);f.tick(500);assert.equal(f.c.canConfirmPartial(),consent,text);
    assert.equal(!!f.c.proposal().next,applicable,text);assert.equal(f.c.options().confirmPartial,false);
  }
  f.c.ngOnDestroy();
});

test('NOS-34 dynamic dragon reaches analysis, preview and Apply without changing preview/UI language',()=>{
  const {fallbackDictionary}=loadTypeScript('src/command-analysis/dictionary.ts');
  const dictionary=structuredClone(fallbackDictionary);dictionary.revision='d1-dev-1';
  dictionary.entries.push({id:'dragon',category:'accessory',bg:'дракон',en:'dragon',articleEn:'a',aliases:{bg:['дракон'],en:['dragon']}});
  const f=fixture(),before=structuredClone(f.doc());f.c.dictionary=signal(dictionary);f.effects();
  f.c.promptLanguage.set('en');f.c.edit('Добави дракон');f.tick(500);
  assert.equal(f.c.proposal().analysis.status,'recognized');assert.match(f.c.preview('en'),/dragon/);
  assert.deepEqual(f.doc(),before);assert.equal(f.c.t().apply,'Приложи промените');
  f.c.apply();assert.match(f.doc().texts.en,/dragon/);assert.match(f.doc().texts.bg,/дракон/);assert.equal(f.c.promptLanguage(),'en');
  f.c.undo();assert.deepEqual(f.doc(),before);f.c.ngOnDestroy();
});

test('NOS-34 dictionary refresh invalidates pending/ready proposals without editing prompt or language',()=>{
  const {fallbackDictionary}=loadTypeScript('src/command-analysis/dictionary.ts');
  const f=fixture(),before=structuredClone(f.doc());
  f.c.edit('Make shirt green');f.tick(500);assert.ok(f.c.proposal());
  f.c.dictionary=signal({...structuredClone(fallbackDictionary),revision:'d1-prod-2'});f.effects();
  assert.equal(f.c.proposal(),null);f.c.apply();assert.deepEqual(f.doc(),before);
  f.c.edit('Make shirt blue');assert.equal(f.timers.size,2);
  f.c.dictionary.set({...structuredClone(fallbackDictionary),revision:'d1-prod-3'});f.effects();
  assert.equal(f.timers.size,0);assert.equal(f.c.promptLanguage(),'bg');assert.equal(f.c.t().apply,'Приложи промените');f.c.ngOnDestroy();
});

test('NOS-35 cancelling discards pending/ready drafts and consent without losing the last Undo',()=>{
  const f=fixture();f.c.edit('Make shirt green');f.tick(500);f.c.apply();const applied=structuredClone(f.doc());
  f.c.edit('Make shirt blue. Fly to Mars.');f.tick(500);f.c.confirm(true);f.c.discard();
  assert.deepEqual(f.doc(),applied);assert.equal(f.c.source(),'');assert.equal(f.c.proposal(),null);assert.equal(f.c.options().confirmPartial,false);assert.equal(f.c.canUndo(),true);
  f.c.edit('Make shirt red');assert.equal(f.timers.size,2);f.c.promptLanguage.set('en');f.c.beginPreview();
  assert.equal(f.c.previewLanguage(),'en');assert.equal(f.timers.size,0);assert.equal(f.c.proposal(),null);
  f.c.undo();assert.equal(f.doc().controls.colors.shirt,'#FFFF00');f.c.ngOnDestroy();
});

test('NOS-35 only accepted Apply/Undo emit completion signals; rejected Apply keeps its proposal',()=>{
  const f=fixture();let applied=0,undone=0;f.c.applied.emit=()=>applied++;f.c.undone.emit=()=>undone++;
  f.c.edit('Make shirt green');f.tick(500);const accept=f.c.change.emit;f.c.change.emit=()=>{};f.c.apply();
  assert.equal(applied,0);assert.ok(f.c.proposal());f.c.change.emit=accept;f.c.apply();assert.equal(applied,1);f.c.undo();assert.equal(undone,1);f.c.ngOnDestroy();
});

test('NOS-31 highlights publish only after debounce and invalidate immediately on edit',()=>{
  const f=fixture();f.c.edit('Make shirt blue. Add dragon. Make shirt red and blue');f.tick(499);assert.equal(f.c.highlightSpans().length,1);assert.equal(f.c.highlightSpans()[0].status,null);
  f.tick(1);assert.deepEqual(f.c.highlightSpans().filter(s=>s.commandIndex!==null).map(s=>s.status),['recognized','unsupported','ambiguous']);
  f.c.selectFragment(1);assert.equal(f.c.selectedFragment().originalText,'Add dragon');assert.ok(f.c.reasons().length);assert.deepEqual(f.c.correctionChoices(),[]);
  f.c.edit('Make shirt green');assert.equal(f.c.selectedFragment(),undefined);assert.deepEqual(f.c.correctionChoices(),[]);assert.equal(f.c.highlightSpans()[0].status,null);f.c.ngOnDestroy();
});
test('NOS-31 explicit fragment correction preserves prompt/Undo, changes one range and reanalyzes',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.edit('Make shrit blue. Make shrit blue');f.tick(500);
  f.c.selectAt(22);const choice=f.c.correctionChoices().find(c=>c.text==='shirt');assert.ok(choice);
  const input={value:f.c.source(),scrollTop:24,scrollLeft:0,focus(){},setSelectionRange(start,end){this.start=start;this.end=end;}};
  f.c.correctFragment(choice,input);assert.equal(f.c.source(),'Make shrit blue. Make shirt blue');assert.equal(input.value,f.c.source());assert.equal(input.start,choice.startIndex+5);assert.equal(input.end,input.start);assert.equal(input.scrollTop,24);
  assert.deepEqual(f.doc(),before);assert.equal(f.c.canUndo(),false);assert.equal(f.c.proposal(),null);f.tick(500);assert.equal(f.c.proposal().analysis.commands[1].status,'recognized');f.c.ngOnDestroy();
});
test('NOS-31 stale correction cannot edit a changed document, source or busy editor',()=>{
  const g=fixture();g.c.edit('Make shrit blue');g.tick(500);g.c.selectFragment(0);const old=g.c.correctionChoices().find(c=>c.text==='shirt'),changed=structuredClone(g.doc());changed.texts.en+=' External change before the effect flush.';
  g.c.document=()=>changed;g.c.correctFragment(old,{});assert.equal(g.c.source(),'Make shrit blue');assert.equal(g.c.message(),'stale');g.c.ngOnDestroy();
  const f=fixture();f.c.edit('Make shrit blue');f.tick(500);f.c.selectFragment(0);const choice=f.c.correctionChoices().find(c=>c.text==='shirt');
  f.c.edit('Make shirt green');f.tick(500);f.c.correctFragment(choice,{});assert.equal(f.c.source(),'Make shirt green');assert.equal(f.c.message(),'stale');
  f.replace({...f.doc(),texts:{...f.doc().texts,en:f.doc().texts.en+' manual'}});f.c.correctFragment(choice,{});assert.equal(f.c.source(),'Make shirt green');
  f.c.edit('Make shrit blue');f.tick(500);f.c.busy=()=>true;f.c.correctFragment(choice,{});assert.equal(f.c.source(),'Make shrit blue');f.c.ngOnDestroy();
});
test('QA 10117 QA-06: the selected color stays visible and agrees with the proposal before Apply',()=>{
  const f=fixture(),before=structuredClone(f.doc()),input={value:'#123456'};f.c.colorInput('shirt',input);
  assert.equal(input.value,'#123456');f.tick(500);assert.ok(f.c.proposal().next.texts.en);assert.deepEqual(f.doc(),before);
  assert.equal(f.c.colorValue('shirt'),'#123456');f.c.apply();assert.equal(f.c.colorValue('shirt'),'#123456');f.c.undo();assert.equal(f.c.colorValue('shirt'),'#FFFF00');f.c.ngOnDestroy();
});
test('QA 10117 QA-06: consecutive color selections retain both draft colors until Apply and Undo',()=>{
  const f=fixture(),base=f.doc();f.replace(createDocument({bg:base.texts.bg+'\nПромени панталона в жълт.',en:base.texts.en+'\nMake trousers yellow.'},base.catalog,{colors:{shirt:'#FFFF00',trousers:'#FFFF00'},glassesMode:'auto'}));
  const original=structuredClone(f.doc());f.c.stageColor('shirt','#123456');f.tick(500);f.c.stageColor('trousers','#654321');f.tick(500);
  assert.deepEqual(f.doc(),original);assert.equal(f.c.colorValue('shirt'),'#123456');assert.equal(f.c.colorValue('trousers'),'#654321');assert.ok(f.c.proposal().next);
  f.c.apply();assert.equal(f.doc().controls.colors.shirt,'#123456');assert.equal(f.doc().controls.colors.trousers,'#654321');
  f.c.undo();assert.deepEqual(f.doc(),original);assert.equal(f.c.colorValue('shirt'),'#FFFF00');assert.equal(f.c.colorValue('trousers'),'#FFFF00');f.c.ngOnDestroy();
});
test('QA 10117 QA-06: manual, invalid and external edits discard draft color displays',()=>{
  const f=fixture();f.c.stageColor('shirt','#123456');f.tick(500);assert.equal(f.c.colorValue('shirt'),'#123456');
  f.c.edit('Make shirt red and blue');assert.equal(f.c.colorValue('shirt'),'#FFFF00');f.tick(500);assert.equal(f.c.proposal().next,undefined);assert.equal(f.c.colorValue('shirt'),'#FFFF00');
  f.c.stageColor('shirt','#654321');const external=structuredClone(f.doc());external.texts.en+=' Manual note.';f.replace(external);f.tick(500);assert.equal(f.c.proposal(),null);assert.equal(f.c.colorValue('shirt'),'#FFFF00');f.c.ngOnDestroy();
});

test('NOS-36 collection waits exactly 3000ms, deduplicates per opening and sends only words',()=>{
  const f=fixture(),before=structuredClone(f.doc());f.c.beginPreview();f.c.edit('Добави пелерина');
  f.tick(499);assert.equal(f.c.proposal(),null);f.tick(1);assert.ok(f.c.proposal());
  f.tick(2499);assert.equal(f.requests.length,0);f.tick(1);assert.equal(f.requests.length,1);
  assert.deepEqual(JSON.parse(f.requests[0].body),{terms:['пелерина']});
  assert.equal(f.requests[0].url,'https://nosia.dbzahariev.workers.dev/api/nosia/dictionary/suggestions');
  assert.equal(f.requests[0].credentials,'omit');assert.equal(f.requests[0].headers.Authorization,undefined);
  f.c.edit('Добави ПЕЛЕРИНА. Добави пелерина');f.tick(3000);assert.equal(f.requests.length,1);
  f.c.beginPreview();f.c.edit('Добави пелерина');f.tick(3000);assert.equal(f.requests.length,2);
  assert.deepEqual(f.doc(),before);f.c.ngOnDestroy();
});

test('NOS-36 new input, closing, applying, disabling and dictionary changes cancel collection',()=>{
  const {fallbackDictionary}=loadTypeScript('src/command-analysis/dictionary.ts');
  for(const cancel of [f=>f.c.discard(),f=>f.c.close(),f=>f.c.apply(),f=>f.c.ngOnDestroy(),f=>f.c.setSuggestionsEnabled(false),
    f=>{f.c.dictionary=signal({...structuredClone(fallbackDictionary),revision:'changed'});f.effects();}]){
    const f=fixture();f.c.edit('Добави пелерина');f.tick(500);cancel(f);f.tick(3000);assert.equal(f.requests.length,0);f.c.ngOnDestroy();
  }
  const f=fixture();f.c.edit('Добави пелерина');f.tick(2999);f.c.edit('Make shirt green');f.tick(3000);assert.equal(f.requests.length,0);f.c.ngOnDestroy();
});

test('NOS-36 opt-out persists alone, unreadable storage fails closed, explicit choice survives write failure',()=>{
  const key='nosia-dictionary-suggestions-enabled',saved=new Map(),f=fixture({saved});
  assert.equal(f.c.suggestionsEnabled(),true);f.c.setSuggestionsEnabled(false);assert.equal(saved.get(key),'false');
  const g=fixture({saved});assert.equal(g.c.suggestionsEnabled(),false);g.c.edit('Добави пелерина');g.tick(3000);assert.equal(g.requests.length,0);
  const h=fixture({storage:{getItem(){throw Error('disabled');},setItem(){throw Error('disabled');}}});
  assert.equal(h.c.suggestionsEnabled(),false);h.c.edit('Добави пелерина');h.tick(3000);assert.equal(h.requests.length,0);
  h.c.setSuggestionsEnabled(true);h.c.edit('Добави пелерина');h.tick(3000);assert.equal(h.requests.length,1);
  assert.deepEqual([...saved.keys()],[key]);for(const x of [f,g,h])x.c.ngOnDestroy();
});

test('NOS-36 rejected collection is not retried and DEV uses only local proxy credentials',async()=>{
  const f=fixture({transport:()=>Promise.reject(Error('offline'))});f.c.development=()=>true;
  f.c.edit('Добави пелерина');f.tick(3000);await Promise.resolve();
  f.c.edit('Добави пелерина');f.tick(3000);assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].url,'/api/nosia/admin/dictionary/suggestions');assert.equal(f.requests[0].headers['X-Nosia-Local'],'1');
  assert.equal(f.requests[0].headers.Authorization,undefined);assert.ok(f.c.proposal());f.c.edit('Make shirt green');f.tick(500);f.c.apply();assert.equal(f.doc().controls.colors.shirt,'#008000');f.c.undo();assert.equal(f.doc().controls.colors.shirt,'#FFFF00');f.c.ngOnDestroy();
});

test('NOS-36 synthetic color edits, stale sources/revisions and sensitive fragments never collect',()=>{
  for(const text of ['Добави https://example.com/пелерина','Добави sample@example.com','Добави +359 888 123 456']){
    const f=fixture();f.c.edit(text);f.tick(3000);assert.equal(f.requests.length,0,text);f.c.ngOnDestroy();
  }
  const f=fixture();f.c.stageColor('shirt','#123456');f.tick(3000);assert.equal(f.requests.length,0);
  f.c.edit('Добави пелерина');f.tick(500);f.c.source.set('new source');f.tick(2500);assert.equal(f.requests.length,0);
  f.c.edit('Добави пелерина');f.tick(500);f.c.dictionary=()=>({...f.c.dictionaryIndex.dictionary,revision:'unflushed-revision'});f.tick(2500);assert.equal(f.requests.length,0);f.c.ngOnDestroy();
});

test('NOS-36 collects spelling candidates and words with zero or multiple actions without applying commands',()=>{
  for(const [text,term] of [['Make shrit blue','shrit'],['shrit','shrit'],['телевизор','телевизор'],['Добави премахни телевизор','телевизор']]){
    const f=fixture(),before=structuredClone(f.doc());f.c.beginPreview();f.c.edit(text);
    f.tick(2999);assert.equal(f.requests.length,0);const proposal=f.c.proposal();assert.ok(proposal);assert.equal(proposal.next,undefined);
    f.tick(1);assert.equal(f.requests.length,1);assert.deepEqual(JSON.parse(f.requests[0].body),{terms:[term]});
    assert.equal(f.c.proposal(),proposal);f.c.apply();assert.deepEqual(f.doc(),before);assert.equal(f.c.canUndo(),false);
    f.c.edit(text);f.tick(3000);assert.equal(f.requests.length,1);f.c.ngOnDestroy();
  }
});

test('NOS-36 notification remains Bulgarian for either prompt preview language',()=>{
  const f=fixture();for(const lang of ['en','bg']){f.c.promptLanguage.set(lang);f.c.beginPreview();assert.equal(f.c.t().suggestionsEnabled,'Събиране на непознати думи');assert.match(f.c.t().suggestionsNotice,/Помогнете ни/);}f.c.ngOnDestroy();
});

test('NOS-36 batches ten words in source order without draining or retrying automatically',()=>{
  const timers=[],requests=[];
  const collector=new DictionarySuggestions({getItem:()=>null,setItem(){}},{set:fn=>{timers.push(fn);return fn;},clear(){}},(url,init)=>{requests.push(init);return Promise.resolve({});});
  const words=['Пелерина','ПЕЛЕРИНА','E\u0301TOFFE','ÉTOFFE',...Array.from({length:12},(_,i)=>'zzzz'+String.fromCharCode(97+i).repeat(5))];
  const analysis={commands:[{unknownTokens:words.map((text,startIndex)=>({text,startIndex,endIndex:startIndex+text.length,normalized:text}))}]};
  collector.schedule('source','1',()=>({source:'source',revision:'1',analysis}),false);timers.shift()();
  assert.equal(requests.length,1);const terms=JSON.parse(requests[0].body).terms;
  assert.equal(terms.length,10);assert.deepEqual(terms.slice(0,2),['пелерина','étoffe']);assert.equal(timers.length,0);collector.cancel();
});
