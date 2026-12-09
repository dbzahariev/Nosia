import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import ts from 'typescript';
import { loadTypeScript } from '../../scripts/load-typescript.mjs';
const load=name=>loadTypeScript(fileURLToPath(new URL(name+'.ts',import.meta.url)));
const {analyzeCommands}=load('parser');

test('NOS-36 unknown tokens use coverage without changing analysis semantics',()=>{
  const command=analyzeCommands('Добави пелерина').commands[0];
  assert.deepEqual(command.unknownTokens.map(token=>token.normalized),['пелерина']);
  assert.equal(command.status,'unsupported');assert.equal(command.action,'add');
  assert.equal(command.textEn,'');assert.ok(command.warnings.length);
  assert.deepEqual(analyzeCommands('Добави пелерина #AABBCC').commands[0].unknownTokens.map(token=>token.normalized),['пелерина']);
  for(const text of ['Make shirt blue','Make shirt #123456','Направи панталона да бъде червен']){
    assert.deepEqual(analyzeCommands(text).commands.flatMap(command=>command.unknownTokens),[],text);
  }
  const typo=analyzeCommands('Make shrit blue').commands[0];
  assert.deepEqual(typo.unknownTokens.map(token=>token.normalized),['shrit']);
  assert.ok(typo.suggestions.some(suggestion=>suggestion.candidates.some(candidate=>candidate.text==='shirt')));
  assert.equal(typo.status,'unsupported');assert.equal(typo.textEn,'');
  for(const text of ['телевизор','Добави премахни телевизор']){
    const result=analyzeCommands(text);
    assert.deepEqual(result.commands.flatMap(command=>command.unknownTokens).map(token=>token.normalized),['телевизор']);
    assert.equal(result.commands[0].action,null);assert.equal(result.commands[0].status,'unsupported');assert.equal(result.requiresConfirmation,true);
  }
});

test('NOS-36 collection skips sensitive fragments before tokenization and retains safe offsets',()=>{
  for(const sensitive of ['https://example.com/cape','sample@example.com','+359 888 123 456','ул. Примерна 12','123 Example street','user_id: abcdef','ID: abcdef','abc_abcdef','abc123','12345678-aaaa-bbbb-cccc-123456789abc']){
    assert.deepEqual(analyzeCommands('Добави '+sensitive).commands.flatMap(command=>command.unknownTokens),[],sensitive);
  }
  const text='Добави sample@example.com; Добави пелерина';
  const words=analyzeCommands(text).commands.flatMap(command=>command.unknownTokens);
  assert.deepEqual(words.map(token=>token.text),['пелерина']);assert.equal(text.slice(words[0].startIndex,words[0].endIndex),'пелерина');
});

test('NOS-36 term contract enforces Unicode letters, NFC, script and length independently',()=>{
  const {normalizeSuggestionTerm}=loadTypeScript('src/command-analysis/suggestion-privacy.mjs');
  assert.equal(normalizeSuggestionTerm(' ПЕЛЕРИНА '),'пелерина');assert.equal(normalizeSuggestionTerm('E\u0301TOFFE'),'étoffe');
  assert.equal(normalizeSuggestionTerm('ж'.repeat(50)),'ж'.repeat(50));
  for(const value of ['а','ж'.repeat(51),'cape123','caре','foo-bar',"o'cape",'две думи','漢字','sample@example.com'])assert.equal(normalizeSuggestionTerm(value),null,value);
});
const {CommandAnalysisService}=load('command-analysis.service');
const {DictionaryIndex,DictionaryRepository,fallbackDictionary,validateDictionary,dictionaryUrl}=load('dictionary');
const {spellingDistance}=load('spell-checker');
const {tokenize}=load('normalizer');
const {colorFromControl,colorChangesForControls}=load('color-adapter');
const service=()=>new CommandAnalysisService();
const one=text=>{const r=analyzeCommands(text);assert.equal(r.commands.length,1);return r.commands[0];};

for(const phrase of ['да е','да бъде','да стане'])for(const verb of ['Направи','Смени'])test(`NOS-35 QA 10144: contextual color grammar ${verb} ${phrase}`,()=>{
  const command=one(`${verb} панталона ${phrase} червен`);
  assert.equal(command.status,'recognized');assert.equal(command.value.color.hex,'#FF0000');assert.deepEqual(command.warnings,[]);
  const old=one(`Смени жълтия панталон ${phrase} червен`);
  assert.equal(old.status,'recognized');assert.equal(old.value.previousColor.hex,'#FFFF00');assert.equal(old.value.color.hex,'#FF0000');
});
test('NOS-35 QA 10144: copulas do not become globally ignored words or bypass validation',()=>{
  for(const text of ['Добави панталона да е червен','Направи да бъде панталона червен','Направи панталона да е','Направи панталона да бъде летящ червен','Направи панталона да е червен и син'])assert.notEqual(analyzeCommands(text).status,'recognized',text);
  const conflict=analyzeCommands('Направи панталона да е червен. Смени панталона да бъде син.');
  assert.ok(conflict.conflicts.length);assert.ok(conflict.commands.every(command=>command.status==='ambiguous'));
});

test('QA 10117 QA-01: coordinated Bulgarian color changes share one explicit verb',()=>{
  const text='Направи ризата червена и панталона син',result=analyzeCommands(text);
  assert.equal(result.status,'recognized');assert.deepEqual(result.commands.map(command=>[command.action,command.target,command.value.color?.hex]),[['change','shirt','#FF0000'],['change','trousers','#0000FF']]);
  assert.equal(result.requiresConfirmation,false);for(const command of result.commands)assert.equal(text.slice(command.startIndex,command.endIndex),command.originalText);
});
for(const text of ['Make the shirt red and the trousers blue','Направи ризата red и trousers сини','MAKE shirt RED AND trousers BLUE','  Направи ризата #ff0000 и панталона #0000ff  ',
  'Make red shirt and blue trousers','Make shirt red and trousers bright green','Make shirt shorter and red and trousers blue','Make shirt red and trousers blue and boots yellow',
  'Change yellow shirt to green and blue trousers to red'])test('QA 10117 QA-01: complete shared-verb clauses: '+text,()=>{
  const result=analyzeCommands(text);assert.equal(result.status,'recognized');assert.ok(result.commands.length>=2);assert.ok(result.commands.every(command=>command.action==='change'));
  assert.equal(result.requiresConfirmation,false);for(const command of result.commands)assert.equal(text.slice(command.startIndex,command.endIndex),command.originalText);
});
for(const text of ['Make shirt red and trousers','Make shirt and trousers red','Make shirt red and blue','Do not make shirt red and trousers blue',
  'Make shirt red and it blue','Make shirt red and not trousers blue','Make shirt red and fly trousers blue','Make shirt red and trousers blue and green'])test('QA 10117 QA-01: unsafe shared-verb scope stays blocked: '+text,()=>{
  const result=analyzeCommands(text);assert.notEqual(result.status,'recognized');assert.ok(!result.commands.some(command=>command.status==='recognized'));
});
test('QA 10117 QA-01: inherited changes still conflict and do not leak across sentences',()=>{
  const conflict=analyzeCommands('Make shirt red and shirt blue');assert.equal(conflict.conflicts.length,1);assert.ok(conflict.commands.every(command=>command.status==='ambiguous'));
  const separate=analyzeCommands('Make shirt red. Trousers blue.');assert.equal(separate.commands[1].action,null);assert.equal(separate.requiresConfirmation,true);
});
test('QA 10117 QA-01: a following pronoun cannot guess an object from a coordinated group',()=>{
  const result=analyzeCommands('Make shirt red and trousers blue. Add ornaments on it.');
  assert.deepEqual(result.commands.slice(0,2).map(command=>command.status),['recognized','recognized']);assert.equal(result.commands[2].status,'ambiguous');assert.equal(result.commands[2].value.relatedTarget,undefined);
});

test('NOS-29 exact four-command BG acceptance and explicit partial confirmation',()=>{
  const text='Добави зелени очила, Промени жълтата риза да стане зелена и добави дракон на рамото, добави ярко зелен калпак.';
  const s=service(),result=s.analyze(text);
  assert.deepEqual(result.commands.map(c=>c.status),['recognized','recognized','unsupported','recognized']);
  assert.equal(result.status,'ambiguous');assert.equal(result.requiresConfirmation,true);
  assert.throws(()=>s.propose(result),/Потвърдете/);
  assert.equal(s.propose(result,true).textEn,'Add green glasses. Change the yellow shirt to green. Add a bright green kalpak (traditional Bulgarian fur hat).');
  assert.equal(result.commands[1].value.previousColor.hex,'#FFFF00');
  assert.equal(result.commands[1].value.color.hex,'#008000');
  assert.equal(result.commands[0].value.modifiers.length,0);
  assert.deepEqual(result.commands[3].value.modifiers,['bright']);
  for(const command of result.commands)assert.equal(text.slice(command.startIndex,command.endIndex),command.originalText);
});
test('NOS-29 shirt, ornaments and sleeves context acceptance',()=>{
  const result=analyzeCommands('Направи ризата зелена, добави ѝ златни орнаменти, а ръкавите направи по-къси.');
  assert.deepEqual(result.commands.map(c=>c.status),['recognized','recognized','recognized']);
  assert.deepEqual(result.commands.map(c=>c.target),['shirt','ornaments','sleeves']);
  assert.equal(result.commands[1].value.relatedTarget,'shirt');
  assert.equal(result.commands[1].value.color.hex,'#FFD700');
  assert.deepEqual(result.commands[2].value.modifiers,['shorter']);
  assert.equal(result.commands[2].value.color,undefined);
  assert.equal(result.commands[2].textEn,'Make the sleeves shorter.');
});
for(const [text,action,target] of [
  ['Put spectacles','add','glasses'],['Сложи очилата','add','glasses'],
  ['Take off boots','remove','boots'],['Свали ботушите','remove','boots'],
  ['Keep the hair','preserve','hair'],['Запази прическата','preserve','hair'],
  ['Change the pose to flag bearer','change','pose'],['Направи позата знаменосец','change','pose'],
  ['Add зелени glasses','add','glasses'],['Премахни the boots','remove','boots'],
  ['ADD GREEN GLASSES','add','glasses'],['Добавете зелени очила','add','glasses'],
])test('BG/EN forms and synonyms: '+text,()=>{const c=one(text);assert.equal(c.status,'recognized');assert.equal(c.action,action);assert.equal(c.target,target);assert(c.textBg);assert(c.textEn);});

test('English acceptance translates semantically with deterministic articles',()=>{
  const text='Add green glasses. Change the yellow shirt to green. Add a bright green kalpak.';
  const result=service().analyze(text);
  assert.equal(result.status,'recognized');
  assert.equal(service().propose(result).textEn,'Add green glasses. Change the yellow shirt to green. Add a bright green kalpak (traditional Bulgarian fur hat).');
  assert.equal(analyzeCommands(result.commands[2].textEn).status,'recognized');
});
test('Negated change without a new value remains a valid prohibition',()=>{
  const c=one('Не променяй ризата');assert.equal(c.status,'recognized');
  assert.equal(c.textEn,'Do not change the shirt.');assert.equal(c.textBg,'Не променяй риза.');
});
test('Contradictory modifiers and repeated negatives require clarification',()=>{
  for(const text of ['Make sleeves shorter longer','Do not not remove glasses','Add bright glasses'])
    assert.notEqual(analyzeCommands(text).status,'recognized');
  assert.equal(analyzeCommands('Make sleeves shorter longer').conflicts.length,1);
});
test('Unfinished supported vocabulary is reported as partial, never discarded',()=>{
  for(const text of ['Add green glasses and','Add shirt with','Change shirt to'])
    assert.equal(one(text).status,'ambiguous');
});
for(const text of ['Не премахвай очилата','Do not remove the glasses',"Don't remove the glasses",'Never remove glasses'])
  test('Negation is preserved: '+text,()=>{const c=one(text);assert.equal(c.status,'recognized');assert(c.value.negated);assert.match(c.textEn,/^Do not remove/);});
test('Colors stay with their own objects; exact HEX and compound shade',()=>{
  const result=analyzeCommands('Add dark green glasses, change the shirt from yellow to #212a18, add light blue boots.');
  assert.equal(result.status,'recognized');
  assert.deepEqual(result.commands.map(c=>c.value.color.hex),['#006400','#212A18','#ADD8E6']);
  assert.equal(result.commands[1].value.color.rgb,'RGB (33, 42, 24)');
  assert.equal(result.commands[1].value.color.descriptionEn,'very dark olive green, almost black');
  assert.equal(one('Add #f00 glasses').value.color.hex,'#FF0000');
  assert.equal(colorFromControl('#FF0000').descriptionEn,'bright highly saturated red');
  assert.deepEqual(colorChangesForControls(result),[{target:'glasses',hex:'#006400'},{target:'shirt',hex:'#212A18'},{target:'boots',hex:'#ADD8E6'}]);
});
test('Color control adapter is proposal only and excludes negations/conflicts',()=>{
  assert.deepEqual(colorChangesForControls(analyzeCommands('Do not add red glasses')),[]);
  assert.throws(()=>colorChangesForControls(analyzeCommands('Add red glasses. Add green glasses.')),/Потвърдете/);
  assert.deepEqual(colorChangesForControls(analyzeCommands('Add red glasses. Add green glasses.'),true),[]);
  assert.throws(()=>colorFromControl('#invalid'),/HEX/);
});
for(const text of ['Change the yellow shirt','Change shirt from yellow','Add red green glasses','Add #zzzzzz glasses','Change shirt',
  'Change yellow shirt green','Change bright yellow shirt to green'])
  test('No guessing about colors/values: '+text,()=>{const result=analyzeCommands(text);assert.notEqual(result.status,'recognized');assert(result.requiresConfirmation);});
test('Explicit reversed old/new markers preserve color roles',()=>{
  const c=one('Change shirt to green from yellow');assert.equal(c.status,'recognized');
  assert.equal(c.value.previousColor.hex,'#FFFF00');assert.equal(c.value.color.hex,'#008000');
});
test('Pronouns never cross analyze calls and ambiguous antecedents require clarification',()=>{
  const s=service();s.analyze('Add green shirt');
  assert.notEqual(s.analyze('Make it red').status,'recognized');
  const result=s.analyze('Add shirt and boots, make them green');
  assert(result.commands.every(c=>c.status!=='recognized'));
  assert(result.commands[1].warnings.some(w=>w.includes('препратка')));
  assert.equal(s.analyze('Add shirt, make it red').commands[1].target,'shirt');
});
test('Unsupported command interrupts implicit context; colors do not leak',()=>{
  const result=analyzeCommands('Add green shirt, add dragon, make it red, add boots');
  assert.equal(result.commands[2].status,'ambiguous');
  assert.equal(result.commands[3].value.color,undefined);
});
test('Unknown/partial clauses remain visible with original offsets, no silent omission',()=>{
  const text='  Добави очила с лазер. Добави дракон! Unknown action? 😀';
  const result=analyzeCommands(text);
  assert.equal(result.commands.length,4);assert(result.requiresConfirmation);
  assert.equal(result.commands[0].status,'ambiguous');
  for(const c of result.commands){assert.equal(text.slice(c.startIndex,c.endIndex),c.originalText);assert(c.warnings.length);assert.equal(c.textEn,'');}
});
test('Unicode/case normalization retains original UTF-16 offsets',()=>{
  const text='  ADD GREEN GLASSES;  добави ѝ златни орнаменти.';
  const result=analyzeCommands(text);assert.equal(result.status,'recognized');
  for(const c of result.commands)assert.equal(text.slice(c.startIndex,c.endIndex),c.originalText);
  const tokens=tokenize('Й И\u0306');assert.equal(tokens[0].normalized,tokens[1].normalized);
  assert.equal(tokens[1].endIndex,4);
});
test('Spelling suggestions require explicit selection and never silently modify input',()=>{
  assert.equal(spellingDistance('grene','green'),1);
  const s=service(),text='Add grene glasses',result=s.analyze(text),suggestion=result.commands[0].suggestions[0];
  assert.notEqual(result.status,'recognized');assert.equal(result.originalText,text);
  const i=suggestion.candidates.findIndex(c=>c.id==='green');assert(i>=0);
  assert.equal(s.selectSuggestion(result,suggestion,i),'Add green glasses');
  assert.equal(result.originalText,text);
  assert.throws(()=>s.selectSuggestion(result,suggestion,999),/Невалиден/);
});
test('Several spell candidates are exposed, not chosen; negation typos are not applied',()=>{
  const r=analyzeCommands('Add hatr glasses');assert(r.commands[0].suggestions.some(s=>s.candidates.length>1));
  const n=analyzeCommands('Nver remove glasses');assert.notEqual(n.status,'recognized');
  assert.equal(n.commands[0].value.negated,false);assert.equal(n.commands[0].textEn,'');
  assert(n.commands[0].suggestions.some(s=>s.candidates.some(c=>c.id==='negation')));
});
for(const text of ['Add glasses. Remove glasses.','Preserve shirt. Make shirt green.',
  'Make shirt red. Make shirt green.','Add glasses. Do not add glasses.',
  'Make sleeves shorter. Make sleeves longer.'])test('Conflicts require clarification: '+text,()=>{
  const s=service(),r=s.analyze(text);assert.equal(r.conflicts.length,1);assert.equal(r.status,'ambiguous');
  assert(r.commands.every(c=>c.conflicts.length));assert.throws(()=>s.propose(r),/Потвърдете/);
  assert.equal(s.propose(r,true).textEn,'');
});
test('All conflicting pairs are found, separate objects do not conflict',()=>{
  assert.equal(analyzeCommands('Make shirt red. Make shirt green. Make shirt blue.').conflicts.length,3);
  assert.equal(analyzeCommands('Add green glasses. Add red shirt.').conflicts.length,0);
});
test('500 ms debounce cancels stale edits and disposal cancels pending callback',()=>{
  let time=0,id=0;const jobs=new Map(),output=[];
  const clock={set(fn,delay){const key=++id;jobs.set(key,{at:time+delay,fn});return key;},clear(key){jobs.delete(key);}};
  const advance=ms=>{time+=ms;for(const [key,job]of jobs)if(job.at<=time){jobs.delete(key);job.fn();}};
  const s=new CommandAnalysisService(fallbackDictionary,clock);
  s.edit('Add glasses',r=>output.push(r));advance(499);assert.equal(output.length,0);
  s.edit('Add green shirt',r=>output.push(r));advance(499);assert.equal(output.length,0);
  advance(1);assert.equal(output.length,1);assert.equal(output[0].commands[0].target,'shirt');
  s.edit('Add boots',r=>output.push(r));s.dispose();advance(1000);assert.equal(output.length,1);
});
test('Dictionary change cancels pending analysis, empty input and size bounds are explicit',()=>{
  let callback,cancelled=false;
  const s=new CommandAnalysisService(fallbackDictionary,{set(fn){callback=fn;return 0;},clear(){cancelled=true;}});
  let count=0;s.edit('Add glasses',()=>count++);s.setDictionary(fallbackDictionary);callback();
  assert(cancelled);assert.equal(count,0);
  assert.equal(s.analyze('   ').status,'unsupported');assert.equal(s.analyze('').commands.length,0);
  assert.throws(()=>s.analyze('x'.repeat(20001)),/20000/);
});
test('Dictionary validates schema, colors, collisions, parents and isolates mutations',()=>{
  for(const mutate of [d=>d.schemaVersion=2,d=>d.entries.push(d.entries[0]),d=>d.entries[0].action='invent',
    d=>d.entries.find(e=>e.hex).hex='#GGGGGG',d=>d.entries[0].aliases.en=['glasses'],
    d=>d.entries[0].parent='missing',d=>d.entries[0].aliases.bg=[]]){
    const d=structuredClone(fallbackDictionary);mutate(d);assert.throws(()=>validateDictionary(d));
  }
  assert(Object.isFrozen(fallbackDictionary.entries[0].aliases.en));
  const d=structuredClone(fallbackDictionary),index=new DictionaryIndex(d);d.entries.length=0;
  assert.equal(analyzeCommands('Add glasses',index).status,'recognized');
});
test('Explicit dictionary load is separate from offline analysis; separate D1 environments and caching',async()=>{
  assert.equal(dictionaryUrl('development'),'/api/nosia/admin/dictionary/read');assert.equal(dictionaryUrl('production'),'https://nosia.dbzahariev.workers.dev/api/nosia/dictionary');
  const data=new Map(),cache={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const repo=new DictionaryRepository('development',cache);let calls=0;
  const s=new CommandAnalysisService(repo.snapshot());s.analyze('Add glasses');assert.equal(calls,0);
  assert(await repo.refresh(async url=>{calls++;assert.equal(url,'/api/nosia/admin/dictionary/read');return structuredClone(fallbackDictionary);}));
  assert.equal(calls,1);assert.equal(data.size,1);
  assert.equal(new DictionaryRepository('development',cache).snapshot().revision,fallbackDictionary.revision);
  assert.equal(await repo.refresh(async()=>({broken:true})),false);assert.equal(repo.snapshot().revision,fallbackDictionary.revision);
  const bad=new DictionaryRepository('production',{getItem:()=>'{broken',setItem(){throw Error('quota');}});
  assert.equal(bad.snapshot().revision,fallbackDictionary.revision);assert(bad.warnings.length);
  assert(await bad.refresh(async()=>fallbackDictionary));assert(bad.warnings.some(w=>w.includes('кеш')));
});
test('Unsupported remote dictionary entry is extensible without parser changes',()=>{
  const d=structuredClone(fallbackDictionary);d.entries.push({id:'dragon',category:'accessory',bg:'дракон',en:'dragon',aliases:{bg:['дракон'],en:['dragon']}});
  assert.equal(one('Add dragon').status,'unsupported');
  assert.equal(analyzeCommands('Add dragon',new DictionaryIndex(d)).status,'recognized');
});
test('Extracted color logic matches stable v0.15.0 across RGB grid and legacy modes',()=>{
  const source=execFileSync('git',['show','v0.15.0:src/main.ts'],{encoding:'utf8'});
  const tree=ts.createSourceFile('main.ts',source,ts.ScriptTarget.Latest,true);
  const app=tree.statements.find(n=>ts.isClassDeclaration(n)&&n.name.text==='App');
  const method=app.members.find(n=>ts.isMethodDeclaration(n)&&n.name.getText(tree)==='colorInfo');
  const js=ts.transpileModule(`class Original {${method.getText(tree)}};new Original()`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const original=vm.runInNewContext(js),{describeColor}=loadTypeScript(fileURLToPath(new URL('../color-description.ts',import.meta.url)));
  for(const mode of [false,true,'kiwi'])for(let n=0;n<4096;n++){
    const hex='#'+((n*4093)%16777216).toString(16).padStart(6,'0');original.color=()=>hex;
    assert.equal(JSON.stringify(describeColor(hex,mode)),JSON.stringify(original.colorInfo(mode)));
  }
});
test('No Angular/generation/album/AI dependencies in analysis modules',()=>{
  for(const name of ['parser','command-analysis.service','dictionary','color-adapter']){
    const source=readFileSync(fileURLToPath(new URL(name+'.ts',import.meta.url)),'utf8');
    assert.doesNotMatch(source,/fetch\(|Neurons|generateCloud|AlbumService|@angular/);
  }
});

for(const text of ['Add glasses without ornaments','Add glasses without beard','Добави очила без орнаменти',
  'Добави очила без брада','Add glasses not red','Добави не зелени очила','Without ornaments add glasses'])
  test('Review 10108: attribute exclusion is never action negation: '+text,()=>{
    const s=service(),result=s.analyze(text),c=result.commands[0];
    assert.notEqual(c.status,'recognized');assert.equal(c.value.negated,false);
    assert(c.warnings.some(w=>w.includes('обхват')));assert.equal(c.textEn,'');
    assert.throws(()=>s.propose(result),/Потвърдете/);assert.equal(s.propose(result,true).textEn,'');
  });
test('Review 10108: explicit action negation remains distinct from an unsupported exclusion',()=>{
  const c=one('Do not add glasses without ornaments');
  assert.equal(c.value.negated,true);assert.notEqual(c.status,'recognized');assert.equal(c.textEn,'');
});
for(const [text,conflict] of [
  ['Make shirt red. Do not make shirt red.',true],
  ['Make shirt red. Do not make shirt green.',false],
  ['Do not make shirt red. Make shirt red.',true],
  ['Do not make shirt green. Make shirt red.',false],
  ['Remove glasses. Do not add glasses.',false],
  ['Add glasses. Do not remove glasses.',false],
  ['Направи ризата червена. Не прави ризата зелена.',false],
  ['Make sleeves shorter. Do not make sleeves longer.',false],
  ['Make sleeves shorter. Do not make sleeves shorter.',true],
  ['Add red glasses. Do not add green glasses.',false],
  ['Add red glasses. Do not add glasses.',true],
  ['Make shirt red. Do not make shirt red shorter.',false],
  ['Make shirt red shorter. Do not make shirt red.',true],
  ['Make shirt red. Do not make shirt.',true],
  ['Remove red glasses. Remove green glasses.',false],
  ['Make shirt #00FF00. Do not make shirt bright green.',true],
])test('Review 10108: value-aware conflict semantics: '+text,()=>{
  const r=analyzeCommands(text);assert.equal(r.conflicts.length,conflict?1:0);
  assert.equal(r.status,conflict?'ambiguous':'recognized');
});
for(const text of ['Add bright green glasses','Добави ярко зелен калпак','Добави ярки зелени очила','Add vivid green glasses'])
  test('Review 10108: bright green maps consistently to dictionary shade: '+text,()=>{
    const r=analyzeCommands(text),c=r.commands[0];assert.equal(c.status,'recognized');
    assert.equal(c.value.color.hex,'#00FF00');assert.equal(c.value.color.rgb,'RGB (0, 255, 0)');
    assert.equal(colorChangesForControls(r)[0].hex,'#00FF00');
    assert.equal(c.value.color.descriptionEn,colorFromControl('#00FF00').descriptionEn);
  });
test('Review 10108: base green and explicit HEX retain exact numerical meaning',()=>{
  assert.equal(one('Add green glasses').value.color.hex,'#008000');
  for(const hex of ['#008000','#212A18','#f00']) {
    const r=analyzeCommands('Add bright '+hex+' glasses'),c=r.commands[0];
    assert.equal(c.status,'recognized');assert.equal(c.value.color.hex,colorFromControl(hex).hex);
    assert.equal(c.value.color.source,'hex');assert.equal(colorChangesForControls(r)[0].hex,colorFromControl(hex).hex);
  }
  assert.equal(one('Add bright olive glasses').status,'ambiguous');
});
test('Review 10108: shade validation prevents invalid or mutable dictionary values',()=>{
  for(const shade of [{bright:'#invalid'},{missing:'#00FF00'},{shirt:'#00FF00'},[]]){
    const d=structuredClone(fallbackDictionary);d.entries.find(e=>e.id==='green').shades=shade;
    assert.throws(()=>validateDictionary(d));
  }
  assert(Object.isFrozen(fallbackDictionary.entries.find(e=>e.id==='green').shades));
  const old=structuredClone(fallbackDictionary);delete old.entries.find(e=>e.id==='negation').negationScope;
  assert.throws(()=>validateDictionary(old),/обхват/);
});
for(const ids of [['shirt','sleeves'],['shirt','sleeves','vest']])test('Review 10108: rejects parent cycles: '+ids.join(' -> '),()=>{
  const d=structuredClone(fallbackDictionary);
  ids.forEach((id,i)=>d.entries.find(e=>e.id===id).parent=ids[(i+1)%ids.length]);
  assert.throws(()=>validateDictionary(d),/Циклична/);
});
test('Review 10108: valid deep parent graph is not a cycle',()=>{
  const d=structuredClone(fallbackDictionary);
  for(let i=0;i<2000;i++)d.entries.push({id:'node'+i,category:'accessory',bg:'node'+i,en:'node'+i,
    aliases:{bg:['node'+i],en:['node'+i]},...(i?{parent:'node'+(i-1)}:{})});
  assert.equal(validateDictionary(d).entries.length,d.entries.length);
});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const revised=revision=>({...structuredClone(fallbackDictionary),revision});
test('Review 10108: stale parallel refresh cannot replace newer snapshot or cache',async()=>{
  const writes=[],repo=new DictionaryRepository('development',{getItem:()=>null,setItem:(key,value)=>writes.push(JSON.parse(value))});
  const older=deferred(),newer=deferred();const p1=repo.refresh(()=>older.promise),p2=repo.refresh(()=>newer.promise);
  newer.resolve(revised('new'));assert.equal(await p2,true);assert.equal(repo.snapshot().revision,'new');
  older.resolve(revised('old'));assert.equal(await p1,false);assert.equal(repo.snapshot().revision,'new');
  assert.deepEqual(writes.map(x=>x.revision),['new']);
});
test('Review 10108: older refresh is discarded even when it finishes before latest request',async()=>{
  const repo=new DictionaryRepository('development'),older=deferred(),newer=deferred();
  const p1=repo.refresh(()=>older.promise),p2=repo.refresh(()=>newer.promise);
  older.resolve(revised('old'));assert.equal(await p1,false);assert.equal(repo.snapshot().revision,fallbackDictionary.revision);
  newer.resolve(revised('new'));assert.equal(await p2,true);assert.equal(repo.snapshot().revision,'new');
});
test('Review 10108: newer failure retains previous valid snapshot, not an obsolete in-flight response',async()=>{
  const repo=new DictionaryRepository('development');assert(await repo.refresh(async()=>revised('saved')));
  const older=deferred(),newer=deferred();const p1=repo.refresh(()=>older.promise),p2=repo.refresh(()=>newer.promise);
  newer.reject(Error('offline'));assert.equal(await p2,false);
  older.resolve(revised('obsolete'));assert.equal(await p1,false);assert.equal(repo.snapshot().revision,'saved');
});
test('Review 10108: cyclic remote/cache dictionaries fall back without poisoning the snapshot',async()=>{
  const cyclic=revised('cyclic');cyclic.entries.find(e=>e.id==='shirt').parent='sleeves';
  const repo=new DictionaryRepository('production',{getItem:()=>JSON.stringify(cyclic),setItem(){throw Error('must not persist invalid data');}});
  assert.equal(repo.snapshot().revision,fallbackDictionary.revision);assert.equal(await repo.refresh(async()=>cyclic),false);
  assert.equal(repo.snapshot().revision,fallbackDictionary.revision);
});
