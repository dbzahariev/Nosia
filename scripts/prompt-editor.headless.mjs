// Run after either production build. No upload, generation, external API or user browser.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {headlessSession} from './headless-session.mjs';
const session=await headlessSession();
const{send,evaluate,until,origin}=session;
const selector=id=>`[data-testid="${id}"]`;
const input=(css,value,event='input')=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(css)});if(!e)throw Error('Missing input: '+${JSON.stringify(css)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));return true;})()`);
const click=css=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(css)});if(!e||e.disabled)throw Error('Missing/disabled: '+${JSON.stringify(css)});e.click();return true;})()`);
const value=css=>evaluate(`document.querySelector(${JSON.stringify(css)}).value`);
const enabled=()=>evaluate(`!document.querySelector('${selector('apply-local-edit')}').disabled`);
const command=async text=>{await input('#local-command-input',text);await until(()=>evaluate(`!document.querySelector('nosia-prompt-editor').textContent.includes('500 ms')`),'debounce completed');};
try{
  await send('Page.navigate',{url:origin+'/Nosia/'});
  await until(()=>evaluate(`!!document.querySelector('${selector('editor-ui-language')}')`),'editor render');
  const version=JSON.parse(await readFile('package.json','utf8')).version;
  assert.equal(await evaluate('document.title'),'Nosia – v'+version);
  assert.ok(await evaluate(`document.querySelector('header').textContent.includes(${JSON.stringify('v'+version)})`));
  await input(selector('editor-ui-language'),'en','change');
  assert.equal(await value(selector('editor-prompt-language')),'bg');
  await until(()=>evaluate(`document.querySelector('${selector('apply-local-edit')}').textContent==='Apply changes'`),'separate UI language');
  assert.ok(await evaluate(`document.querySelector('header').textContent.includes('ПРЕГЛЕД')`));
  await input(selector('editor-prompt-language'),'en','change');
  await until(()=>evaluate(`!document.querySelector('#prompt-editor').readOnly`),'English preview');
  const original=await value('#prompt-editor');
  await input('#prompt-editor',original+'\n\nKeep the smile.');
  const before=await value('#prompt-editor');
  await command('Make shirt #212A18. Remove glasses.');await until(enabled,'ready proposal');
  assert.equal(await value('#prompt-editor'),before);
  assert.ok((await value(selector('proposal-en'))).includes('very dark olive green, almost black'));
  await click(selector('apply-local-edit'));await until(()=>evaluate(`document.querySelector('[data-color-target="shirt"]').value==='#212a18'`),'color synchronization');
  const applied=await value('#prompt-editor');assert.ok(applied.endsWith('Keep the smile.'));assert.ok(applied.includes('Completely remove the glasses'));
  await input(selector('editor-prompt-language'),'bg','change');await until(()=>evaluate(`document.querySelector('#prompt-editor').readOnly`),'BG preview');
  assert.ok((await value('#prompt-editor')).includes('#212A18'));assert.equal(await value(selector('editor-ui-language')),'en');
  await click(selector('undo-local-edit'));await input(selector('editor-prompt-language'),'en','change');await until(async()=>await value('#prompt-editor')===before,'Undo paired texts');
  assert.equal(await evaluate(`document.querySelector('${selector('undo-local-edit')}').disabled`),true);
  await command('Add glasses. Remove glasses.');assert.equal(await enabled(),false);assert.equal(await value('#prompt-editor'),before);
  await command('Make shirt blue. Fly to Mars.');assert.equal(await enabled(),false);
  await click(selector('partial-confirm'));await until(enabled,'explicit partial consent');await click(selector('apply-local-edit'));await until(()=>evaluate(`document.querySelector('[data-color-target="shirt"]').value==='#0000ff'`),'partial apply');
  await click(selector('undo-local-edit'));await until(async()=>await value('#prompt-editor')===before,'partial Undo');
  await command('Make kalpak blue');assert.equal(await enabled(),false);
  await input('[data-missing-target="kalpak"]','skip','change');await until(enabled,'missing skip');await click(selector('apply-local-edit'));assert.equal(await value('#prompt-editor'),before);
  await command('Make kalpak blue');await input('[data-missing-target="kalpak"]','add','change');await until(enabled,'missing add');await click(selector('apply-local-edit'));await until(()=>evaluate(`!!document.querySelector('[data-color-target="kalpak"]')`),'new color control');
  const added=await value('#prompt-editor');await command('Make kalpak blue');await until(enabled,'repeat proposal');await click(selector('apply-local-edit'));assert.equal(await value('#prompt-editor'),added);
  await input('[data-color-target="shirt"]','#123456');await until(enabled,'color control proposal');assert.equal(await value('#prompt-editor'),added);await click(selector('apply-local-edit'));await until(()=>evaluate(`document.querySelector('#prompt-editor').value.includes('#123456')`),'reverse color synchronization');
  await command('Make shirt green');await until(enabled,'proposal before manual change');await input('#prompt-editor',(await value('#prompt-editor'))+'\nManual note.');await until(async()=>!await enabled(),'manual edit invalidates proposal');
  for(const [width,height]of [[1280,900],[360,640]]){await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});assert.ok(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),'no horizontal overflow');}
  console.log(JSON.stringify({pass:true,version,checks:['independent UI/prompt languages','header/title','preview before Apply','paired BG/EN','manual preservation','exact HEX','remove glasses','Undo','conflict blocking','partial confirmation','missing add/skip','idempotence','reverse color sync','stale proposal','desktop/mobile'],externalRequestsBlocked:true,ownedProcessesClosedInFinally:true}));
}finally{await session.close();}
