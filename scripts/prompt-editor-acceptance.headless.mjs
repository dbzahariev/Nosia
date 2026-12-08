// Jira QA-01–QA-07, adapted for NOS-35. Production DOM only; no AI requests.
import assert from 'node:assert/strict';
import {headlessSession} from './headless-session.mjs';
import {editorDom} from './prompt-editor-dom.mjs';
const session=await headlessSession(),{send,evaluate,until,origin}=session;
const {css,modal,click,value,enabled,open,cancel,input,command,language,pair,colors,apply,undo}=editorDom(session);
const results=[];let navigation=0;
const check=(actual,expected,message)=>assert.deepEqual(actual,expected,message);
const hasColors=(texts,...hexes)=>{for(const lang of ['bg','en'])for(const hex of hexes)assert.ok(texts[lang].includes(hex),`${lang} missing ${hex}`);};
const visible=(state,target,hex)=>check(state[target],{value:hex.toLowerCase(),hex},target+' picker and visible HEX');
const semantics=()=>evaluate(`({shared:document.querySelector('input[aria-label="Характерен цвят"]')?.value??null,glasses:[...document.querySelectorAll('[aria-label="Потвърди наличие на очила"] button')].map(e=>e.getAttribute('aria-pressed'))})`);
const reset=async()=>{const search='?acceptance='+ ++navigation;await send('Page.navigate',{url:origin+'/Nosia/'+search});await until(()=>evaluate(`location.search===${JSON.stringify(search)}&&!!document.querySelector('[data-testid="open-prompt-editor"]')`),'fresh document');assert.equal(await modal(),false);};
const run=async(id,fn)=>{try{await reset();await fn();results.push({id,status:'PASS'});}catch(error){results.push({id,status:'FAIL',error:error.stack});}};
try{
  await run('QA-01',async()=>{
    const before=await pair(),selected=await value('#prompt-editor');await command('Направи ризата червена и панталона син');
    check(await value('#prompt-editor'),selected,'original unchanged before Apply');check(await enabled('apply-local-edit'),true);
    await click('[data-fragment-index="0"]');check(await evaluate(`!!document.querySelector('#command-clarification')`),false);
    await apply();
    assert.equal(await evaluate(`document.activeElement===document.querySelector('[data-testid="open-prompt-editor"]')`),true,'Apply restores opener focus');
    const texts=await pair();hasColors(texts,'#FF0000','#0000FF');
    assert.notDeepEqual(texts,before);assert.match(texts.en,/shirt/i);assert.match(texts.en,/trousers/i);assert.match(texts.bg,/риза/i);assert.match(texts.bg,/панталон/i);
    const fields=await colors();visible(fields,'shirt','#FF0000');visible(fields,'trousers','#0000FF');
    assert.ok(await evaluate(`document.querySelector('main').textContent.includes('Промените са приложени.')`));
  });
  await run('QA-02',async()=>{
    const before={texts:await pair(),colors:await colors(),semantics:await semantics()};
    await command('Направи ризата червена и панталона син');await apply();check(await enabled('undo-main-edit'),true);
    await undo();check({texts:await pair(),colors:await colors(),semantics:await semantics()},before,'full paired/controls/semantic Undo outside modal');
    await command('Make shirt #123456');await apply();hasColors(await pair(),'#123456');
  });
  await run('QA-03',async()=>{
    for(const lang of ['bg','en']){
      await language(lang);const before=await pair();await command('Добави green glasses и направи ризата yellow');
      check(await evaluate(`document.querySelector('[data-testid="apply-local-edit"]').textContent.trim()`),'Приложи промените');
      assert.equal(await evaluate(`!!document.querySelector('[data-testid="editor-ui-language"]')`),false);
      await apply();const texts=await pair();hasColors(texts,'#008000','#FFFF00');assert.match(texts.en,/glasses/i);assert.match(texts.bg,/очила/i);
      visible(await colors(),'shirt','#FFFF00');check((await semantics()).glasses,['false','true','false']);await undo();check(await pair(),before);
    }
  });
  await run('QA-04',async()=>{
    const before=await pair(),selected=await value('#prompt-editor');await command('Направи ризата зелена и добави дракон на рамото');
    check(await enabled('apply-local-edit'),false);check(await value('#prompt-editor'),selected);
    check(await evaluate(`document.querySelector('[data-testid="partial-confirm"]').checked`),false);
    const statuses=await evaluate(`Array.from(document.querySelectorAll('[data-command-status]'),e=>({status:e.dataset.commandStatus,text:e.textContent,icon:e.querySelector('svg use')?.getAttribute('href')}))`);
    assert.ok(statuses.some(s=>s.status==='recognized'&&s.icon==='#editor-status-recognized'&&s.text.includes('Разпознато')));
    assert.ok(statuses.some(s=>s.status==='unsupported'&&s.icon==='#editor-status-unsupported'&&s.text.includes('Неподдържано')));
    await click(css('partial-confirm'));check(await value('#prompt-editor'),selected);await apply();
    const texts=await pair();hasColors(texts,'#008000');assert.notDeepEqual(texts,before);for(const text of Object.values(texts))assert.doesNotMatch(text,/дракон|dragon/i);visible(await colors(),'shirt','#008000');
  });
  await run('QA-05',async()=>{
    const before={texts:await pair(),colors:await colors(),semantics:await semantics()};await command('Добави очила и премахни очилата');
    check(await enabled('apply-local-edit'),false);assert.ok(await evaluate(`!!document.querySelector('nosia-prompt-editor [role="alert"]')`));
    await click('[data-fragment-index="0"]');assert.ok(await evaluate(`!!document.querySelector('#command-clarification')`));
    check(await evaluate(`!!document.querySelector('[data-testid="partial-confirm"]')`),false);
    await cancel();check({texts:await pair(),colors:await colors(),semantics:await semantics()},before);
    await command('Make shirt red and blue');assert.ok(await evaluate(`!!document.querySelector('[data-command-status="ambiguous"]')`));check(await enabled('apply-local-edit'),false);
  });
  await run('QA-10142',async()=>{
    const before=await pair();
    for(const text of ['махни ризата','махни риз','Добави Марвин']){
      await command(text);check(await enabled('apply-local-edit'),false);
      check(await evaluate(`!!document.querySelector('[data-testid="partial-confirm"]')`),false);
      assert.ok(await evaluate(`!!document.querySelector('[data-highlight-status="unsupported"]')`));
      check(await evaluate(`document.querySelector('[data-command-status="unsupported"] svg use').getAttribute('href')`),'#editor-status-unsupported');
    }
    await command('махни ризата');await click('[data-fragment-index="0"]');
    assert.match(await evaluate(`document.querySelector('#command-clarification').textContent`),/Премахването на основни дрехи/);
    await command('Направи ризата зелена');check(await enabled('apply-local-edit'),true);
    check(await evaluate(`!!document.querySelector('[data-testid="partial-confirm"]')`),false);
    for(const [text,status,color] of [['Направи ризата зелена','recognized','rgb(98, 206, 131)'],['Добави Марвин','unsupported','rgb(239, 100, 100)'],['Make shirt red and blue','ambiguous','rgb(232, 189, 101)']]){
      await command(text);
      const icon=await evaluate(`(()=>{const e=document.querySelector('[data-command-status="${status}"] svg');return {color:getComputedStyle(e).color,stroke:getComputedStyle(e).strokeWidth,href:e.querySelector('use').getAttribute('href'),text:e.textContent};})()`);
      check(icon,{color,stroke:'1.8px',href:'#editor-status-'+status,text:''});
    }
    await cancel();check(await pair(),before);
  });
  await run('QA-10144',async()=>{
    for(const text of ['Направи панталона да е червен','Смени панталона да бъде червен','Смени панталона да стане червен']){
      await command(text);check(await enabled('apply-local-edit'),true);
      check(await evaluate(`document.querySelector('[data-color-hex="trousers"]').textContent.trim()`),'#FF0000');
      assert.ok(await evaluate(`!!document.querySelector('[data-command-status="recognized"]')`));
    }
    await command('Направи панталона да бъде летящ червен');
    assert.ok(await evaluate(`!!document.querySelector('[data-command-status="ambiguous"]')`));
    await click('[data-fragment-index="0"]');
    const explanation=await evaluate(`document.querySelector('#command-clarification').textContent`);
    assert.match(explanation,/Нужно е уточнение/);assert.match(explanation,/летящ/);
    check(await evaluate(`[...document.querySelectorAll('nosia-prompt-editor [role="alert"]')].some(e=>e.textContent.includes('Неподдържано'))`),false);
    await command('Махни ризата. Смени панталона на червен');
    check(await evaluate(`document.querySelector('nosia-prompt-editor').textContent.split('Приложи само разпознатите команди').length-1`),1);
    check(await evaluate(`document.querySelector('[data-testid="partial-confirm"]').checked`),false);
    check(await enabled('apply-local-edit'),false);await click(css('partial-confirm'));
    check(await enabled('apply-local-edit'),true);
    check(await evaluate(`document.querySelector('[data-color-hex="trousers"]').textContent.trim()`),'#FF0000');
    check(await evaluate(`(()=>{const e=document.querySelector('[data-testid="apply-local-edit"]'),s=getComputedStyle(e);return {display:s.display,align:s.alignItems,svg:!!e.querySelector('svg'),text:e.textContent.trim()};})()`),{display:'inline-flex',align:'center',svg:true,text:'Приложи промените'});
    await cancel();
  });
  await run('QA-06',async()=>{
    const before=await pair(),selected=await value('#prompt-editor');await input('[data-color-target="shirt"]','#123456');await until(()=>enabled('apply-local-edit'),'individual proposal');
    visible(await colors(),'shirt','#123456');check(await value('#prompt-editor'),selected);
    assert.ok(await evaluate(`document.querySelector('[data-current-color="shirt"]').textContent.match(/^#[0-9A-F]{6}$/)`));await apply();hasColors(await pair(),'#123456');
    await input('[data-color-target="trousers"]','#abcdef');await until(()=>enabled('apply-local-edit'),'trousers proposal');await apply();
    let fields=await colors();visible(fields,'shirt','#123456');visible(fields,'trousers','#ABCDEF');hasColors(await pair(),'#123456','#ABCDEF');
    check(await value('input[aria-label="Характерен цвят"]'),'#123456');await click(css('apply-shared-color'));await until(()=>evaluate(`!document.querySelector('[data-testid="apply-shared-color"]')`),'shared color');
    fields=await colors();visible(fields,'shirt','#123456');visible(fields,'trousers','#123456');for(const text of Object.values(await pair()))assert.ok(!text.includes('#ABCDEF'));
    await input('input[aria-label="Характерен цвят"]','#654321');await until(()=>evaluate(`document.querySelector('[data-color-target="trousers"]').value==='#654321'`),'new shared color');
    fields=await colors();visible(fields,'shirt','#654321');visible(fields,'trousers','#654321');hasColors(await pair(),'#654321');assert.notDeepEqual(await pair(),before);
  });
  await run('QA-07',async()=>{
    await language('en');const manual=(await value('#prompt-editor'))+'\nKeep this manual QA sentence.';await input('#prompt-editor',manual);
    const before=await pair(),selected=await value('#prompt-editor'),source='Направи ризата червена и панталона син';await command(source);
    check(await value('#local-command-input'),source);check(await value('#prompt-editor'),selected);check(await enabled('apply-local-edit'),true);
    check(await evaluate(`!!document.querySelector('#prompt-edit-dialog [data-preview-language],#prompt-edit-dialog [data-testid="proposal-preview"],#prompt-edit-dialog [data-testid="undo-local-edit"]')`),false);
    await cancel();assert.equal(await evaluate(`document.activeElement===document.querySelector('[data-testid="open-prompt-editor"]')`),true);check(await pair(),before);
    await open();check(await value('#local-command-input'),'');check(await enabled('apply-local-edit'),false);await click(css('close-prompt-editor'));check(await pair(),before);
    await command(source);await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await until(async()=>!await modal(),'Escape cancels');check(await pair(),before);
    await command(source);for(const [width,height]of [[1280,900],[360,640]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate(`(()=>{const d=document.querySelector('#prompt-edit-dialog');return d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().width<=innerWidth&&d.getBoundingClientRect().height<=innerHeight;})()`),'modal fits viewport');
    }
    for(let i=0;i<24;i++){await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert.ok(await evaluate(`document.querySelector('#prompt-edit-dialog').contains(document.activeElement)||document.activeElement===document.body`));}
    await apply();assert.ok((await pair()).en.endsWith('Keep this manual QA sentence.'));
  });
  console.log(JSON.stringify({pass:results.every(r=>r.status==='PASS'),scenarios:results,externalRequestsBlocked:true},null,2));
  assert.ok(results.length===7&&results.every(r=>r.status==='PASS'),'QA-01–QA-07 failed');
}finally{await session.close();}
