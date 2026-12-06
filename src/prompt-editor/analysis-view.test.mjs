import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTypeScript} from '../../scripts/load-typescript.mjs';
const {analyzeCommands}=loadTypeScript('src/command-analysis/parser.ts');
const {highlights,corrections,replaceCorrection,problemReasons}=loadTypeScript('src/prompt-editor/analysis-view.ts');

for(const text of [
  '  Направи ризата червена и панталона син!\nДобави очила.',
  'Make shirt blue; Add glasses. Make shirt blue!',
  'Добави green glasses и направи ризата yellow',
  '🧵 Make shirt blue. Add dragon. Make shirt red and blue.',
  'Make shrit blue.  Make shrit blue!\n',
  '  Make\tshirt\t#212A18;\n\nRemove glasses.  ',
  '<img src=x onerror=alert(1)> Make shirt blue.',
])test('NOS-31 exact original ranges and separators: '+JSON.stringify(text),()=>{
  const analysis=analyzeCommands(text),spans=highlights(text,analysis);
  assert.equal(spans.map(s=>s.text).join(''),text);
  for(const s of spans){assert.equal(text.slice(s.startIndex,s.endIndex),s.text);if(s.commandIndex!==null)assert.equal(s.status,analysis.commands[s.commandIndex].status);}
  for(let i=1;i<spans.length;i++)assert.equal(spans[i-1].endIndex,spans[i].startIndex);
});
test('NOS-31 uses all three analyzer statuses without changing semantics',()=>{
  const text='Make shirt blue. Add dragon. Make shirt red and blue.',analysis=analyzeCommands(text),copy=structuredClone(analysis);
  assert.deepEqual(highlights(text,analysis).filter(s=>s.commandIndex!==null).map(s=>s.status),['recognized','unsupported','ambiguous']);assert.deepEqual(analysis,copy);
});
test('NOS-31 stale, invalid, empty and punctuation-only spans are safe',()=>{
  assert.equal(highlights('new',analyzeCommands('Make shirt blue'))[0].status,null);
  const text='Make shirt blue',result=analyzeCommands(text);result.commands[0].endIndex++;
  assert.equal(highlights(text,result)[0].status,null);
  assert.equal(highlights('!!!',analyzeCommands('!!!'))[0].status,'unsupported');
  assert.equal(highlights('',analyzeCommands(''))[0].status,null);
});
test('NOS-31 explicit correction changes only the second repeated fragment',()=>{
  const text='Make shrit blue.  Make shrit blue!\n',result=analyzeCommands(text),copy=structuredClone(result);
  const choice=corrections(result,result.commands[1]).find(c=>c.text==='shirt');assert.ok(choice);
  const corrected=replaceCorrection(text,result,choice);assert.equal(corrected,'Make shrit blue.  Make shirt blue!\n');
  assert.equal(corrected.slice(0,choice.startIndex),text.slice(0,choice.startIndex));assert.deepEqual(result,copy);
  assert.equal(analyzeCommands(corrected).commands[1].status,'recognized');
});
test('NOS-31 stale, forged and unsupported corrections are rejected',()=>{
  const text='Make shrit blue',result=analyzeCommands(text),choice=corrections(result,result.commands[0]).find(c=>c.text==='shirt');assert.ok(choice);
  assert.throws(()=>replaceCorrection(text+'!',result,choice),/stale/);
  assert.throws(()=>replaceCorrection(text,result,{...choice,text:'dragon'}),/stale/);
  assert.throws(()=>replaceCorrection(text,result,{...choice,startIndex:0}),/stale/);
  assert.deepEqual(corrections(result,structuredClone(result.commands[0])),[]);
});
for(const text of ['Add dragon','Make shirt red and blue','Add glasses. Remove glasses.','Make shrit bluu'])test('NOS-31 no unreliable correction: '+text,()=>{
  const result=analyzeCommands(text);assert.ok(result.commands.every(c=>corrections(result,c).length===0));
});
test('NOS-31 reasons explain unknown tokens, colors, conflicts and references in BG/EN',()=>{
  for(const text of ['Add dragon','Make shirt red and blue','Add glasses. Remove glasses.','Make it blue','Make shirt #GGGGGG']){
    const result=analyzeCommands(text);for(const command of result.commands){assert.ok(problemReasons(command,'bg').length);assert.ok(problemReasons(command,'en').length);assert.ok(problemReasons(command,'en').every(r=>!/[А-Яа-я]/.test(r)));}
  }
});
