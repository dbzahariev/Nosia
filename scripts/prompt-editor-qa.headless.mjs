// NOS-30 manual QA regressions. Real production DOM, private headless profile, no AI requests.
import assert from 'node:assert/strict';
import {headlessSession} from './headless-session.mjs';
import {editorDom} from './prompt-editor-dom.mjs';
const session=await headlessSession(),{send,evaluate,until,origin}=session;
const results=[];
let navigations=0;
const {input,click,value:read,command,settled,language,enabled:buttonEnabled}=editorDom(session);
const enabled=()=>buttonEnabled('apply-local-edit');
const reset=async()=>{
  const search='?qa='+ ++navigations;
  await send('Page.navigate',{url:origin+'/Nosia/'+search});await until(()=>evaluate(`location.search===${JSON.stringify(search)}&&!!document.querySelector('[data-testid="open-prompt-editor"]')`),'fresh editor');
  await language('en');
  await until(()=>evaluate(`!document.querySelector('#prompt-editor').readOnly`),'EN preview');
};
const check=(name,actual,expected)=>{results.push({name,pass:JSON.stringify(actual)===JSON.stringify(expected),actual,expected});};
const color=target=>read(`[data-color-target="${target}"]`);
const label=target=>evaluate(`document.querySelector('[data-color-hex="${target}"]').textContent.trim()`);
try{
  await reset();const original=await read('#prompt-editor');
  await command('Направи ризата червена и панталона син');check('QA-01 shared-verb Apply enabled',await enabled(),true);
  check('QA-01 original unchanged before Apply',await read('#prompt-editor')===original,true);
  if(await enabled()){
    check('QA-01 draft fields before Apply',[await color('shirt'),await color('trousers')],['#ff0000','#0000ff']);
    await click('[data-testid="apply-local-edit"]');await until(async()=>{const text=await read('#prompt-editor');return text.includes('#FF0000')&&text.includes('#0000FF');},'applied red shirt/blue trousers');
    check('QA-01 actual color fields',[await color('shirt'),await color('trousers')],['#ff0000','#0000ff']);
    check('QA-01 actual HEX labels',[await label('shirt'),await label('trousers')],['#FF0000','#0000FF']);
    check('QA-02 Undo enabled',await evaluate(`!document.querySelector('[data-testid="undo-main-edit"]').disabled`),true);
    await click('[data-testid="undo-main-edit"]');await until(async()=>await read('#prompt-editor')===original,'Undo');
    check('QA-02 original and automatic state restored',await evaluate(`!document.querySelector('input[aria-label="Характерен цвят"]')`),true);
  }else results.push({name:'QA-02 depends on successful QA-01 Apply',pass:false,blockedBy:'QA-01'});
  await reset();const before=await read('#prompt-editor'),initialColor=await color('shirt');
  await input('[data-color-target="shirt"]','#123456');await settled();
  check('QA-06 selected input matches proposal',await color('shirt'),'#123456');check('QA-06 displayed HEX matches proposal',await label('shirt'),'#123456');
  check('QA-06 proposal changed but original untouched',(await color('shirt'))==='#123456'&&await read('#prompt-editor')===before,true);
  await click('[data-testid="apply-local-edit"]');await until(async()=>await read('#prompt-editor')!==before,'apply color');
  check('QA-06 applied prompt contains exact HEX',(await read('#prompt-editor')).includes('#123456'),true);
  check('QA-06 applied individual field/HEX',[await color('shirt'),await label('shirt')],['#123456','#123456']);
  await input('input[aria-label="Характерен цвят"]','#654321');await until(async()=>await color('trousers')==='#654321','shared color');
  check('QA-06 shared control synchronizes fields/labels',[await color('shirt'),await color('trousers'),await label('shirt'),await label('trousers')],['#654321','#654321','#654321','#654321']);
  check('QA-06 shared prompt matches fields',(await read('#prompt-editor')).includes('#654321'),true);
  const shared=await read('#prompt-editor');await input('[data-color-target="shirt"]','#123456');await settled();await input('[data-color-target="trousers"]','#abcdef');await settled();
  check('QA-06 multiple draft controls/HEX',[await color('shirt'),await color('trousers'),await label('shirt'),await label('trousers')],['#123456','#abcdef','#123456','#ABCDEF']);
  check('QA-06 multiple draft proposal and committed state',(await color('trousers'))==='#abcdef'&&await read('#prompt-editor')===shared,true);
  await click('[data-testid="apply-local-edit"]');await until(async()=>(await read('#prompt-editor')).includes('#ABCDEF'),'apply multiple colors');
  await click('[data-testid="undo-main-edit"]');await until(async()=>await read('#prompt-editor')===shared,'multiple colors Undo');
  check('QA-06 multiple colors Undo restores fields',[await color('shirt'),await color('trousers')],['#654321','#654321']);
  await input('[data-color-target="shirt"]','#123456');await settled();await command('Make shirt red and blue');
  check('QA-06 invalid edit resets draft input/HEX',[await color('shirt'),await label('shirt')],['#654321','#654321']);
  await reset();await input('[data-color-target="shirt"]','#123456');await settled();await click('[data-testid="apply-local-edit"]');
  await until(async()=>await color('shirt')==='#123456','individual apply');await click('[data-testid="undo-main-edit"]');
  await until(async()=>await color('shirt')===initialColor,'individual Undo');check('QA-06 Undo restores fields/label',await label('shirt'),initialColor.toUpperCase());
  for(const [width,height]of [[1280,900],[360,640]]){await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});check(`layout ${width}`,await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'),true);}
  console.log(JSON.stringify({pass:results.every(result=>result.pass),checks:results,externalRequestsBlocked:true},null,2));
  assert.ok(results.every(result=>result.pass),'NOS-30 manual QA regressions failed; see recorded checks');
}finally{await session.close();}
