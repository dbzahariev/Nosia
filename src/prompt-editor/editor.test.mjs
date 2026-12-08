import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadTypeScript } from '../../scripts/load-typescript.mjs';

const {createDocument,proposeEdit,applyEdit,documentKey,reconcileDocument,setGlassesModeDocument}=loadTypeScript('src/prompt-editor/editor.ts');
const {describeColor}=loadTypeScript('src/color-description.ts');
const source=fs.readFileSync('src/main.ts','utf8'),tree=ts.createSourceFile('main.ts',source,99,true);
const app=tree.statements.find(node=>ts.isClassDeclaration(node)&&node.name.text==='App');
const methods=app.members.filter(node=>ts.isMethodDeclaration(node)&&['defaultPrompt','colorInfo','glassesInstruction'].includes(node.name.getText(tree)));
const js=ts.transpileModule(`class Fixture{${methods.map(node=>node.getText(tree)).join('\n')}}`,{compilerOptions:{target:9}}).outputText;
const Fixture=vm.runInNewContext(js+';Fixture',{describeColor});
function fixture(style='preserve',hex='#FFFF00',glasses='yes',detected='uncertain'){
  const a=Object.assign(new Fixture(),{color:()=>hex,renderMode:()=>style,glassesMode:()=>glasses,glassesStatus:()=>detected});
  const prompt={bg:a.defaultPrompt('bg'),en:a.defaultPrompt('en')};
  const pair=mode=>{a.glassesMode=()=>mode;return{bg:a.glassesInstruction('bg'),en:a.glassesInstruction('en')};};
  const catalog={prompt,colorBlock:Object.fromEntries(['bg','en'].map(lang=>[lang,prompt[lang].split('\n\n').slice(4,6).join('\n\n')])),glasses:{auto:pair('auto'),yes:pair('yes'),no:pair('no')},baseColor:hex};
  return createDocument(prompt,catalog,{colors:{shirt:hex,trousers:hex},glassesMode:glasses});
}
const apply=(doc,text,options)=>{const p=proposeEdit(doc,text,options);assert.deepEqual(p.issues,[],JSON.stringify(p.issues));return applyEdit(doc,p);};

test('NOS-35 QA 10144: contextual color proposals and confirmed partial removal stay consistent',()=>{
  const doc=fixture(),before=documentKey(doc);
  for(const text of ['Направи панталона да е червен','Смени панталона да бъде червен','Смени панталона да стане червен']){
    const p=proposeEdit(doc,text);assert.deepEqual(p.issues,[]);assert.equal(p.next.controls.colors.trousers,'#FF0000');
  }
  const source='Махни ризата. Смени панталона на червен';
  assert.equal(proposeEdit(doc,source).next,undefined);
  const next=applyEdit(doc,proposeEdit(doc,source,{confirmPartial:true,missing:{}}));
  assert.equal(next.controls.colors.trousers,'#FF0000');assert.equal(next.controls.colors.shirt,doc.controls.colors.shirt);
  const yellow=proposeEdit(doc,'Направи панталона да бъде летящ червен');
  assert.equal(yellow.analysis.commands[0].status,'ambiguous');assert.equal(yellow.issues[0].code,'ambiguous');
  assert.ok(yellow.analysis.commands[0].warnings.length);assert.equal(documentKey(doc),before);
});

test('NOS-35 QA 10142: garment removal is unsupported in both highlights and application',()=>{
  const doc=fixture(),before=documentKey(doc),p=proposeEdit(doc,'махни ризата');
  assert.equal(p.analysis.commands[0].status,'unsupported');
  const {highlights}=loadTypeScript('src/prompt-editor/analysis-view.ts');
  assert.equal(highlights(p.source,p.analysis)[0].status,'unsupported');
  assert.match(p.analysis.commands[0].warnings.join(' '),/Премахването на основни дрехи/);
  assert.equal(p.analysis.requiresConfirmation,false);assert.equal(p.next,undefined);
  assert.throws(()=>applyEdit(doc,p),/unsupported/);assert.equal(documentKey(doc),before);
});

test('NOS-35 QA 10142: mixed application eligibility requires explicit consent',()=>{
  const doc=fixture(),source='Направи ризата зелена. Добави Марвин.';
  const p=proposeEdit(doc,source);assert.equal(p.analysis.requiresConfirmation,true);
  assert.deepEqual(p.analysis.commands.map(c=>c.status),['recognized','unsupported']);
  assert.equal(p.next,undefined);assert.equal(p.options.confirmPartial,false);
  const next=applyEdit(doc,proposeEdit(doc,source,{confirmPartial:true,missing:{}}));
  assert.equal(next.controls.colors.shirt,'#008000');assert.doesNotMatch(next.texts.en,/Marvin/i);
  const removal='махни ризата. Направи панталона син.';
  assert.equal(proposeEdit(doc,removal).next,undefined);
  const partial=proposeEdit(doc,removal,{confirmPartial:true,missing:{}});
  assert.deepEqual(partial.analysis.commands.map(c=>c.status),['unsupported','recognized']);
  assert.equal(applyEdit(doc,partial).controls.colors.trousers,'#0000FF');
  assert.equal(applyEdit(doc,partial).controls.colors.shirt,doc.controls.colors.shirt);
  for(const text of ['Добави очила. Премахни очилата. Добави Марвин.','Remove green glasses. Направи ризата зелена. Добави Марвин.']){
    const blocked=proposeEdit(doc,text,{confirmPartial:true,missing:{}});
    assert.equal(blocked.next,undefined);assert.ok(blocked.issues.some(issue=>['conflict','ambiguous'].includes(issue.code)));
    assert.throws(()=>applyEdit(doc,blocked),/conflict|ambiguous/);
  }
});
test('NOS-34 dynamic dictionary is used for applying and reloading a custom object binding',()=>{
  const {DictionaryIndex,fallbackDictionary}=loadTypeScript('src/command-analysis/dictionary.ts');
  const dictionary=structuredClone(fallbackDictionary);
  dictionary.entries.push({id:'dragon',category:'accessory',bg:'дракон',en:'dragon',articleEn:'a',aliases:{bg:['дракон'],en:['dragon']}});
  const index=new DictionaryIndex(dictionary),doc=fixture(),proposal=proposeEdit(doc,'Add dragon',undefined,index);
  assert.deepEqual(proposal.issues,[]);const next=applyEdit(doc,proposal,proposal.source,index);assert.match(next.texts.en,/Add a dragon/);
  const reloaded=createDocument(next.texts,next.catalog,next.controls,index);
  assert.ok(reloaded.bindings.some(binding=>binding.targets.includes('dragon')));
  const remove=proposeEdit(reloaded,'Remove dragon',undefined,index);assert.deepEqual(remove.issues,[]);
  assert.match(applyEdit(reloaded,remove,remove.source,index).texts.en,/Remove dragon/);
  assert.throws(()=>applyEdit(doc,proposal),/unsupported/);
});
for(const style of ['preserve','illustrated'])test(`QA 10117 QA-01/02: shared-verb changes apply together without touching the original (${style})`,()=>{
  const doc=fixture(style),before=documentKey(doc),source='Направи ризата червена и панталона син',proposal=proposeEdit(doc,source);
  assert.deepEqual(proposal.issues,[]);assert.equal(documentKey(doc),before);const next=applyEdit(doc,proposal);
  assert.equal(next.controls.colors.shirt,'#FF0000');assert.equal(next.controls.colors.trousers,'#0000FF');
  for(const lang of ['bg','en']){assert.ok(next.texts[lang].includes('#FF0000'));assert.ok(next.texts[lang].includes('#0000FF'));}
  assert.deepEqual(apply(next,source),next);
});
for(const style of ['preserve','illustrated'])for(const command of ['Промени жълтата риза да стане зелена. Премахни очилата.','Change yellow shirt to green. Remove glasses.','Промени жълтата риза да стане green. Remove очилата.']){
  test(`preview/apply atomic paired templates ${style}: ${command}`,()=>{
    const doc=fixture(style),original=structuredClone(doc),p=proposeEdit(doc,command);
    assert.deepEqual(doc,original);assert.deepEqual(p.issues,[]);
    const next=applyEdit(doc,p);assert.equal(next.controls.colors.shirt,'#008000');assert.equal(next.controls.colors.trousers,'#FFFF00');assert.equal(next.controls.glassesMode,'no');
    for(const lang of ['bg','en']){
      assert.ok(next.texts[lang].includes('#008000'));assert.ok(next.texts[lang].includes('RGB (0, 128, 0)'));
      // Only the two identified blocks may change.
      let before=doc.texts[lang],after=next.texts[lang];
      for(const binding of doc.bindings){before=before.replace(binding.text[lang],'');after=after.replace(next.bindings.find(b=>b.id===binding.id).text[lang],'');}
      assert.equal(after,before);
    }
    assert.deepEqual(apply(next,command),next,'repeated command is idempotent');
  });
}
test('preserves unrelated manual text through multiple applications',()=>{
  let doc=fixture();doc=reconcileDocument(doc,{bg:doc.texts.bg+'\n\nПази усмивката.',en:doc.texts.en+'\n\nKeep the smile.'});
  doc=apply(doc,'Make shirt #123456');doc=reconcileDocument(doc,{bg:doc.texts.bg,en:doc.texts.en+'\n\nKeep the light soft.'});
  doc=apply(doc,'Make trousers #212A18');assert.ok(doc.texts.en.endsWith('Keep the light soft.'));assert.ok(doc.texts.en.includes('Keep the smile.'));assert.ok(doc.texts.bg.endsWith('Пази усмивката.'));
  assert.ok(doc.texts.en.includes('very dark olive green, almost black'));assert.equal(doc.controls.colors.shirt,'#123456');
});
for(const color of ['#ff0000','#212A18','#123456'])test(`exact HEX in both texts and controls: ${color}`,()=>{
  const doc=apply(fixture(),`Make shirt ${color}`);const hex=color.toUpperCase();assert.equal(doc.controls.colors.shirt,hex);
  for(const lang of ['bg','en'])assert.ok(doc.texts[lang].includes(hex));
});
test('bright shade uses shared analyzer/color descriptions',()=>{const doc=apply(fixture(),'Make shirt bright green');assert.equal(doc.controls.colors.shirt,'#00FF00');assert.ok(doc.texts.en.includes('RGB (0, 255, 0)'));});
test('conflicts block everything without touching original',()=>{const doc=fixture(),before=documentKey(doc),p=proposeEdit(doc,'Add glasses. Remove glasses. Make shirt blue.');assert.equal(p.next,undefined);assert.equal(p.issues[0].code,'conflict');assert.throws(()=>applyEdit(doc,p));assert.equal(documentKey(doc),before);});
test('partial recognition requires explicit confirmation',()=>{
  const doc=fixture(),source='Make shirt blue. Fly to Mars.';const p=proposeEdit(doc,source);assert.equal(p.issues[0].code,'partial');assert.equal(p.next,undefined);
  const next=apply(doc,source,{confirmPartial:true,missing:{}});assert.equal(next.controls.colors.shirt,'#0000FF');assert.ok(!next.texts.en.includes('Mars'));
});
test('missing object requires add/skip and does not invent an object silently',()=>{
  const doc=fixture(),source='Make kalpak blue',p=proposeEdit(doc,source);assert.equal(p.issues[0].code,'missing');
  const added=apply(doc,source,{confirmPartial:false,missing:{kalpak:'add'}});assert.equal(added.controls.colors.kalpak,'#0000FF');assert.ok(added.texts.en.includes('kalpak'));
  assert.deepEqual(apply(doc,source,{confirmPartial:false,missing:{kalpak:'skip'}}),doc);assert.deepEqual(apply(added,source),added);
});
test('missing glasses in no mode also requires explicit add or skip',()=>{
  const doc=fixture('preserve','#FFFF00','no'),p=proposeEdit(doc,'Make glasses blue');assert.equal(p.issues[0].code,'missing');
  const next=apply(doc,'Make glasses blue',{confirmPartial:false,missing:{glasses:'add'}});assert.equal(next.controls.glassesMode,'yes');assert.equal(next.controls.colors.glasses,'#0000FF');
});
test('negations remain explicit and block a subsequent incompatible command',()=>{
  const doc=apply(fixture(),'Do not add boots');assert.deepEqual(apply(doc,'Не добавяй ботуши'),doc);
  const p=proposeEdit(doc,'Add boots');assert.equal(p.issues[0].code,'conflict');assert.equal(p.next,undefined);
});
test('all-or-nothing if a later command is unsafe',()=>{
  const doc=fixture();doc.texts.en+='\nUse a different blue shirt.';const before=documentKey(doc),p=proposeEdit(doc,'Remove glasses. Make shirt green');
  assert.equal(p.next,undefined);assert.ok(p.issues.some(issue=>issue.code==='ambiguous'));assert.equal(documentKey(doc),before);
});
test('stale state, source and tampered proposal are rejected/revalidated',()=>{
  const doc=fixture(),p=proposeEdit(doc,'Make shirt green');assert.throws(()=>applyEdit(doc,p,'Make shirt blue'),/stale/);
  const changed=structuredClone(doc);changed.texts.en+='manual';assert.throws(()=>applyEdit(changed,p),/stale/);
  p.next.texts.en='tampered';assert.notEqual(applyEdit(doc,p).texts.en,'tampered');
});
test('manual/legacy paired commands can be edited; unknown unpaired or duplicated spans cannot',()=>{
  const original=fixture(),catalog=original.catalog;
  const paired=createDocument({bg:'Промени ризата в жълта.\nПази усмивката.',en:'Make shirt yellow.\nKeep the smile.'},catalog,original.controls);
  const next=apply(paired,'Make shirt green');assert.equal(next.controls.colors.shirt,'#008000');assert.ok(next.texts.en.endsWith('Keep the smile.'));
  for(const text of ['An old yellow shirt is visible.','Make shirt yellow. Make shirt yellow.']){
    const doc=createDocument({bg:'Ризата е жълта.',en:text},catalog,original.controls),p=proposeEdit(doc,'Make shirt green',{confirmPartial:false,missing:{shirt:'add'}});
    assert.equal(p.next,undefined);assert.ok(p.issues.some(issue=>issue.code==='ambiguous'));
  }
});
test('modified bound block is invalidated rather than guessed',()=>{
  const doc=fixture(),changed=reconcileDocument(doc,{bg:doc.texts.bg,en:doc.texts.en.replace('primary costume color','custom color')});
  assert.equal(proposeEdit(changed,'Make shirt green',{confirmPartial:false,missing:{shirt:'add'}}).next,undefined);
});
test('large saved prompts do not crash the editor document adapter',()=>{const doc=fixture();const text={bg:'x'.repeat(21000),en:'y'.repeat(21000)};assert.deepEqual(createDocument(text,doc.catalog,doc.controls).texts,text);});
test('removing a managed object removes its color control; changing it again requires add/skip',()=>{
  let doc=apply(fixture(),'Add blue kalpak');doc=apply(doc,'Remove kalpak');assert.equal(doc.controls.colors.kalpak,undefined);
  assert.equal(proposeEdit(doc,'Make kalpak green').issues[0].code,'missing');assert.deepEqual(apply(doc,'Make kalpak green',{confirmPartial:false,missing:{kalpak:'skip'}}),doc);
  const next=apply(doc,'Make kalpak green',{confirmPartial:false,missing:{kalpak:'add'}});assert.equal(next.controls.colors.kalpak,'#008000');assert.ok(!next.texts.en.endsWith('Remove the kalpak (traditional Bulgarian fur hat).'));
});
test('an existing manual prohibition cannot silently be overridden',()=>{
  const base=fixture(),doc=createDocument({bg:'Не добавяй очила.',en:'Do not add glasses.'},base.catalog,base.controls);
  const p=proposeEdit(doc,'Add glasses');assert.equal(p.next,undefined);assert.equal(p.issues[0].code,'conflict');
});
test('a filtered removal with a different color cannot remove the current object',()=>{
  const doc=apply(fixture(),'Add blue kalpak');assert.equal(proposeEdit(doc,'Remove green kalpak').issues[0].code,'ambiguous');
});
test('review 10115 P1: explicit glasses yes conflicts with a prohibition to add glasses',()=>{
  const doc=fixture('preserve','#FFFF00','yes'),p=proposeEdit(doc,'Do not add glasses');assert.equal(p.next,undefined);assert.equal(p.issues[0].code,'conflict');
});
test('review 10115 P2: old-color command preserves modifiers in both rendered texts and structure',()=>{
  const base=fixture(),doc=createDocument({bg:'Промени ризата в жълта.',en:'Make shirt yellow.'},base.catalog,base.controls),before=documentKey(doc);
  const p=proposeEdit(doc,'Change yellow shirt to green shorter');
  assert.deepEqual(p.issues,[]);const command=p.next.bindings.find(binding=>binding.targets.includes('shirt')).commands[0];assert.ok(command.value.modifiers.includes('shorter'));assert.ok(p.next.texts.en.includes('shorter'));assert.ok(p.next.texts.bg.includes('по-къси'));
  assert.equal(command.value.previousColor,undefined);assert.ok(!p.next.texts.bg.includes('от жълто'));
  assert.equal(documentKey(doc),before);
});
for(const [mode,detected,presence] of [['yes','uncertain','present'],['no','uncertain','absent'],['auto','uncertain','unknown'],['auto','yes','present'],['auto','no','absent']]){
  test(`review 10115 P1: actual glasses state, negations and recreation ${mode}/${detected}`,()=>{
    const doc=fixture('preserve','#FFFF00',mode,detected),rebuilt=createDocument(doc.texts,doc.catalog,doc.controls);
    for(const state of [doc,rebuilt]){
      assert.equal(state.bindings.find(binding=>binding.id==='glasses').presence,presence);
      const before=documentKey(state);
      for(const [command,action]of [['Do not add glasses','add'],['Не добавяй очила','add'],['Do not remove glasses','remove'],['Не премахвай очила','remove'],['Do not preserve glasses','preserve']]){
        const p=proposeEdit(state,command),conflict=presence==='present'&&['add','preserve'].includes(action)||presence==='absent'&&action==='remove';
        if(presence==='unknown'){assert.equal(p.next,undefined);assert.equal(p.issues[0].code,'ambiguous');}
        else if(conflict){assert.equal(p.next,undefined);assert.equal(p.issues[0].code,'conflict');}
        else assert.deepEqual(p.issues,[],command);
        assert.equal(documentKey(state),before);
      }
    }
  });
}
test('review 10115 P1: colored glasses keep their state and constraints after document recreation',()=>{
  const doc=apply(fixture(),'Add #123456 glasses'),rebuilt=createDocument(doc.texts,doc.catalog,doc.controls);
  assert.equal(rebuilt.bindings.find(binding=>binding.id==='glasses').presence,'present');
  for(const state of [doc,rebuilt]){
    assert.equal(proposeEdit(state,'Do not add #123456 glasses').issues[0].code,'conflict');
    const allowed=apply(state,'Do not remove glasses');assert.equal(proposeEdit(allowed,'Remove glasses').issues[0].code,'conflict');
    assert.deepEqual(apply(state,'Preserve glasses'),state);assert.equal(apply(state,'Remove glasses').controls.glassesMode,'no');
  }
});
test('review 10115 P1: rebuilding a document also retains compatible explicit glasses prohibitions',()=>{
  const doc=apply(fixture(),'Do not remove glasses'),rebuilt=createDocument(doc.texts,doc.catalog,doc.controls);
  assert.ok(rebuilt.bindings.some(binding=>binding.kind==='prohibition'&&binding.targets.includes('glasses')));
  for(const state of [doc,rebuilt]){
    assert.equal(proposeEdit(state,'Remove glasses').issues[0].code,'conflict');assert.throws(()=>setGlassesModeDocument(state,'no'),/conflict/);
    assert.throws(()=>setGlassesModeDocument(state,'auto'),/ambiguous/);assert.deepEqual(apply(state,'Preserve glasses'),state);
  }
});
test('review 10115 P1: absent and unknown glasses are not silently assumed present for a color change',()=>{
  for(const detected of ['uncertain','no']){
    const doc=fixture('preserve','#FFFF00','auto',detected),p=proposeEdit(doc,'Make glasses blue');
    assert.equal(p.next,undefined);assert.equal(p.issues[0].code,detected==='no'?'missing':'ambiguous');
    assert.equal(apply(doc,'Add blue glasses').controls.glassesMode,'yes');
  }
});
test('review 10115 P2: old-color change keeps modifiers AND the related object in both languages',()=>{
  const base=fixture(),doc=createDocument({bg:base.texts.bg+'\n\nДобави жълти орнаменти.',en:base.texts.en+'\n\nAdd yellow ornaments.'},base.catalog,base.controls);
  assert.ok(doc.bindings.some(binding=>binding.targets.includes('ornaments')));
  const source='Preserve shirt. Change yellow ornaments to green shorter on it.',next=apply(doc,source),binding=next.bindings.find(binding=>binding.targets.includes('ornaments')),command=binding.commands[0];
  assert.equal(command.value.previousColor,undefined);assert.equal(command.value.relatedTarget,'shirt');assert.deepEqual(command.value.modifiers,['shorter']);
  assert.ok(binding.text.en.includes('shorter and green on the shirt'));assert.ok(binding.text.bg.includes('по-къси зелено върху риза'));assert.ok(!binding.text.bg.includes('от жълто'));
  assert.equal(next.controls.colors.ornaments,'#008000');assert.deepEqual(apply(next,source),next);
});
