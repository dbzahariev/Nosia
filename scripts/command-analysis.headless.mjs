// NOS-31 real UI acceptance. Own ephemeral server/profile, no external/AI requests.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {headlessSession} from './headless-session.mjs';
const session=await headlessSession(),{send,evaluate,until,origin}=session;
const results=[],report=process.argv[2];
const value=css=>evaluate(`document.querySelector(${JSON.stringify(css)}).value`);
const frame=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const input=async(css,text,event='input')=>{await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(css)});e.value=${JSON.stringify(text)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);await frame();};
const click=async css=>{await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(css)});if(!e||e.disabled)throw Error('Missing/disabled: '+${JSON.stringify(css)});e.click();})()`);await frame();};
const settled=()=>until(()=>evaluate(`!document.querySelector('[data-testid="analysis-waiting"]')&&document.querySelector('[data-testid="analysis-summary"]')?.dataset.analysisSource===document.querySelector('#local-command-input').value`),'analysis');
const command=async text=>{await input('#local-command-input',text);await settled();};
const key=async(key,code,vk,modifiers=0)=>{
  // Headless CDP needs the Enter character and explicit native editing commands.
  const native=key==='Enter'?{text:'\r',unmodifiedText:'\r'}:key==='ArrowLeft'?{commands:['MoveLeftAndModifySelection']}:key==='z'?{commands:['Undo']}:{};
  await send('Input.dispatchKeyEvent',{type:key==='Enter'?'keyDown':'rawKeyDown',key,code,windowsVirtualKeyCode:vk,modifiers,...native});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,modifiers});await frame();
};
const state=()=>evaluate(`(()=>{const e=document.querySelector('#local-command-input');return {value:e.value,start:e.selectionStart,end:e.selectionEnd,scroll:e.scrollTop};})()`);
const run=async(name,fn)=>{try{await fn();results.push({name,status:'PASS'});}catch(e){results.push({name,status:'FAIL',error:e.stack});}};
try{
  await send('Page.navigate',{url:origin+'/Nosia/?nos31'});await until(()=>evaluate(`!!document.querySelector('#local-command-input')`),'editor');
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled',{enabled:true});
  const original=await value('#prompt-editor');
  await run('V01 exact BG/EN/mixed/repeated/punctuation ranges and green/red/yellow',async()=>{
    for(const text of ['  Направи ризата червена и панталона син!\nДобави очила.', 'Make shirt blue; Add dragon. Make shirt red and blue!', 'Добави green glasses и направи ризата yellow', '🧵 Make shirt blue. Make shirt blue!']){
      await command(text);
      const actual=await evaluate(`[...document.querySelectorAll('.command-highlights>div>span')].slice(0,-1).map(e=>({text:e.textContent,status:e.dataset.highlightStatus,color:getComputedStyle(e).backgroundColor}))`);
      assert.equal(actual.map(s=>s.text).join(''),text);
      if(text.includes('dragon'))assert.deepEqual(actual.filter(s=>s.status).map(s=>[s.status,s.color]),[['recognized','rgb(22, 101, 52)'],['unsupported','rgb(153, 27, 27)'],['ambiguous','rgb(133, 77, 14)']]);
      assert.ok(await evaluate(`[...document.querySelectorAll('.command-fragments button')].every(b=>b.tabIndex===0&&(!b.getAttribute('aria-controls')||!!document.getElementById(b.getAttribute('aria-controls'))))`),'keyboard focus and valid ARIA relationships');
    }
    assert.equal(await value('#prompt-editor'),original);
    assert.ok(await evaluate(`document.querySelector('#local-command-input').getAttribute('aria-describedby').includes('command-legend')&&document.querySelector('.command-highlights').getAttribute('aria-hidden')==='true'`));
  });
  await run('V02 reasons and supported explicit local correction; repeated source stays exact',async()=>{
    const text='Make shrit blue.  Make shrit blue!\n';await command(text);await click('[data-fragment-index="1"]');
    assert.ok(await evaluate(`document.querySelector('#command-clarification').textContent.includes('Неразпознат текст: shrit')`));
    const selector=await evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-testid="fragment-correction"]')];const n=buttons.findIndex(b=>b.textContent.includes('→ «shirt»'));if(n<0)throw Error('No supported shirt correction');buttons[n].id='chosen-correction';return '#chosen-correction';})()`);
    assert.equal(await value('#local-command-input'),text);assert.equal(await value('#prompt-editor'),original);
    // Native keyboard activation of the actual correction button.
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);await key('Enter','Enter',13);await settled();
    assert.equal(await value('#local-command-input'),'Make shrit blue.  Make shirt blue!\n');
    assert.equal(await value('#prompt-editor'),original);
    assert.equal(await evaluate(`document.querySelector('[data-testid="undo-local-edit"]').disabled`),true);
    assert.equal((await state()).start,text.lastIndexOf('shrit')+5);assert.equal((await state()).end,text.lastIndexOf('shrit')+5);
    assert.equal(await evaluate(`document.activeElement.id`),'local-command-input');
  });
  await run('V03 no unreliable corrections; conflict/missing/unknown reasons BG and EN',async()=>{
    for(const text of ['Add dragon','Make shirt red and blue','Add glasses. Remove glasses.','Make it blue','Make shrit bluu']){
      await command(text);await click('[data-fragment-index="0"]');
      assert.ok(await evaluate(`!!document.querySelector('[data-testid="no-reliable-correction"]')`));
      assert.equal(await evaluate(`document.querySelectorAll('[data-testid="fragment-correction"]').length`),0);
      assert.ok(await evaluate(`document.querySelector('#command-clarification li').textContent.length>0`));
      await input('[data-testid="editor-ui-language"]','en','change');
      assert.ok(await evaluate(`!/\u005bА-Яа-я\u005d/.test(document.querySelector('#command-clarification').textContent)`));
      await input('[data-testid="editor-ui-language"]','bg','change');
    }
  });
  await run('V04 edits discard stale correction and highlight before debounce; no injected HTML',async()=>{
    await command('Make shrit blue');await click('[data-fragment-index="0"]');
    await evaluate(`window.oldCorrection=document.querySelector('[data-testid="fragment-correction"]')`);
    await input('#local-command-input','Make shirt green');
    assert.equal(await evaluate(`document.querySelectorAll('[data-highlight-status="recognized"]').length`),0);
    assert.equal(await evaluate(`!!document.querySelector('#command-clarification')`),false);
    await evaluate(`window.oldCorrection.click()`);assert.equal(await value('#local-command-input'),'Make shirt green');await settled();
    const html='<img src=x onerror=alert(1)> Make shirt blue';await command(html);
    assert.equal(await evaluate(`document.querySelector('.command-highlights').textContent.slice(0,-1)`),html);
    assert.equal(await evaluate(`document.querySelectorAll('.command-highlights img,.command-highlights script').length`),0);
  });
  await run('V05 native cursor/selection/bulk paste-style input and keyboard Undo',async()=>{
    await command('Make shirt blue. Make shirt green');
    await evaluate(`(()=>{const e=document.querySelector('#local-command-input');e.focus();e.setSelectionRange(5,10);})()`);
    await send('Input.insertText',{text:'trousers'});const after=await state();
    assert.equal(after.value,'Make trousers blue. Make shirt green');assert.equal(after.start,13);await settled();
    assert.equal((await state()).start,13);assert.equal((await state()).end,13);
    await key('ArrowLeft','ArrowLeft',37,1);assert.equal((await state()).start,12);assert.equal((await state()).end,13);
    await key('z','KeyZ',90,2);await settled();assert.equal(await value('#local-command-input'),'Make shirt blue. Make shirt green');
    // Bulk insertion uses the browser editing path, without touching the user's OS clipboard.
    await evaluate(`(()=>{const e=document.querySelector('#local-command-input');e.setSelectionRange(0,e.value.length);})()`);
    const mixed='Добави green glasses\nMake shirt blue.\n';await send('Input.insertText',{text:mixed});await settled();assert.equal(await value('#local-command-input'),mixed);
    assert.equal(await evaluate(`document.querySelector('.command-highlights').textContent.slice(0,-1)`),mixed);
  });
  await run('V06 long text scroll synchronization and wide/narrow layout; keyboard fragment selection',async()=>{
    await command(Array.from({length:25},(_,i)=>i===24?'Make shrit blue.':'Make shirt blue.').join('\n'));
    const metrics=await evaluate(`(()=>{const e=document.querySelector('#local-command-input');e.scrollTop=e.scrollHeight;e.dispatchEvent(new Event('scroll'));return {scroll:e.scrollTop,line:getComputedStyle(e).lineHeight,overlay:getComputedStyle(document.querySelector('.command-highlights')).lineHeight};})()`);
    assert.ok(metrics.scroll>0);assert.equal(metrics.line,metrics.overlay);
    await until(()=>evaluate(`Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.command-highlights>div')).transform).m42+document.querySelector('#local-command-input').scrollTop)<1`),'overlay scroll offset');
    await evaluate(`document.querySelector('[data-fragment-index="24"]').focus()`);await key('Enter','Enter',13);
    assert.ok(await evaluate(`document.querySelector('#command-clarification').textContent.includes('shrit')`));
    assert.equal(await evaluate(`document.querySelector('[data-fragment-index="24"]').getAttribute('aria-expanded')`),'true');
    for(const [width,height]of [[1280,900],[360,640]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate(`document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`));
      assert.ok(await evaluate(`document.querySelector('#local-command-input').clientWidth===document.querySelector('.command-highlights').clientWidth`),'mirror and native scroll gutters have identical width');
      if(report){await mkdir(report,{recursive:true});await evaluate(`document.querySelector('[data-testid="local-editor"]').scrollIntoView()`);const shot=await send('Page.captureScreenshot',{format:'webp',quality:90});await writeFile(report+`/analysis-${width}.webp`,Buffer.from(shot.data,'base64'));}
    }
  });
  await run('V07 punctuation-only fallback and language switches retain source/proposal',async()=>{
    await command('!!!');assert.equal(await evaluate(`document.querySelector('[data-highlight-status="unsupported"]').textContent`),'!!!');assert.ok(await evaluate(`!!document.querySelector('nosia-prompt-editor [role="alert"]')`));
    const text='Направи ризата червена и панталона син';await command(text);
    for(const ui of ['en','bg'])for(const prompt of ['en','bg']){await input('[data-testid="editor-ui-language"]',ui,'change');await input('[data-testid="editor-prompt-language"]',prompt,'change');assert.equal(await value('#local-command-input'),text);assert.equal(await evaluate(`document.querySelector('[data-testid="apply-local-edit"]').disabled`),false);}
  });
  console.log(JSON.stringify({pass:results.every(r=>r.status==='PASS'),checks:results,externalRequestsBlocked:true,clipboard:'bulk browser insertion; OS clipboard untouched'},null,2));
  assert.ok(results.every(r=>r.status==='PASS'),'NOS-31 E2E failed');
}finally{await session.close();}
