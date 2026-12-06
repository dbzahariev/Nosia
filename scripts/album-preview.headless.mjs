// Run after npm run build. Uses installed Edge/Chrome and a private temporary profile.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve('dist/nosia/browser');
const reviewOnly = process.argv.includes('--reuse-review');
const withoutBgOnly = process.argv.includes('--without-bg-only');
const server = createServer(async (req, res) => {
  if (req.url === '/seed') { res.end('<!doctype html><title>Isolated album test</title>'); return; }
  const file = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/Nosia\//, '');
  const resolved = path.resolve(root, file || 'index.html');
  if (!resolved.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(resolved);
    res.setHeader('Content-Type', ({ '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.png':'image/png', '.json':'application/json' })[path.extname(resolved)] || 'application/octet-stream');
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(path.join(tmpdir(), 'nosia-NOS20-headless-'));
const browser = spawn(process.env.NOSIA_HEADLESS_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
  '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank'
], { windowsHide: true, stdio: 'ignore' });
let socket, send;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, description) {
  for (let i=0;i<200;i++) { const result = await fn(); if(result) return result; await sleep(50); }
  throw new Error('Timed out: '+description);
}
try {
  const port = await until(async()=>{try{return (await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}catch{return false;}},'private headless browser');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, {signal:AbortSignal.timeout(10000)})).json();
  socket = new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let next=0; const pending=new Map();
  socket.onmessage=event=>{const message=JSON.parse(event.data);const item=pending.get(message.id);if(item){pending.delete(message.id);message.error?item.reject(new Error(JSON.stringify(message.error))):item.resolve(message.result);}};
  send=(method,params={})=>new Promise((resolve,reject)=>{const id=++next;const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method));},10000);pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});socket.send(JSON.stringify({id,method,params}));});
  const evaluate = async expression => {
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});
    if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Network.enable');
  await send('Network.setBlockedURLs',{urls:['https://*','*/api/*']});
  await send('Page.navigate',{url:origin+'/seed'});
  await until(()=>evaluate('location.pathname === "/seed"'),'seed origin');
  await evaluate(`(async()=>{
    const canvas=document.createElement('canvas');canvas.width=600;canvas.height=900;
    canvas.getContext('2d').fillRect(0,0,600,900);
    const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    canvas.getContext('2d').fillStyle='red';canvas.getContext('2d').fillRect(0,0,600,900);
    const original=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('nosia-album',3);r.onupgradeneeded=()=>{
      r.result.createObjectStore('images',{keyPath:'id'}).createIndex('nameKey','nameKey',{unique:true});
      r.result.createObjectStore('originals',{keyPath:'id'});r.result.createObjectStore('meta',{keyPath:'key'});
    };r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    await new Promise((resolve,reject)=>{const tx=db.transaction(['images','originals','meta'],'readwrite');
      tx.objectStore('originals').put({id:'shared',image:original,name:'original.png',mimeType:'image/png'});
      for(const [number,name] of [[1,'Първи запис'],[2,'Втори запис']])tx.objectStore('images').put({
        id:'record-'+number,number,name,nameKey:name.toLowerCase(),image,mimeType:'image/png',originalId:'shared',
        generatedAt:'2026-12-05T10:00:00Z',pose:'templates/pose-01.png',colorHex:'#FF0000',style:'preserve',
        glasses:{mode:'auto',detected:'uncertain'},prompt:'Long saved English prompt. '.repeat(300)+'X'.repeat(2000),appVersion:'0.14.2',seed:'42',
        ...(number===1||${reviewOnly}?{colorHex:'#123456',prompt:'Make shirt #123456. Make trousers #654321.',...(number===1?{promptBg:'Промени ризата в #123456. Промени панталона в #654321.'}:{}),editorColors:{shirt:'#123456',trousers:'#654321'}}:{})});
      tx.objectStore('meta').put({key:'sequence',value:2});tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });db.close();return true;
  })()`);
  await send('Page.navigate',{url:origin+'/Nosia/'});
  await until(()=>evaluate('document.querySelectorAll("nosia-album article").length===2'),'album render');
  const expectedVersion = JSON.parse(await readFile('package.json','utf8')).version;
  assert.equal(await evaluate('document.title'), 'Nosia – v' + expectedVersion);
  assert.ok(await evaluate(`document.querySelector('app-root').textContent.includes(${JSON.stringify('v'+expectedVersion+' · ПРЕГЛЕД')})`));
  const click = text => evaluate(`(()=>{const root=document.querySelector('dialog[open]')||document.querySelector('nosia-album');const button=[...root.querySelectorAll('button,a')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!button)throw Error('Missing button');button.click();return true;})()`);
  const open = async()=>{await evaluate(`document.querySelector('nosia-album article button').click()`);await until(()=>evaluate('!!document.querySelector("dialog[open] img")'),'result preview');};
  const original = async()=>{await click('Преглед на оригинала');await until(()=>evaluate('!!document.querySelector("dialog[open] details")'),'original preview');};
  const state = ()=>evaluate(`(()=>{const d=document.querySelector('dialog');return{open:d.open,original:!!d.querySelector('details'),title:d.getAttribute('aria-label')};})()`);
  const before = await evaluate(`(async()=>{const r=await new Promise(resolve=>{const q=indexedDB.open('nosia-album',3);q.onsuccess=()=>resolve(q.result)});const records=await new Promise(resolve=>{const q=r.transaction('images').objectStore('images').getAll();q.onsuccess=()=>resolve(q.result)});r.close();return records.map(({image,...record})=>record);})()`);
  const results=[];
  if(reviewOnly) {
    // Expose the shared color control through normal UI, then choose a conflicting setting.
    await evaluate(`document.querySelectorAll('nosia-album article')[1].querySelector('button').click()`);
    await until(()=>evaluate(`!!document.querySelector('dialog[open] img')`),'review setup preview');
    await click('Възстанови промпта и настройките');
    await until(()=>evaluate(`!!document.querySelector('input[aria-label="Характерен цвят"]')`),'review setup shared control');
    await evaluate(`(()=>{const e=document.querySelector('input[aria-label="Характерен цвят"]');e.value='#abcdef';e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until(()=>evaluate(`document.querySelector('[data-color-target="trousers"]').value==='#abcdef'`),'conflicting current setting');
    for(const [index,hasBg] of (withoutBgOnly?[[0,false]]:[[1,true],[0,false]])) {
      const shared=await evaluate(`document.querySelector('input[aria-label="Характерен цвят"]').value`);
      await evaluate(`document.querySelectorAll('nosia-album article')[${index}].querySelector('button').click()`);
      await until(()=>evaluate(`!!document.querySelector('dialog[open] img')`),'review preview');
      await click('Използвай промпта с текущите настройки');
      await until(()=>evaluate(`!!document.querySelector('#prompt-editor')`),'review editor');
      await evaluate(`(()=>{const e=document.querySelector('[data-testid="editor-prompt-language"]');e.value='en';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      const text='Make shirt #123456. Make trousers #654321.';
      await until(()=>evaluate(`document.querySelector('#prompt-editor').value===${JSON.stringify(text)}`),'review exact retained EN');
      assert.equal(await evaluate(`document.querySelector('input[aria-label="Характерен цвят"]').value`),shared);
      for(const [target,hex] of [['shirt','#123456'],['trousers','#654321']])assert.equal(await evaluate(`document.querySelector('[data-color-target="${target}"]').value`),hex);
      assert.ok(await evaluate(`document.querySelector('app-root').textContent.includes('Запазените цветове в промпта се различават от текущите настройки')`));
      if(!hasBg)assert.ok(await evaluate(`document.querySelector('app-root').textContent.includes('Липсва запазен BG контекст')`));
      await evaluate(`(()=>{const e=document.querySelector('#local-command-input');e.value=${JSON.stringify(hasBg?'Make shirt #ABCDEF':'Add blue ornaments')};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await until(()=>evaluate(`!document.querySelector('[data-testid="apply-local-edit"]').disabled`),'review Apply enabled');
      await evaluate(`document.querySelector('[data-testid="apply-local-edit"]').click()`);
      await until(()=>evaluate(`document.querySelector('#prompt-editor').value!==${JSON.stringify(text)}&&!document.querySelector('[data-testid="undo-local-edit"]').disabled`),'review Apply');
      await evaluate(`document.querySelector('[data-testid="undo-local-edit"]').click()`);
      await until(()=>evaluate(`document.querySelector('#prompt-editor').value===${JSON.stringify(text)}`),'review Undo');
      assert.equal(await evaluate(`document.querySelector('input[aria-label="Характерен цвят"]').value`),shared);
      assert.equal(await evaluate(`document.querySelector('[data-color-target="trousers"]').value`),'#654321');
      assert.ok(await evaluate(`document.querySelector('app-root').textContent.includes('Запазените цветове в промпта се различават от текущите настройки')`));
      await evaluate(`(()=>{const e=document.querySelector('[data-testid="editor-prompt-language"]');e.value='bg';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await until(()=>evaluate(`document.querySelector('#prompt-editor').value===${JSON.stringify(hasBg?'Промени ризата в #123456. Промени панталона в #654321.':'')}`),'review exact BG context');
      results.push({scenario:'refused adaptation, retained colors, explicit conflict, Apply/Undo',hasBg,status:'PASS'});
    }
    const unchanged=await evaluate(`(async()=>{const db=await new Promise(resolve=>{const q=indexedDB.open('nosia-album',3);q.onsuccess=()=>resolve(q.result)});const records=await new Promise(resolve=>{const q=db.transaction('images').objectStore('images').getAll();q.onsuccess=()=>resolve(q.result)});db.close();return records.map(({image,...record})=>record);})()`);
    assert.deepEqual(unchanged,before);
    console.log(JSON.stringify({pass:true,checks:results,originalsUnchanged:true,aiRequests:'blocked',qaBrowserUntouched:true}));
  } else {
  for(const [width,height] of [[1280,900],[360,640]]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await open(); const title=(await state()).title;
    for(const mode of ['result','original']) {
      if(mode==='original')await original();
      await until(()=>evaluate('document.querySelector("dialog[open] img").naturalWidth===600'),'image decode');
      const layout=await evaluate(`(()=>{const d=document.querySelector('dialog'),r=d.getBoundingClientRect(),img=d.querySelector('img'),i=img.getBoundingClientRect(),pre=d.querySelector('pre');return{
        left:r.left,top:r.top,width:r.width,height:r.height,centerX:r.left+r.width/2,centerY:r.top+r.height/2,viewportWidth:document.documentElement.clientWidth,viewportHeight:document.documentElement.clientHeight,
        scrollWidth:d.scrollWidth,clientWidth:d.clientWidth,scrollable:d.scrollHeight>d.clientHeight,
        imageWidth:i.width,imageHeight:i.height,naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,
        promptScrollable:pre.scrollHeight>pre.clientHeight,wrap:getComputedStyle(d.querySelector('.preview-actions')).flexWrap,
        gap:getComputedStyle(d.querySelector('.preview-actions')).gap};})()`);
      assert.ok(layout.width<=width-30 && layout.height<=height-30);assert.ok(Math.abs(layout.centerX-layout.viewportWidth/2)<2,JSON.stringify(layout));assert.ok(Math.abs(layout.centerY-layout.viewportHeight/2)<2,JSON.stringify(layout));
      assert.ok(layout.scrollWidth<=layout.clientWidth+1);assert.ok(layout.imageHeight<=height*.42+1);
      assert.ok(Math.abs(layout.imageWidth/layout.imageHeight-2/3)<.01);assert.equal(layout.wrap,'wrap');assert.equal(layout.gap,'12px');assert.ok(layout.promptScrollable);
      assert.equal(await evaluate(`(()=>{const d=document.querySelector('dialog');return [...d.querySelectorAll('button,a')].every(button=>{button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect(),v=d.getBoundingClientRect();return r.top>=v.top&&r.bottom<=v.bottom&&r.left>=v.left&&r.right<=v.right;});})()`),true,'All preview controls can be scrolled into view');
      if(width===360)assert.ok(await evaluate(`new Set([...document.querySelector('dialog .preview-actions').children].map(e=>Math.round(e.getBoundingClientRect().top))).size>1`),'Buttons wrap at narrow viewport');
      const download=await evaluate(`(async()=>{const a=document.querySelector('dialog[open] a[download]');const bytes=await(await fetch(a.href)).arrayBuffer();const db=await new Promise(resolve=>{const q=indexedDB.open('nosia-album',3);q.onsuccess=()=>resolve(q.result)});const record=await new Promise(resolve=>{const q=db.transaction('${mode==='original'?'originals':'images'}').objectStore('${mode==='original'?'originals':'images'}').get('${mode==='original'?'shared':'record-2'}');q.onsuccess=()=>resolve(q.result)});db.close();const source=await record.image.arrayBuffer();return{name:a.download,length:bytes.byteLength,same:bytes.byteLength===source.byteLength&&new Uint8Array(bytes).every((v,i)=>v===new Uint8Array(source)[i])};})()`);
      assert.ok(download.same);assert.ok(download.length>0);assert.equal(download.name,mode==='original'?'original.png':title+'.png');
      // Observe default action without actually writing a download to the user's computer.
      assert.equal(await evaluate(`(()=>{const a=document.querySelector('dialog[open] a[download]');let preserved;const observe=e=>{preserved=!e.defaultPrevented;e.preventDefault()};document.addEventListener('click',observe,{once:true});a.click();return preserved;})()`),true);
      assert.equal((await state()).open,true);
      await evaluate(`(()=>{const d=document.querySelector('dialog'),pre=d.querySelector('pre');pre.scrollIntoView();pre.scrollTop=pre.scrollHeight;return true;})()`);
      results.push({width,height,mode,layout,download});
      if(mode==='original')await click('Към резултата');
    }
    for(const action of ['x','escape','backdrop']) {
      await original();
      if(action==='x')await click('× Затвори');
      if(action==='escape')await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      if(action==='backdrop'){await send('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:1,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:1,button:'left',clickCount:1});}
      await until(async()=>{const s=await state();return s.open&&!s.original&&s.title===title;},action+' returns to same result');
    }
    await click('× Затвори');await until(async()=>!(await state()).open,'result X closes to album');
    for(const action of ['escape','backdrop']){
      await open();
      if(action==='escape')await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      else {await send('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:1,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:1,button:'left',clickCount:1});}
      await until(async()=>!(await state()).open,'result '+action+' closes to album');
    }
  }
  const after=await evaluate(`(async()=>{const db=await new Promise(resolve=>{const q=indexedDB.open('nosia-album',3);q.onsuccess=()=>resolve(q.result)});const values=await new Promise(resolve=>{const q=db.transaction('images').objectStore('images').getAll();q.onsuccess=()=>resolve(q.result)});db.close();return values.map(({image,...record})=>record);})()`);
  assert.deepEqual(after,before);
  const albumChecks=[];
  await open();
  assert.ok(await evaluate(`document.querySelector('dialog[open]').textContent.includes('Липсва запазен BG контекст')`));
  await click('Възстанови промпта и настройките');
  await until(()=>evaluate(`!!document.querySelector('#prompt-editor')`),'legacy prompt restore');
  assert.equal(await evaluate(`document.querySelector('#prompt-editor').value`),'');
  assert.ok(await evaluate(`document.querySelector('app-root').textContent.includes('Липсва запазен BG контекст')`));
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="editor-prompt-language"]');e.value='en';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(()=>evaluate(`document.querySelector('#prompt-editor').value.startsWith('Long saved English prompt.')`),'exact legacy EN');
  albumChecks.push({scenario:'legacy EN, missing BG, no automatic translation',status:'PASS'});
  await evaluate(`document.querySelectorAll('nosia-album article')[1].querySelector('button').click()`);
  await until(()=>evaluate(`!!document.querySelector('dialog[open] img')`),'paired preview');
  assert.ok(await evaluate(`document.querySelector('dialog[open]').textContent.includes('Запазен BG контекст')`));
  await click('Възстанови промпта и настройките');
  await until(()=>evaluate(`document.querySelector('#prompt-editor').value==='Make shirt #123456. Make trousers #654321.'`),'paired exact EN restore');
  assert.equal(await evaluate(`document.querySelector('[data-testid="editor-prompt-language"]').value`),'en');
  assert.equal(await evaluate(`document.querySelector('[data-color-target="trousers"]').value`),'#654321');
  await evaluate(`(()=>{const e=document.querySelector('#local-command-input');e.value='Make shirt #ABCDEF';e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await until(()=>evaluate(`!document.querySelector('[data-testid="apply-local-edit"]').disabled`),'restored local proposal');
  await evaluate(`document.querySelector('[data-testid="apply-local-edit"]').click()`);
  await until(()=>evaluate(`document.querySelector('#prompt-editor').value!=='Make shirt #123456. Make trousers #654321.'&&document.querySelector('[data-testid="undo-local-edit"]').disabled===false`),'restored Apply');
  assert.equal(await evaluate(`document.querySelector('[data-color-target="shirt"]').value`),'#abcdef');
  assert.ok(await evaluate(`document.querySelector('#prompt-editor').value.includes('#654321')`));
  await evaluate(`document.querySelector('[data-testid="undo-local-edit"]').click()`);
  await until(()=>evaluate(`document.querySelector('#prompt-editor').value==='Make shirt #123456. Make trousers #654321.'`),'restored Undo');
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="editor-prompt-language"]');e.value='bg';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await until(()=>evaluate(`document.querySelector('#prompt-editor').value==='Промени ризата в #123456. Промени панталона в #654321.'`),'exact BG context');
  const unchanged=await evaluate(`(async()=>{const db=await new Promise(resolve=>{const q=indexedDB.open('nosia-album',3);q.onsuccess=()=>resolve(q.result)});const values=await new Promise(resolve=>{const q=db.transaction('images').objectStore('images').getAll();q.onsuccess=()=>resolve(q.result)});db.close();return values.map(({image,...record})=>record);})()`);
  assert.deepEqual(unchanged,before);
  albumChecks.push({scenario:'paired restore, independent colors/language, Apply/Undo, immutable originals',status:'PASS'});
  console.log(JSON.stringify({pass:true,checks:results,albumChecks,profile,qaBrowserUntouched:true,aiRequests:'blocked'}));
  }
} finally {
  if(send)await Promise.race([send('Browser.close').catch(()=>{}),sleep(1000)]);
  socket?.close();browser.kill();server.close();
}
