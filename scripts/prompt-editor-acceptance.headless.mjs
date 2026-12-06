// Jira QA-01–QA-07: real DOM only; no Angular internals or AI requests.
import assert from 'node:assert/strict';
import {headlessSession} from './headless-session.mjs';
const session=await headlessSession(),{send,evaluate,until,origin}=session;
const results=[];
let navigation=0;
const css=id=>`[data-testid="${id}"]`;
const input=(selector,value,event='input')=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing input');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
const click=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('Missing/disabled button');e.click();})()`);
const value=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).value`);
const enabled=id=>evaluate(`!document.querySelector(${JSON.stringify(css(id))}).disabled`);
const language=async lang=>{await input(css('editor-prompt-language'),lang,'change');await until(()=>evaluate(`document.querySelector('#prompt-editor').readOnly===${lang==='bg'}`),'prompt language');};
const pair=async()=>{const selected=await value(css('editor-prompt-language'));const texts={};for(const lang of ['bg','en']){await language(lang);texts[lang]=await value('#prompt-editor');}await language(selected);return texts;};
const colors=()=>evaluate(`Object.fromEntries([...document.querySelectorAll('[data-color-target]')].map(e=>[e.dataset.colorTarget,{value:e.value,hex:document.querySelector('[data-color-hex="'+e.dataset.colorTarget+'"]').textContent.trim()}]))`);
const semantics=()=>evaluate(`({shared:document.querySelector('input[aria-label="Характерен цвят"]')?.value??null,glasses:[...document.querySelectorAll('[aria-label="Потвърди наличие на очила"] button')].map(e=>e.getAttribute('aria-pressed'))})`);
const command=async text=>{await input('#local-command-input',text);await until(()=>evaluate(`!document.querySelector('[data-testid="analysis-waiting"]')&&document.querySelector('[data-testid="analysis-summary"]')?.dataset.analysisSource===document.querySelector('#local-command-input').value`),'analysis');};
const apply=async()=>{assert.equal(await enabled('apply-local-edit'),true);await click(css('apply-local-edit'));await until(()=>evaluate(`!document.querySelector('[data-testid="proposal-en"]')`),'Apply accepted');};
const reset=async()=>{const search='?acceptance='+ ++navigation;await send('Page.navigate',{url:origin+'/Nosia/'+search});await until(()=>evaluate(`location.search===${JSON.stringify(search)}&&!!document.querySelector('#local-command-input')`),'fresh document');};
const check=(actual,expected,message)=>assert.deepEqual(actual,expected,message);
const hasColors=(texts,...hexes)=>{for(const lang of ['bg','en'])for(const hex of hexes)assert.ok(texts[lang].includes(hex),`${lang} missing ${hex}`);};
const visible=(state,target,hex)=>check(state[target],{value:hex.toLowerCase(),hex},target+' picker and visible HEX');
const run=async(id,fn)=>{try{await reset();await fn();results.push({id,status:'PASS'});}catch(error){results.push({id,status:'FAIL',error:error.stack});}};
try{
  await run('QA-01',async()=>{
    const before=await pair();await command('Направи ризата червена и панталона син');
    check(await pair(),before,'both originals before Apply');check(await enabled('apply-local-edit'),true);
    await apply();const texts=await pair();hasColors(texts,'#FF0000','#0000FF');
    assert.match(texts.en,/shirt/i);assert.match(texts.en,/trousers/i);assert.match(texts.bg,/риза/i);assert.match(texts.bg,/панталон/i);
    const fields=await colors();visible(fields,'shirt','#FF0000');visible(fields,'trousers','#0000FF');
  });
  await run('QA-02',async()=>{
    const before={texts:await pair(),colors:await colors(),semantics:await semantics()};
    await command('Направи ризата червена и панталона син');await apply();check(await enabled('undo-local-edit'),true);
    await click(css('undo-local-edit'));await until(async()=>!await enabled('undo-local-edit'),'Undo consumed');
    check({texts:await pair(),colors:await colors(),semantics:await semantics()},before,'full paired/controls/semantic Undo');
    // Automatic template state must still react to a subsequent settings change.
    await command('Make shirt #123456');await apply();hasColors(await pair(),'#123456');
  });
  await run('QA-03',async()=>{
    for(const ui of ['bg','en']){
      await input(css('editor-ui-language'),ui,'change');const before=await pair();
      await command('Добави green glasses и направи ризата yellow');check(await pair(),before);
      await apply();const texts=await pair();hasColors(texts,'#008000','#FFFF00');
      assert.match(texts.en,/glasses/i);assert.match(texts.bg,/очила/i);
      visible(await colors(),'shirt','#FFFF00');
      check((await semantics()).glasses,['false','true','false'],'glasses present');
      await click(css('undo-local-edit'));await until(async()=>!await enabled('undo-local-edit'),'Undo mixed');check(await pair(),before);
    }
  });
  await run('QA-04',async()=>{
    const before=await pair();await command('Направи ризата зелена и добави дракон на рамото');
    check(await enabled('apply-local-edit'),false);check(await pair(),before);
    assert.ok(await evaluate(`!!document.querySelector('nosia-prompt-editor [role="alert"]')`),'visible warning');
    check(await evaluate(`document.querySelector('[data-testid="partial-confirm"]').checked`),false);
    assert.ok(await evaluate(`document.querySelector('nosia-prompt-editor').textContent.includes('дракон')`),'unsupported fragment visible');
    await click(css('partial-confirm'));check(await pair(),before);await apply();
    const texts=await pair();hasColors(texts,'#008000');for(const text of Object.values(texts))assert.doesNotMatch(text,/дракон|dragon/i);
    visible(await colors(),'shirt','#008000');
  });
  await run('QA-05',async()=>{
    const before={texts:await pair(),colors:await colors(),semantics:await semantics()};await command('Добави очила и премахни очилата');
    check(await enabled('apply-local-edit'),false);assert.ok(await evaluate(`!!document.querySelector('nosia-prompt-editor [role="alert"]')`),'conflict warning');
    check(await evaluate(`!!document.querySelector('[data-testid="partial-confirm"]')`),false,'cannot override conflict with partial consent');
    check({texts:await pair(),colors:await colors(),semantics:await semantics()},before);
  });
  await run('QA-06',async()=>{
    const before=await pair();await input('[data-color-target="shirt"]','#123456');await until(()=>enabled('apply-local-edit'),'individual proposal');
    visible(await colors(),'shirt','#123456');check(await pair(),before);await apply();hasColors(await pair(),'#123456');
    await input('[data-color-target="trousers"]','#abcdef');await until(()=>enabled('apply-local-edit'),'trousers proposal');await apply();
    let fields=await colors();visible(fields,'shirt','#123456');visible(fields,'trousers','#ABCDEF');hasColors(await pair(),'#123456','#ABCDEF');
    // Native picker may emit no event for its current value: use the actual shared-color button.
    check(await value('input[aria-label="Характерен цвят"]'),'#123456');await click(css('apply-shared-color'));
    await until(()=>evaluate(`!document.querySelector('[data-testid="apply-shared-color"]')`),'shared current color applied');
    fields=await colors();visible(fields,'shirt','#123456');visible(fields,'trousers','#123456');hasColors(await pair(),'#123456');
    for(const text of Object.values(await pair()))assert.ok(!text.includes('#ABCDEF'),'old trousers color removed');
    await input('input[aria-label="Характерен цвят"]','#654321');await until(()=>evaluate(`document.querySelector('[data-color-target="trousers"]').value==='#654321'`),'new shared color');
    fields=await colors();visible(fields,'shirt','#654321');visible(fields,'trousers','#654321');hasColors(await pair(),'#654321');
  });
  await run('QA-07',async()=>{
    await language('en');const manual=(await value('#prompt-editor'))+'\nKeep this manual QA sentence.';await input('#prompt-editor',manual);
    const source='Направи ризата червена и панталона син';await command(source);const before=await pair();
    for(const ui of ['en','bg'])for(const prompt of ['bg','en']){
      await input(css('editor-ui-language'),ui,'change');await language(prompt);
      check(await value(css('editor-ui-language')),ui);check(await value(css('editor-prompt-language')),prompt);
      check(await value('#local-command-input'),source,'command retained');check(await value('#prompt-editor'),before[prompt],'manual/current text retained');
      check(await evaluate(`document.querySelector('[data-testid="apply-local-edit"]').textContent`),ui==='bg'?'Приложи промените':'Apply changes');
      check(await enabled('apply-local-edit'),true,'proposal retained');
    }
    await apply();assert.ok((await pair()).en.endsWith('Keep this manual QA sentence.'));
  });
  console.log(JSON.stringify({pass:results.every(r=>r.status==='PASS'),scenarios:results,externalRequestsBlocked:true},null,2));
  assert.ok(results.length===7&&results.every(r=>r.status==='PASS'),'QA-01–QA-07 failed');
}finally{await session.close();}
