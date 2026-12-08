// Shared production-DOM helpers. They never access Angular internals or make AI requests.
import assert from 'node:assert/strict';
export function editorDom({evaluate,until}) {
  const css=id=>`[data-testid="${id}"]`;
  const modal=()=>evaluate(`document.querySelector('#prompt-edit-dialog').matches(':modal')`);
  const click=selector=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||!e.getClientRects().length)throw Error('Missing/disabled/hidden button: '+${JSON.stringify(selector)});const d=document.querySelector('#prompt-edit-dialog');if(d?.open&&!d.contains(e))throw Error('Cannot interact with inert background');e.click();})()`);
  const value=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).value`);
  const enabled=id=>evaluate(`!document.querySelector(${JSON.stringify(css(id))}).disabled`);
  const open=async()=>{if(!await modal()){await click(css('open-prompt-editor'));await until(modal,'modal opened');}};
  const cancel=async()=>{if(await modal()){await click(css('cancel-prompt-editor'));await until(async()=>!await modal(),'modal cancelled');}};
  const input=async(selector,value,event='input')=>{
    if(selector==='#local-command-input'||selector.startsWith('[data-color-target=')||selector.startsWith('[data-missing-target='))await open();
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled||!e.getClientRects().length)throw Error('Missing/disabled/hidden input');const d=document.querySelector('#prompt-edit-dialog');if(d?.open&&!d.contains(e))throw Error('Cannot edit inert background');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(event)},{bubbles:true}));})()`);
  };
  const settled=()=>until(()=>evaluate(`!document.querySelector('[data-testid="analysis-waiting"]')&&document.querySelector('[data-testid="analysis-summary"]')?.dataset.analysisSource===document.querySelector('#local-command-input').value`),'analysis');
  const command=async text=>{await input('#local-command-input',text);await settled();};
  const language=async lang=>{await click(`[data-original-language="${lang}"]`);await until(()=>evaluate(`document.querySelector('#prompt-editor').readOnly===${lang==='bg'}`),'original preview language');};
  const preview=async lang=>{await open();await click(`[data-preview-language="${lang}"]`);await until(()=>evaluate(`document.querySelector('[data-testid="proposal-preview"]').lang===${JSON.stringify(lang)}`),'proposal preview language');return value(css('proposal-preview'));};
  const pair=async()=>{
    assert.equal(await modal(),false,'Read original language tabs only outside modal');
    const selected=await evaluate(`document.querySelector('[data-original-language][aria-pressed="true"]').dataset.originalLanguage`),texts={};
    for(const lang of ['bg','en']){await language(lang);texts[lang]=await value('#prompt-editor');}await language(selected);return texts;
  };
  const colors=()=>evaluate(`Object.fromEntries([...document.querySelectorAll('[data-color-target]')].map(e=>[e.dataset.colorTarget,{value:e.value,hex:document.querySelector('[data-color-hex="'+e.dataset.colorTarget+'"]').textContent.trim()}]))`);
  const apply=async()=>{assert.equal(await modal(),true);assert.equal(await enabled('apply-local-edit'),true);await click(css('apply-local-edit'));await until(async()=>!await modal(),'Apply closes modal');};
  const undo=async()=>{assert.equal(await modal(),false);await click(css('undo-main-edit'));await until(async()=>!await enabled('undo-main-edit'),'Undo consumed');};
  return{css,modal,click,value,enabled,open,cancel,input,settled,command,language,preview,pair,colors,apply,undo};
}
