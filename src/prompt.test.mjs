import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { loadTypeScript } from '../scripts/load-typescript.mjs';
import { fileURLToPath } from 'node:url';
const { describeColor } = loadTypeScript(fileURLToPath(new URL('./color-description.ts', import.meta.url)));
const dictionaryEngine = loadTypeScript(fileURLToPath(new URL('./command-analysis/dictionary.ts', import.meta.url)));
const editorEngine = loadTypeScript(fileURLToPath(new URL('./prompt-editor/editor.ts', import.meta.url)));

const source = await readFile(new URL('./main.ts', import.meta.url), 'utf8');
const editorComponentSource = await readFile(new URL('./prompt-editor/prompt-editor.component.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
const app = tree.statements.find(node => ts.isClassDeclaration(node) && node.name.text === 'App');
// Execute the actual component methods without bootstrapping Angular, loading models,
// or making network requests. No production prompt logic is duplicated here.
const methods = app.members.filter(node => (ts.isMethodDeclaration(node) &&
  ['openPromptEditor','closePromptEditor','cancelPromptEditor','loadDictionary', 'defaultPrompt', 'glassesInstruction', 'englishPrompt', 'colorInfo', 'setRenderMode', 'generateCloud', 'cloudReference', 'adminRequest', 'resetPrompt', 'setColor', 'reuseAlbumSettings', 'reuseAlbumPrompt', 'albumPromptTemplate', 'reuseAlbumOriginal', 'choose', 'analyze', 'analyzeGlasses', 'bgPrompt', 'commitEditor', 'editorControl', 'setGlassesMode', 'copyPrompt', 'editorSnapshot', 'restoreEditorSnapshot'].includes(node.name.getText(tree))) ||
  (ts.isPropertyDeclaration(node) && ['promptEditorOpener','commandDictionary','dictionaryIndex','dictionaryMessage','dictionaryBusy','dictionaryRepository','dictionaryAbort','dictionaryDestroyed','dictionaryReloadQueued','interfaceLanguage','promptBgEdit','editorOwned','editorStyle','editorColor','editorDocument','editorUndoState'].includes(node.name.getText(tree))));
const js = ts.transpileModule(`class PromptApp { ${methods.map(node => node.getText(tree)).join('\n')} }`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText;
const signal = initial => {
  let value = initial;
  const read = () => value;
  read.set = next => { value = next; };
  return read;
};
function fixture(globals = {}) {
  const App = vm.runInNewContext(js + '\nPromptApp;', {
    FormData, Blob, Date, Error, crypto, queueMicrotask, performance, describeColor, signal, computed: fn => fn, ...editorEngine, ...dictionaryEngine,
    document: { getElementById: () => null }, confirm: () => true,
    fetch() { throw new Error('Unmocked network request forbidden'); },
    ...globals
  });
  return Object.assign(new App(), {
    version: '0.14.2', album: { add: async () => {} }, albumSaveFailed: signal(false),
    color: signal('#273731'), renderMode: signal('preserve'),
    glassesMode: signal('auto'), glassesStatus: signal('uncertain'),
    promptEdit: signal(null), promptStatus: signal(''), promptLang: signal('bg'), promptOpen: signal(false),
    reusingSettings: signal(false), reuseWarning: signal(false), albumPromptWarnings: signal([]), reuseBaseline: null,
    poses: ['templates/pose-01.png'], selectedPose: signal('templates/pose-01.png'), selectTemplate(pose) { this.templateUrl.set(pose); },
    preview: signal('original-fixture'), templateUrl: signal('templates/pose-01.png'),
    processing: signal(false), cloudError: signal(''), resultUrl: signal(''),
    cloudSeed: signal(''), elapsed: signal(0), stage: signal(''),
    originalReuseSequence: 0, pending: 1, templateToken: 1, localCloud: true
  });
}

test('NOS-34 runtime reads DEV through proxy and PROD through public Worker; failure keeps validated cache and prompt language',async()=>{
  const cached=new Map(),storage={getItem:key=>cached.get(key)??null,setItem:(key,value)=>cached.set(key,value)};
  const dictionary={...structuredClone(dictionaryEngine.fallbackDictionary),revision:'7'};
  dictionary.entries.push({id:'dragon',category:'accessory',bg:'дракон',en:'dragon',aliases:{bg:['дракон'],en:['dragon']}});
  for(const dev of [true,false]){
    let failed=false;const requests=[];
    const a=fixture({Headers,AbortController,setTimeout,clearTimeout,localStorage:storage,fetch:async(url,options)=>{
      requests.push({url,...options});if(failed)throw Error('Network unavailable');return Response.json(dictionary);
    }});
    a.devAdmin=dev;a.promptLang.set('en');
    const before={en:a.englishPrompt(),bg:a.bgPrompt()};await a.loadDictionary();
    assert.equal(requests[0].url,dev?'/api/nosia/admin/dictionary/read':'https://nosia.dbzahariev.workers.dev/api/nosia/dictionary');
    assert.equal(requests[0].headers.get('X-Nosia-Local'),dev?'1':null);assert.equal(requests[0].headers.get('Authorization'),null);
    assert.equal(a.commandDictionary().revision,'7');assert.ok(a.dictionaryIndex().byId.has('dragon'));assert.equal(a.dictionaryBusy(),false);
    failed=true;await a.loadDictionary();assert.equal(a.commandDictionary().revision,'7');assert.match(a.dictionaryMessage(),/последният валиден/);
    assert.equal(a.promptLang(),'en');assert.deepEqual({en:a.englishPrompt(),bg:a.bgPrompt()},before);
  }
  assert.equal(cached.size,2);
  assert.ok([...cached.keys()].every(key=>key.startsWith('nosia-command-dictionary-d1-v1-')));
});

test('NOS-34 missing Worker and invalid cache retain built-in dictionary with a Bulgarian warning',async()=>{
  const a=fixture({Headers,AbortController,setTimeout,clearTimeout,localStorage:{getItem:()=>'{invalid',setItem(){throw Error('quota');}},fetch:async()=>Response.json({invalid:true})});
  a.devAdmin=false;await a.loadDictionary();assert.equal(a.commandDictionary().revision,dictionaryEngine.fallbackDictionary.revision);
  assert.match(a.dictionaryMessage(),/вграден речник/);assert.equal(a.dictionaryBusy(),false);
});

test('NOS-34 a timed-out refresh still reports fallback in Bulgarian',async()=>{
  const a=fixture({Headers,AbortController,setTimeout:callback=>{callback();return 1;},clearTimeout(){},localStorage:{getItem:()=>null,setItem(){}},
    fetch:async(_url,options)=>{assert.equal(options.signal.aborted,true);throw Error('Timeout');}});
  a.devAdmin=false;await a.loadDictionary();assert.match(a.dictionaryMessage(),/Облачният речник е недостъпен/);
  assert.equal(a.commandDictionary().revision,dictionaryEngine.fallbackDictionary.revision);assert.equal(a.dictionaryBusy(),false);
});

test('NOS-35 native modal opens once, cancels without mutation and restores opener focus',()=>{
  let opened=0,closed=0,focused=0,started=0,discarded=0,prevented=0;
  const dialog={open:false,showModal(){this.open=true;opened++;},close(){this.open=false;closed++;}};
  const a=fixture({document:{getElementById:id=>id==='prompt-edit-dialog'?dialog:null}});
  const button={isConnected:true,focus(options){assert.equal(options.preventScroll,true);focused++;}};
  const editor={beginPreview(){started++;},discard(){discarded++;}};
  const before={bg:a.bgPrompt(),en:a.englishPrompt(),color:a.color(),lang:a.promptLang()};
  a.openPromptEditor(button,editor);a.openPromptEditor(button,editor);assert.equal(opened,1);assert.equal(started,1);
  a.cancelPromptEditor({preventDefault(){prevented++;}},editor);assert.equal(prevented,1);assert.equal(closed,1);assert.equal(focused,1);assert.equal(discarded,1);
  assert.deepEqual({bg:a.bgPrompt(),en:a.englishPrompt(),color:a.color(),lang:a.promptLang()},before);
  a.processing.set(true);a.openPromptEditor(button,editor);assert.equal(opened,1);
});

test('NOS-35 editor is contained in an accessible native dialog and Undo remains outside it',()=>{
  const start=source.indexOf('<dialog id="prompt-edit-dialog"'),end=source.indexOf('</dialog>',start);
  const editor=source.indexOf('<nosia-prompt-editor');assert.ok(start<editor&&editor<end);
  assert.equal(source.match(/<nosia-prompt-editor/g).length,1);
  assert.ok(source.indexOf('data-testid="undo-main-edit"')<start);
  assert.match(source,/aria-haspopup="dialog"/);assert.match(source,/\(cancel\)="cancelPromptEditor/);
  assert.match(source,/\(applied\)="promptStatus\.set\('Промените са приложени\.'/);
  assert.doesNotMatch(editorComponentSource,/data-testid="proposal-preview"|data-preview-language|data-testid="undo-local-edit"/);
  assert.doesNotMatch(editorComponentSource,/data-testid="proposal-bg"|data-testid="proposal-en"|t\(\)\.hint/);
});

function savedSettings(a, overrides = {}) {
  return Object.freeze({ id: 'legacy-v0140', name: 'Saved', number: 7,
    pose: 'templates/pose-01.png', colorHex: a.colorInfo().hex, style: a.renderMode(),
    glasses: Object.freeze({ mode: a.glassesMode(), detected: a.glassesStatus() }),
    prompt: a.defaultPrompt('en') + '\n\nKeep the expression dignified.', appVersion: '0.14.0',
    seed: 'saved-seed', image: new Blob(['saved image']), ...overrides });
}

for (const style of ['preserve', 'illustrated']) for (const mode of ['auto', 'yes', 'no']) {
  test(`reuse old album record: exact prompt and settings, ${style}/${mode}, without IO or mutation`, () => {
    const a = fixture(); a.renderMode.set(style); a.glassesMode.set(mode); a.color.set('#B62D3B');
    const record = savedSettings(a), original = structuredClone(record);
    a.color.set('#273731'); a.renderMode.set('preserve'); a.glassesMode.set('auto');
    a.preview.set(''); a.cloudSeed.set('current-seed');
    a.album.add = () => assert.fail('Reuse must not write an album record');
    a.generateCloud = () => assert.fail('Reuse must not generate');
    a.selectTemplate = () => assert.fail('Reuse must not reload reference assets');
    assert.equal(a.reuseAlbumSettings(record), true);
    assert.equal(a.englishPrompt(), record.prompt); assert.equal(a.colorInfo().hex, '#B62D3B');
    assert.equal(a.colorInfo().rgb, 'RGB (182, 45, 59)');
    assert.equal(a.renderMode(), style); assert.equal(a.glassesMode(), mode);
    assert.equal(a.selectedPose(), record.pose); assert.equal(a.preview(), '');
    assert.equal(a.cloudSeed(), 'current-seed'); assert.equal(a.promptLang(), 'bg');
    assert.equal(a.promptOpen(), true); assert.deepEqual(record, original);
  });
}

test('reuse color changes update only known color instructions and retain manual edits across changes', () => {
  const a = fixture(); a.color.set('#B62D3B'); a.glassesMode.set('yes');
  a.reuseAlbumSettings(savedSettings(a));
  a.promptEdit.set(a.englishPrompt() + '\n\nPreserve the distinctive smile.');
  for (const hex of ['#2457A6', '#7C3A99', '#273731']) {
    a.setColor(hex); const prompt = a.englishPrompt(), info = a.colorInfo();
    assert.ok(prompt.includes(info.en)); assert.ok(prompt.includes(info.hex));
    assert.ok(prompt.includes(info.rgb)); assert.ok(prompt.includes(`selected ${info.hueEn} hue`));
    assert.ok(prompt.endsWith('Preserve the distinctive smile.'));
    assert.ok(prompt.includes('Keep the expression dignified.'));
    assert.match(prompt, /Preserve their glasses and frame shape/);
    assert.doesNotMatch(prompt, /#B62D3B|RGB \(182, 45, 59\)|selected red hue/);
    assert.equal((prompt.match(/as the primary costume color/g) || []).length, 1);
    assert.equal(a.reuseWarning(), false);
  }
});

for (const custom of ['Make the shirt crimson.', 'Use #123456 for the trousers.', 'Use a different navy hue.']) {
  test(`ambiguous custom color instructions warn without destroying edits: ${custom}`, () => {
    const a = fixture(); const record = savedSettings(a);
    a.reuseAlbumSettings(record); const edited = record.prompt + '\n\n' + custom;
    a.promptEdit.set(edited); a.setColor('#2457A6');
    assert.equal(a.englishPrompt(), edited); assert.equal(a.reuseWarning(), true);
    assert.equal(a.colorInfo().hex, '#2457A6');
  });
}

test('custom or duplicated color paragraphs are left intact with a warning', () => {
  for (const prompt of ['Completely custom instructions.', fixture().defaultPrompt('en').repeat(2)]) {
    const a = fixture(); a.reuseAlbumSettings(savedSettings(a, { prompt }));
    a.setColor('#2457A6'); assert.equal(a.englishPrompt(), prompt); assert.equal(a.reuseWarning(), true);
  }
});

for (const language of ['bg', 'en']) test(`unsaved edits require confirmation, cancel preserves all state (${language})`, () => {
  let message; const a = fixture({ confirm: text => { message = text; return false; } });
  const record = savedSettings(a); a.promptEdit.set('Unsaved manual edit'); a.promptLang.set(language);
  const color = a.color(); assert.equal(a.reuseAlbumSettings(record), false);
  assert.equal(a.englishPrompt(), 'Unsaved manual edit'); assert.equal(a.color(), color);
  assert.equal(a.reusingSettings(), false);
  assert.match(message, /Да заменя ли незапазените/);
});

test('confirmation acceptance restores settings, untouched reuse does not ask again, manual edits do', () => {
  let confirmations = 0;
  const a = fixture({ confirm: () => { confirmations++; return true; } });
  const record = savedSettings(a); a.promptEdit.set('Manual');
  a.reuseAlbumSettings(record); assert.equal(confirmations, 1);
  a.setColor('#2457A6'); a.reuseAlbumSettings(record); assert.equal(confirmations, 1);
  a.promptEdit.set(a.englishPrompt() + '\nPersonal adjustment'); a.reuseAlbumSettings(record);
  assert.equal(confirmations, 2);
  a.resetPrompt(); assert.equal(a.reusingSettings(), true); assert.equal(a.promptEdit(), null);
});

for (const mode of ['auto', 'yes', 'no']) test(`upload preserves restored eyewear choice (${mode}) and original upload flow`, () => {
  let image, analyses = 0;
  const a = fixture({ Image: class { constructor() { image = this; } },
    URL: { createObjectURL: () => 'blob:uploaded-original', revokeObjectURL() {} } });
  a.glassesMode.set(mode); a.reuseAlbumSettings(savedSettings(a));
  for (const key of ['error', 'notice', 'picking', 'glassesConfidence', 'glassesMessage', 'filename']) a[key] = signal('');
  a.release = () => {}; a.analyze = () => { analyses++; };
  a.analyzeGlasses = async () => { a.glassesStatus.set('no'); };
  a.choose({ type: 'image/png', size: 12, name: 'original.png' }); image.onload();
  assert.equal(a.glassesMode(), mode); assert.equal(a.preview(), 'blob:uploaded-original');
  assert.equal(analyses, 1);
  // An explicit choice after reuse also survives the next upload.
  a.glassesMode.set('yes'); a.choose({ type: 'image/png', size: 12, name: 'second.png' });
  assert.equal(a.glassesMode(), 'yes');
  a.setRenderMode('illustrated'); a.choose({ type: 'image/png', size: 12, name: 'after-style-change.png' });
  assert.equal(a.glassesMode(), 'yes', 'Changing style must not lose restored eyewear during upload');
  a.resetPrompt(); a.choose({ type: 'image/png', size: 12, name: 'after-reset.png' });
  assert.equal(a.glassesMode(), 'yes', 'Resetting prompt must not lose restored eyewear during upload');
  a.reusingSettings.set(false); a.choose({ type: 'image/png', size: 12, name: 'ordinary.png' });
  image.onload();
  assert.equal(a.glassesMode(), 'auto', 'Outside reuse the previous behavior is preserved');
});

test('upload color analysis populates palette without overwriting restored color or prompt', () => {
  const a = fixture({ document: { getElementById: () => null, createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([36, 87, 166, 255]) }) })
  }) } });
  a.palette = signal([]); a.color.set('#B62D3B');
  const record = savedSettings(a); a.reuseAlbumSettings(record);
  a.analyze({ naturalWidth: 1, naturalHeight: 1 });
  assert.equal(a.palette()[0], '#2457a6'); assert.equal(a.colorInfo().hex, '#B62D3B');
  assert.equal(a.englishPrompt(), record.prompt);
  a.reusingSettings.set(false); a.promptEdit.set(null);
  a.analyze({ naturalWidth: 1, naturalHeight: 1 }); assert.equal(a.colorInfo().hex, '#2457A6');
});

test('reuse is blocked while processing, unsupported poses are not enabled, and missing original cannot generate', async () => {
  const a = fixture(), record = savedSettings(a);
  a.processing.set(true); assert.equal(a.reuseAlbumSettings(record), false);
  a.processing.set(false); assert.equal(a.reuseAlbumSettings({ ...record, pose: 'templates/action-02.png' }), false);
  a.reuseAlbumSettings(record); a.preview.set(''); await a.generateCloud();
  a.localCloud = false; a.preview.set('original'); await a.generateCloud();
});

test('reuse scrolls and focuses preparation after the preview close event', async () => {
  const calls = [];
  const a = fixture({ document: { getElementById: id => {
    assert.equal(id, 'generation-preparation');
    return { scrollIntoView: () => calls.push('scroll'), focus: () => calls.push('focus') };
  } } });
  a.reuseAlbumSettings(savedSettings(a)); assert.deepEqual(calls, []);
  await Promise.resolve(); assert.deepEqual(calls, ['scroll', 'focus']);
  assert.ok(source.includes('reuseAlbumSettings($event) && albumView.closePreview()'));
});

for (const language of ['bg', 'en']) test(`reuse preserves ${language} preview while UI stays Bulgarian and submission stays English`, async () => {
  const sent = [];
  const a = fixture({ window: { setInterval: () => 1, clearInterval() {} }, fetch: async (url, options) => {
    sent.push(options.body.get('prompt'));
    return Response.json({ error: 'Mocked rejection: no AI call' }, { status: 400 });
  } });
  const record = savedSettings(a);
  a.promptLang.set(language); assert.equal(a.interfaceLanguage, 'bg');
  a.reuseAlbumSettings(record);
  assert.equal(a.promptLang(), language); assert.equal(a.interfaceLanguage, 'bg');
  assert.equal(a.englishPrompt(), record.prompt);
  assert.match(a.defaultPrompt('bg'), /Преобразувай човека/);
  a.cloudReference = async () => new Blob(['mock reference'], { type: 'image/png' });
  await a.generateCloud(); assert.deepEqual(sent, [record.prompt]);
  a.promptLang.set(language === 'bg' ? 'en' : 'bg'); assert.equal(a.interfaceLanguage, 'bg');
  const unsupported = { ...record, pose: 'unsupported.png' };
  assert.equal(a.reuseAlbumSettings(unsupported), false);
  assert.equal(a.promptStatus(), 'Тези запазени настройки не се поддържат.');
});

test('prompt preview language is wired only to editor content, language tabs and copying', () => {
  const uses = source.split('\n').filter(line => line.includes('promptLang'));
  for (const line of uses) assert.ok(
    line.includes('@for(lang of') || line.includes('<textarea') ||
    (line.includes('<nosia-prompt-editor ') && line.includes('[promptLanguage]="promptLang()') && !line.includes('[uiLanguage]')) ||
    line.includes("promptLang=signal('bg')") || line.includes('async copyPrompt()'),
    'Unexpected coupling of prompt language: ' + line);
  assert.ok(source.includes('[language]="interfaceLanguage"'));
  const editorSource = editorComponentSource;
  assert.ok(editorSource.includes('t(){return editorLabels.bg;}'));
  assert.ok(editorSource.includes("readonly previewLanguage=signal<Language>('bg')"));
  assert.ok(!editorSource.includes('editor-ui-language'));
  assert.ok(!source.includes('(languageChange)="promptLang.set($event)"'));
  const warning = source.split('\n').find(line => line.includes('@if(reuseWarning())'));
  const saveError = source.split('\n').find(line => line.includes('@if(albumSaveFailed()'));
  assert.match(warning, /Цветовите инструкции не могат да се обновят безопасно/);
  assert.match(saveError, /Изображението е готово, но не беше запазено/);
});

for (const language of ['bg','en']) test(`NOS-30 application, copy, album restore and EN generation remain independent (${language})`, async () => {
  const copied=[],sent=[];
  const a=fixture({navigator:{clipboard:{writeText:async text=>copied.push(text)}},window:{setInterval:()=>1,clearInterval(){}},fetch:async(url,options)=>{sent.push(options.body.get('prompt'));return Response.json({error:'Mocked; no AI request'},{status:400});}});
  a.promptLang.set(language);const record=savedSettings(a),before=a.editorDocument();
  const proposal=editorEngine.proposeEdit(before,'Make shirt #123456. Remove glasses.');assert.deepEqual(proposal.issues,[]);
  let accepted=false;a.commitEditor({kind:'apply',base:editorEngine.documentKey(before),next:editorEngine.applyEdit(before,proposal),accept:()=>accepted=true});
  assert.ok(accepted);assert.equal(a.promptLang(),language);assert.ok(a.bgPrompt().includes('#123456'));assert.ok(a.englishPrompt().includes('#123456'));
  await a.copyPrompt();assert.equal(copied[0],language==='bg'?a.bgPrompt():a.englishPrompt());assert.equal(a.promptStatus(),'Копирано');
  const en=a.englishPrompt();a.cloudReference=async()=>new Blob(['mock reference'],{type:'image/png'});await a.generateCloud();assert.deepEqual(sent,[en]);
  assert.equal(a.reuseAlbumSettings(record),true);assert.equal(a.englishPrompt(),record.prompt);assert.equal(a.bgPrompt(),'');assert.equal(a.promptLang(),language);assert.equal(a.interfaceLanguage,'bg');
});

test('NOS-30 parent refuses stale/invalid transactions before any mutation',()=>{
  const a=fixture(),before=a.editorDocument(),proposal=editorEngine.proposeEdit(before,'Make shirt green');
  const next=editorEngine.applyEdit(before,proposal),original={bg:a.bgPrompt(),en:a.englishPrompt(),color:a.color()};
  let accepted=false;next.controls.colors.shirt='invalid';a.commitEditor({kind:'apply',base:editorEngine.documentKey(before),next,accept:()=>accepted=true});
  assert.equal(accepted,false);assert.deepEqual({bg:a.bgPrompt(),en:a.englishPrompt(),color:a.color()},original);
  next.controls.colors.shirt='#008000';a.commitEditor({kind:'apply',base:'stale',next,accept:()=>accepted=true});assert.equal(accepted,false);assert.equal(a.englishPrompt(),original.en);
});

const applyLocal=(a,source,options)=>{
  const before=a.editorDocument(),proposal=editorEngine.proposeEdit(before,source,options);
  assert.deepEqual(proposal.issues,[]);const next=editorEngine.applyEdit(before,proposal);let accepted=false;
  a.commitEditor({kind:'apply',base:editorEngine.documentKey(before),next,accept:()=>accepted=true});assert.ok(accepted);return before;
};
const undoLocal=(a,before)=>{let accepted=false;a.commitEditor({kind:'undo',base:editorEngine.documentKey(a.editorDocument()),next:before,accept:()=>accepted=true});assert.ok(accepted);};
const semanticState=a=>({promptEdit:a.promptEdit(),promptBgEdit:a.promptBgEdit(),editorOwned:a.editorOwned(),editorStyle:a.editorStyle,editorColor:a.editorColor,
  reusingSettings:a.reusingSettings(),reuseBaseline:a.reuseBaseline,reuseWarning:a.reuseWarning(),albumPromptWarnings:[...a.albumPromptWarnings()],promptStatus:a.promptStatus(),color:a.color(),glassesMode:a.glassesMode()});

test('review 10115 P1: shared color control updates BOTH garments when choosing the current shirt color',()=>{
  const a=fixture();applyLocal(a,'Make shirt #123456. Make trousers #654321.');a.setColor('#123456');
  assert.equal(a.editorDocument().controls.colors.shirt,'#123456');assert.equal(a.editorDocument().controls.colors.trousers,'#123456');
  assert.ok(!a.englishPrompt().includes('#654321'));assert.ok(!a.bgPrompt().includes('#654321'));
});
test('review 10115 P1: Undo restores automatic nulls, semantic state and warnings',()=>{
  const a=fixture();a.promptStatus.set('Existing status');a.reuseWarning.set(true);a.albumPromptWarnings.set(['Existing warning']);const state=semanticState(a);
  const before=applyLocal(a,'Make shirt #123456');undoLocal(a,before);assert.deepEqual(semanticState(a),state);
  a.setColor('#2457A6');assert.equal(a.promptEdit(),null);assert.equal(a.promptBgEdit(),null);assert.ok(a.englishPrompt().includes('#2457A6'));
});
for(const origin of ['loaded','manual'])test(`review 10115 P1: Undo restores the complete ${origin} prompt state`,()=>{
  const a=fixture();
  if(origin==='loaded')a.reuseAlbumSettings(savedSettings(a,{promptBg:a.defaultPrompt('bg')}));
  a.promptEdit.set(a.englishPrompt()+'\n\nKeep this manual sentence.');a.promptStatus.set('Previous status');a.reuseWarning.set(true);a.albumPromptWarnings.set(['Previous warning']);
  const state=semanticState(a),before=applyLocal(a,'Make shirt #123456');assert.equal(a.reuseWarning(),false);assert.equal(a.albumPromptWarnings().length,0);
  undoLocal(a,before);assert.deepEqual(semanticState(a),state);
  a.setColor('#2457A6');assert.equal(!!a.editorOwned(),origin==='loaded');assert.equal(a.reusingSettings(),origin==='loaded');
  assert.ok(a.englishPrompt().endsWith('Keep this manual sentence.'));
  if(origin==='loaded')assert.ok(a.englishPrompt().includes('#2457A6'));else assert.equal(a.promptEdit(),state.promptEdit);
});
test('review 10115 P1: parent Undo is one-shot and cannot bypass a stale or mismatched document',()=>{
  const a=fixture(),original=applyLocal(a,'Make shirt #123456'),first=semanticState(a),beforeSecond=applyLocal(a,'Make shirt #654321');
  undoLocal(a,beforeSecond);assert.deepEqual(semanticState(a),first);assert.equal(a.editorUndoState,null);
  let accepted=false;a.commitEditor({kind:'undo',base:editorEngine.documentKey(a.editorDocument()),next:original,accept:()=>accepted=true});assert.equal(accepted,false);
  const before=applyLocal(a,'Make shirt #111111');a.promptEdit.set(a.englishPrompt()+' Manual edit.');const state=semanticState(a);
  a.commitEditor({kind:'undo',base:editorEngine.documentKey(a.editorDocument()),next:before,accept:()=>accepted=true});assert.equal(accepted,false);assert.deepEqual(semanticState(a),state);
});
test('review 10115 P1: a different shared color updates both garments and preserves unrelated manual text',()=>{
  const a=fixture();a.promptEdit.set(a.englishPrompt()+'\n\nKeep the smile.');applyLocal(a,'Make shirt #123456. Make trousers #654321.');
  a.setColor('#abcdef');assert.equal(a.editorDocument().controls.colors.shirt,'#ABCDEF');assert.equal(a.editorDocument().controls.colors.trousers,'#ABCDEF');
  assert.ok(a.englishPrompt().endsWith('Keep the smile.'));const state=semanticState(a);a.setColor('#ABCDEF');assert.deepEqual(semanticState(a),state);
});
test('review 10115 P1: Preserve glasses is not a request for auto, and the explicit auto control still works',()=>{
  const a=fixture();a.glassesMode.set('yes');applyLocal(a,'Make shirt #123456');const en=a.englishPrompt();
  applyLocal(a,'Preserve glasses');assert.equal(a.glassesMode(),'yes');assert.equal(a.englishPrompt(),en);
  a.setGlassesMode('auto');assert.equal(a.glassesMode(),'auto');assert.ok(a.englishPrompt().includes('Preserve exactly whether'));
});
test('review 10115 P1: reselecting unchanged glasses/shared color preserves the pending Undo',()=>{
  const a=fixture();a.glassesMode.set('yes');const state=semanticState(a),before=applyLocal(a,'Make shirt #123456. Make trousers #123456.');
  a.setGlassesMode('yes');a.setColor('#123456');applyLocal(a,'Preserve glasses');undoLocal(a,before);assert.deepEqual(semanticState(a),state);
});

const colors = [['#273731', 'green', 'зелено'], ['#2457A6', 'blue', 'синьо'],
  ['#B62D3B', 'red', 'червено'], ['#7C3A99', 'violet', 'виолетово']];
const eyewear = [['yes', 'no', 'preserve'], ['no', 'yes', 'remove'],
  ['auto', 'yes', 'preserve'], ['auto', 'no', 'remove'],
  ['auto', 'uncertain', 'conditional'], ['auto', 'analyzing', 'conditional']];
for (const [hex, enHue, bgHue] of colors) for (const style of ['preserve', 'illustrated']) {
  for (const [mode, detected, expected] of eyewear) {
    test(`${hex}, ${style}, glasses ${mode}/${detected}: coherent BG and EN prompts`, () => {
      const a = fixture(); a.color.set(hex); a.renderMode.set(style);
      a.glassesMode.set(mode); a.glassesStatus.set(detected);
      const en = a.defaultPrompt('en'), bg = a.defaultPrompt('bg');
      const color = a.colorInfo();
      assert.equal(color.hueEn, enHue); assert.equal(color.hueBg, bgHue);
      for (const [prompt, description] of [[en, color.en], [bg, color.bg]]) {
        assert.ok(prompt.includes(description)); assert.ok(prompt.includes(color.hex));
        assert.ok(prompt.includes(color.rgb)); assert.ok(prompt.length <= 5000);
        assert.equal((prompt.match(/#[0-9A-F]{6}/g) || []).length, 1, 'No invented trousers HEX');
        assert.ok(prompt.split('\n\n').length >= 10);
        assert.equal(prompt.split('\n').filter(line => line.startsWith('- ')).length, 12);
      }
      assert.match(en, /Bulgarian folk flag bearer/);
      assert.match(bg, /български народен знаменосец/);
      assert.match(bg, /Запази точно избрания цвят, без да го изместваш към друга цветова гама/);
      assert.doesNotMatch(bg, /Запази избрания .* нюанс/);
      assert.match(en, /same hue as the shirt, but in a slightly darker shade/);
      assert.match(bg, /същия нюанс като ризата, но малко по-тъмен/);
      assert.match(en, /traditional brown leather tsarvuli shoes/);
      assert.match(bg, /традиционните кафяви кожени цървули/i);
      assert.match(en, /Do not replace the traditional shoes with boots/);
      assert.doesNotMatch(en, /trousers and boots|flag and boots|toward blue or any other hue/);
      assert.match(en, /slightly upward directly at the Bulgarian flag/);
      assert.match(en, /Do not look directly at the viewer/);
      assert.match(en, /exactly three equal horizontal stripes: white, green and red from top to bottom/);
      assert.match(en, /white stripe neutral white, without any blue tint/);
      assert.match(en, /Preserve the original red embroidery/);
      assert.match(en, /Keep the original colors and designs of the vest, waist sash, socks, shoes and handkerchief unchanged/);
      assert.match(bg, /Не заменяй традиционните обувки с ботуши/);
      assert.match(bg, /Не гледай право към зрителя/);
      if (hex !== '#273731') { assert.ok(!en.includes('#273731')); assert.ok(!bg.includes('#273731')); }
      if (style === 'illustrated') {
        assert.match(en, /Redraw only the face and hair/);
        assert.match(en, /Do not retain photographic textures/);
        assert.match(bg, /Прерисувай само лицето и косата/);
        assert.doesNotMatch(bg, /Прерисувай целия човек от нулата|Изгради наново лицето, косата, тялото и облеклото/);
        assert.doesNotMatch(en, /Aim for a realistic appearance/);
      } else {
        assert.match(en, /Aim for a realistic appearance/);
        assert.match(bg, /Стреми се към реалистичен външен вид/);
        assert.doesNotMatch(en, /Completely redraw|Do not retain photographic textures/);
      }
      if (expected === 'preserve') {
        assert.match(en, /Preserve their glasses and frame shape/);
        assert.match(bg, /Запази очилата му и тяхната форма/);
        assert.doesNotMatch(en, /Completely remove the glasses/);
      } else if (expected === 'remove') {
        assert.match(en, /Completely remove the glasses/);
        assert.match(bg, /Премахни очилата напълно/);
        assert.doesNotMatch(en, /Preserve their glasses/);
      } else {
        assert.match(en, /Preserve exactly whether the person .* wears glasses or not/);
        assert.match(bg, /Запази точно наличието или липсата на очила/);
        assert.doesNotMatch(en, /Preserve their glasses|Completely remove the glasses/);
      }
    });
  }
}

test('automatic prompt reacts to settings; edited EN survives color changes until reset', () => {
  const a = fixture(); const initial = a.englishPrompt();
  a.color.set('#2457A6'); assert.notEqual(a.englishPrompt(), initial);
  a.glassesMode.set('yes'); assert.match(a.englishPrompt(), /Preserve their glasses/);
  a.promptEdit.set('Manual English instruction');
  a.color.set('#B62D3B'); a.glassesMode.set('no');
  assert.equal(a.englishPrompt(), 'Manual English instruction');
  assert.ok(a.defaultPrompt('bg').includes('#B62D3B'));
  a.promptEdit.set(null);
  assert.ok(a.englishPrompt().includes('#B62D3B'));
  assert.match(a.englishPrompt(), /Completely remove the glasses/);
});

test('changing style restores its automatic prompt; selecting the same style retains edits', () => {
  const a = fixture(); a.promptEdit.set('Manual');
  a.setRenderMode('preserve'); assert.equal(a.englishPrompt(), 'Manual');
  a.setRenderMode('illustrated'); assert.equal(a.promptEdit(), null);
  assert.match(a.englishPrompt(), /Redraw only the face and hair/);
  a.promptEdit.set('Another manual prompt'); a.setRenderMode('preserve');
  assert.equal(a.promptEdit(), null); assert.match(a.englishPrompt(), /Aim for a realistic appearance/);
});

test('AI request uses English, preserves reference order, and honors manual EN with BG preview selected', async () => {
  const sent = [];
  const a = fixture({
    window: { setInterval: () => 1, clearInterval() {} },
    fetch: async (url, options) => {
      sent.push({ url, options });
      return Response.json({ error: 'Mocked rejection: no AI call' }, { status: 400 });
    }
  });
  a.cloudReference = async source => new Blob([source], { type: 'image/png' });
  a.promptLang = signal('bg');
  for (const manual of [null, 'Manual EN prompt']) {
    a.promptEdit.set(manual); const expected = a.englishPrompt();
    await a.generateCloud();
    const request = sent.at(-1);
    assert.equal(request.url, '/api/nosia/generate');
    assert.equal(request.options.body.get('prompt'), expected);
    assert.equal(await request.options.body.get('image0').text(), 'original-fixture');
    assert.equal(await request.options.body.get('image1').text(), 'templates/pose-01.png');
    assert.equal(request.options.body.get('image2'), null);
  }
  assert.equal(sent.length, 2);
});

test('public generation returns before preparing references or sending requests', async () => {
  const a = fixture(); a.localCloud = false;
  a.cloudReference = () => { throw new Error('Public reference preparation must not run'); };
  await a.generateCloud(); assert.equal(a.processing(), false);
});

test('album integration preserves dev-only admin gating and makes no admin requests in production mode', async () => {
  const a = fixture(); a.devAdmin = false; a.adminBusy = signal(false);
  await a.adminRequest('GET'); await a.adminRequest('PUT');
  assert.match(source, /readonly devAdmin = isDevMode\(\) && this\.localCloud/);
  assert.match(source, /@if\(devAdmin\)/);
  assert.ok(source.includes("readonly localCloud = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)"));
});

test('reference resize keeps long edge at 500px or below without enlarging small images', async () => {
  const dimensions = []; const image = { width: 1200, height: 800 };
  const a = fixture({
    Image: class { naturalWidth = image.width; naturalHeight = image.height; async decode() {} },
    document: { createElement: () => ({
      width: 0, height: 0,
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob(callback) { dimensions.push([this.width, this.height]); callback(new Blob(['fixture'])); }
    }) }
  });
  await a.cloudReference('fixture'); image.width = 300; image.height = 900;
  await a.cloudReference('fixture'); image.width = 200; image.height = 100;
  await a.cloudReference('fixture');
  assert.deepEqual(dimensions, [[500, 333], [167, 500], [200, 100]]);
});

test('BG preview remains read-only, template reset and original pose selection stay wired', () => {
  assert.match(source, /\[readOnly\]="promptLang\(\)==='bg'"/);
  assert.match(source, /\(click\)="resetPrompt\(\)"/);
  assert.match(source, /constructor\(\) \{ this\.selectTemplate\(this\.poses\[0\]\); \}/);
  assert.match(source, /readonly poses = \['templates\/pose-01\.png'/);
});

test('package and lock versions drive browser title and application header', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url)));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/); assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(source, /const version = packageInfo\.version/);
  assert.match(source, /document\.title = 'Nosia – v' \+ version/);
  assert.ok(source.includes('v{{version}} · ПРЕГЛЕД'));
  const versionStatement = tree.statements.find(node => ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(declaration => declaration.name.getText(tree) === 'version'));
  const titleStatement = tree.statements.find(node => ts.isExpressionStatement(node) &&
    ts.isBinaryExpression(node.expression) && node.expression.left.getText(tree) === 'document.title');
  const headerVersion = app.members.find(node => ts.isPropertyDeclaration(node) && node.name.getText(tree) === 'version');
  const document = { title: '' };
  const actual = vm.runInNewContext(ts.transpileModule(
    `${versionStatement.getText(tree)}\n${titleStatement.getText(tree)}\nclass Header { ${headerVersion.getText(tree)} }\nnew Header().version;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { packageInfo: pkg, document });
  assert.equal(actual, pkg.version);
  assert.equal(document.title, 'Nosia – v' + pkg.version);
});


function successfulGeneration(options = {}) {
  const saved = []; const revoked = []; const sent=[]; let resolveResponse;
  const response = new Promise(resolve => { resolveResponse = resolve; });
  const a = fixture({
    window: { setInterval: () => 1, clearInterval() {} },
    fetch: async (url,options) => {sent.push(options.body.get('prompt'));return response;},
    URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL: url => revoked.push(url) },
    Image: class { naturalWidth=10; naturalHeight=10; async decode() { if(options.decodeFailure) throw new Error('Bad image'); } },
    document: { getElementById: () => null, createElement: () => ({ getContext: () => ({drawImage(){}}), toDataURL: () => 'data:image/png;base64,preview' }) }
  });
  a.cloudReference = async () => new Blob(['mock reference'],{type:'image/png'});
  a.album = { add: async input => { if(options.storageFailure) throw new Error('QuotaExceededError'); saved.push(input); } };
  return {a,saved,revoked,sent,finish: (status=200) => resolveResponse(new Response(new Blob(['original result bytes'],{type:'image/webp'}),{
    status,headers:{'Content-Type':'image/webp','X-Nosia-Request-Id':'stable-operation-id','X-Nosia-Seed':'42'}
  }))};
}

test('successful generation saves the original Blob and request-time metadata exactly once', async () => {
  const {a,saved,finish,revoked}=successfulGeneration();
  a.promptEdit.set('Actual manually edited EN'); a.glassesMode.set('yes');
  const work=a.generateCloud();
  a.color.set('#B62D3B');a.renderMode.set('illustrated');a.glassesMode.set('no');a.promptEdit.set('Later edit');
  finish();await work;
  assert.equal(saved.length,1);const record=saved[0];
  assert.equal(record.id,'stable-operation-id');assert.equal(record.seed,'42');
  assert.equal(record.colorHex,'#273731');assert.equal(record.style,'preserve');
  assert.equal(record.glasses.mode,'yes');assert.equal(record.glasses.detected,'uncertain');
  assert.equal(record.pose,'templates/pose-01.png');assert.equal(record.prompt,'Actual manually edited EN');
  assert.equal(record.promptBg,undefined,'An arbitrary manual EN prompt has no fabricated BG translation');
  assert.equal(record.appVersion,'0.14.2');assert.ok(Number.isFinite(Date.parse(record.generatedAt)));
  assert.equal(record.image.type,'image/webp');assert.equal(await record.image.text(),'original result bytes');
  assert.equal(Object.keys(record).some(key=>/original|secret|token|key/i.test(key)),false);
  assert.ok(a.resultUrl());assert.equal(a.albumSaveFailed(),false);assert.deepEqual(revoked,['blob:fixture']);
});

test('generation after reuse submits restored EN settings and saves a separate result with its new seed', async () => {
  const {a,saved,finish}=successfulGeneration();
  const record=savedSettings(a, {id:'original-saved-id',seed:'old-seed'});
  a.reuseAlbumSettings(record); assert.equal(saved.length,0);
  a.setColor('#2457A6'); const submitted=a.englishPrompt();
  const work=a.generateCloud(); finish(); await work;
  assert.equal(saved.length,1); assert.equal(saved[0].prompt,submitted);
  assert.equal(saved[0].colorHex,'#2457A6'); assert.equal(saved[0].id,'stable-operation-id');
  assert.notEqual(saved[0].id,record.id); assert.equal(saved[0].seed,'42');
  assert.notEqual(saved[0].image,record.image); assert.equal(record.seed,'old-seed');
});

for(const style of ['preserve','illustrated'])for(const language of ['bg','en'])test(`NOS-32 paired request snapshot, restoration and Apply/Undo (${style}/${language})`,async()=>{
  const {a,saved,finish,sent}=successfulGeneration();a.renderMode.set(style);a.promptLang.set(language);
  applyLocal(a,'Make shirt #123456. Make trousers #654321. Add #112233 glasses.');
  const en=a.englishPrompt(),bg=a.bgPrompt(),colors=structuredClone(a.editorDocument().controls.colors);
  const work=a.generateCloud();
  a.promptBgEdit.set('Later BG');a.promptEdit.set('Later EN');a.editorOwned().controls.colors.trousers='#FFFFFF';
  finish();await work;
  assert.equal(saved.length,1);assert.equal(saved[0].prompt,en);assert.equal(saved[0].promptBg,bg);assert.deepEqual(structuredClone(saved[0].editorColors),colors);
  assert.deepEqual(sent,[saved[0].prompt]);
  const record=Object.freeze({...saved[0],name:'Snapshot',number:1}),original=structuredClone(record);
  a.promptEdit.set(null);a.reuseAlbumSettings(record);
  assert.equal(a.englishPrompt(),en);assert.equal(a.bgPrompt(),bg);assert.equal(a.promptLang(),language);
  assert.deepEqual(structuredClone(a.editorDocument().controls.colors),colors);assert.equal(a.renderMode(),style);
  const state=semanticState(a),before=applyLocal(a,'Make trousers #ABCDEF');
  assert.ok(a.bgPrompt().includes('#ABCDEF'));assert.ok(a.englishPrompt().includes('#ABCDEF'));assert.ok(a.englishPrompt().includes('#123456'));
  undoLocal(a,before);assert.deepEqual(semanticState(a),state);assert.deepEqual(structuredClone(record),original);assert.equal(saved.length,1);
});

test('NOS-32 reuse adapts available BG context and never translates a manual EN edit',()=>{
  const a=fixture(),record=savedSettings(a,{promptBg:a.defaultPrompt('bg')});a.color.set('#ABCDEF');
  a.reuseAlbumPrompt(record);assert.ok(a.bgPrompt().includes('#ABCDEF'));assert.ok(a.englishPrompt().includes('#ABCDEF'));
  a.promptEdit.set('Unrelated handwritten English');assert.equal(a.bgPrompt(),'');
  a.promptEdit.set(null);a.reuseAlbumSettings({...record,promptBg:undefined});assert.equal(a.bgPrompt(),'');
  const legacyState=semanticState(a),before=applyLocal(a,'Add blue ornaments',{missing:{ornaments:'add'}});
  assert.ok(a.bgPrompt());assert.ok(a.englishPrompt().startsWith(record.prompt));
  undoLocal(a,before);assert.equal(a.bgPrompt(),'');assert.deepEqual(semanticState(a),legacyState);
  a.promptEdit.set(null);a.reuseAlbumSettings({...record,promptBg:undefined,editorColors:{shirt:record.colorHex,trousers:'#654321'}});
  assert.equal(a.bgPrompt(),'');assert.equal(a.editorDocument().controls.colors.trousers,'#654321');assert.equal(a.englishPrompt(),record.prompt);
  a.resetPrompt();assert.equal(a.bgPrompt(),a.defaultPrompt('bg'));
});

for(const style of ['preserve','illustrated'])for(const hasBg of [true,false])test(`NOS-32 review 10128: refused adaptation preserves colors and Apply/Undo (${style}/BG=${hasBg})`,()=>{
  const a=fixture();a.renderMode.set(style);
  applyLocal(a,'Make shirt #123456. Make trousers #654321.');
  const record=savedSettings(a,{prompt:a.englishPrompt(),promptBg:hasBg?a.bgPrompt():undefined,editorColors:structuredClone(a.editorDocument().controls.colors)});
  const original=structuredClone(record);
  a.resetPrompt();a.color.set('#ABCDEF');a.promptLang.set('en');
  assert.equal(a.reuseAlbumPrompt(record),true);
  assert.equal(a.englishPrompt(),record.prompt);assert.equal(a.bgPrompt(),record.promptBg??'');
  assert.equal(a.color(),'#ABCDEF');assert.equal(a.promptLang(),'en');
  assert.deepEqual(structuredClone(a.editorDocument().controls.colors),record.editorColors);
  assert.ok(a.albumPromptWarnings().some(warning=>warning.includes('цветове')&&warning.includes('текущ')));
  const state=semanticState(a),before=hasBg?applyLocal(a,'Make trousers #112233'):applyLocal(a,'Add blue ornaments',{missing:{ornaments:'add'}});
  assert.ok(a.bgPrompt());assert.ok(a.englishPrompt().includes('#123456'));
  if(hasBg)assert.equal(a.editorDocument().controls.colors.trousers,'#112233');
  undoLocal(a,before);assert.deepEqual(semanticState(a),state);
  assert.deepEqual(structuredClone(a.editorDocument().controls.colors),record.editorColors);
  assert.equal(a.color(),'#ABCDEF');assert.equal(a.englishPrompt(),record.prompt);assert.equal(a.bgPrompt(),record.promptBg??'');
  assert.deepEqual(structuredClone(record),original);
});

test('album failure leaves the successful current result downloadable and shows a warning', async () => {
  const {a,finish}=successfulGeneration({storageFailure:true});const work=a.generateCloud();finish();await work;
  assert.equal(a.resultUrl(),'data:image/png;base64,preview');assert.equal(a.cloudError(),'');
  assert.equal(a.albumSaveFailed(),true);assert.equal(a.processing(),false);
});

for(const scenario of ['denied','invalid image','stale operation','interrupted upload']) {
  test(`album does not save ${scenario}`, async () => {
    const {a,saved,finish}=successfulGeneration({decodeFailure:scenario==='invalid image'});
    if(scenario==='interrupted upload') {
      a.cloudReference=async()=>{throw new Error('Interrupted upload');};
    }
    const work=a.generateCloud();
    if(scenario==='stale operation')a.pending++;
    finish(scenario==='denied'?429:200);await work;
    assert.equal(saved.length,0);assert.equal(a.albumSaveFailed(),false);
  });
}

for (const language of ['bg', 'en']) test(`input original is fixed at request start with ${language} prompt preview`, async () => {
  const { a, saved, finish } = successfulGeneration();
  const file = new File(['unmodified uploaded JPEG bytes'], 'original.jpg', { type: 'image/jpeg' });
  a.originalFile = file; a.promptLang.set(language);
  const submitted = a.englishPrompt(), work = a.generateCloud();
  a.originalFile = new File(['later upload'], 'other.png', { type: 'image/png' });
  finish(); await work;
  assert.equal(saved.length, 1); assert.equal(saved[0].original.image, file);
  assert.equal(await saved[0].original.image.text(), 'unmodified uploaded JPEG bytes');
  assert.equal(saved[0].original.name, 'original.jpg'); assert.equal(saved[0].original.image.type, 'image/jpeg');
  assert.equal(saved[0].prompt, submitted); assert.equal(a.promptLang(), language);
  assert.equal(saved[0].promptBg,a.defaultPrompt('bg'));
  assert.equal(a.interfaceLanguage, 'bg');
});

function reuseOriginalFixture({ confirmed = true } = {}) {
  const images = [], revoked = [], confirmations = [], analyses = [], messages = [];
  const a = fixture({
    File,
    document: { getElementById: () => null, createElement: () => ({ getContext: () => ({ drawImage() {} }) }) },
    Image: class { constructor() { images.push(this); } },
    URL: { createObjectURL: () => 'blob:upload-' + images.length, revokeObjectURL: url => revoked.push(url) },
    confirm: text => { confirmations.push(text); return confirmed; }
  });
  Object.assign(a, { error: signal(''), notice: signal(false), picking: signal(false),
    glassesConfidence: signal(0), glassesMessage: signal(''), filename: signal('current.jpg'),
    release: () => revoked.push(a.preview()),
    analyze: (image, preserve) => analyses.push({ image, preserve }),
    analyzeGlasses: async () => { a.glassesStatus.set('no'); }
  });
  const original = { id: 'original', image: new Blob(['original bytes'], { type: 'image/jpeg' }), name: 'input.jpg', mimeType: 'image/jpeg' };
  const abort = new AbortController();
  const request = { original, signal: abort.signal, isCurrent: () => !abort.signal.aborted, done: message => messages.push(message) };
  return { a, images, revoked, confirmations, analyses, messages, request, abort };
}

for (const language of ['bg', 'en']) for (const mode of ['auto', 'yes', 'no']) test(`reuse original preserves settings and runs local analysis (${language}/${mode})`, async () => {
  const f = reuseOriginalFixture(), { a } = f;
  a.promptLang.set(language); a.glassesMode.set(mode); a.renderMode.set('illustrated'); a.promptEdit.set('Manual EN');
  const pose = a.templateUrl(), color = a.color(), work = a.reuseAlbumOriginal(f.request);
  assert.equal(f.images.length, 1); f.images[0].onload(); await work;
  assert.equal(a.filename(), 'input.jpg'); assert.equal(await a.originalFile.text(), 'original bytes');
  assert.equal(a.originalFile.type, 'image/jpeg'); assert.equal(a.originalFile.name, 'input.jpg');
  assert.equal(a.promptLang(), language); assert.equal(a.interfaceLanguage, 'bg');
  assert.equal(a.color(), color); assert.equal(a.glassesMode(), mode); assert.equal(a.renderMode(), 'illustrated');
  assert.equal(a.promptEdit(), 'Manual EN'); assert.equal(a.templateUrl(), pose);
  assert.equal(a.glassesStatus(), 'no'); assert.equal(f.analyses.length, 1); assert.equal(f.analyses[0].preserve, true);
  assert.equal(f.confirmations.length, 1); assert.equal(a.processing(), false);
});

test('original replacement refusal leaves all current state and URLs unchanged', async () => {
  const f = reuseOriginalFixture({ confirmed: false }), { a } = f;
  const before = [a.preview(), a.filename(), a.glassesStatus(), a.pending, a.promptEdit(), a.color()];
  await a.reuseAlbumOriginal(f.request);
  assert.deepEqual([a.preview(), a.filename(), a.glassesStatus(), a.pending, a.promptEdit(), a.color()], before);
  assert.equal(f.images.length, 0); assert.equal(f.revoked.length, 0); assert.equal(f.analyses.length, 0);
});

test('active generation blocks reuse and generation starting during decode prevents replacement', async () => {
  const f = reuseOriginalFixture(), { a } = f; a.processing.set(true);
  await a.reuseAlbumOriginal(f.request); assert.equal(f.images.length, 0); assert.equal(f.confirmations.length, 0);
  a.processing.set(false); const before = a.preview(), work = a.reuseAlbumOriginal(f.request);
  a.processing.set(true); f.images[0].onload(); await work;
  assert.equal(a.preview(), before); assert.equal(f.analyses.length, 0); assert.equal(f.revoked.length, 1);
});

test('same file bytes with a different filename need no replacement confirmation', async () => {
  const f = reuseOriginalFixture(), { a } = f;
  a.originalFile = new File(['original bytes'], 'other-name.jpg', { type: 'image/jpeg' });
  const work = a.reuseAlbumOriginal(f.request); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.confirmations.length, 0); f.images[0].onload(); await work;
  assert.equal(a.filename(), 'input.jpg');
});

for (const scenario of ['abort', 'error', 'new upload']) test(`pending original upload ${scenario} releases URL and keeps current photo`, async () => {
  const f = reuseOriginalFixture(), { a } = f, before = a.preview();
  const work = a.reuseAlbumOriginal(f.request);
  if (scenario === 'abort') f.abort.abort();
  if (scenario === 'error') f.images[0].onerror();
  if (scenario === 'new upload') {
    const next = a.choose(new File(['new upload'], 'new.png', { type: 'image/png' }));
    f.images[1].onerror(); await next;
  }
  await work; assert.equal(a.preview(), before); assert.equal(f.analyses.length, 0);
  assert.equal(new Set(f.revoked).size, f.revoked.length); assert.ok(f.revoked.length >= 1);
});

test('preserve-settings analysis updates palette without rewriting color or manual prompt', () => {
  const a = fixture({ document: { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([40, 100, 200, 255]) })
  }) }) } });
  a.palette = signal([]); a.promptEdit.set('Manual EN'); const before = a.color();
  a.analyze({ naturalWidth: 1, naturalHeight: 1 }, true);
  assert.ok(a.palette().length); assert.equal(a.color(), before); assert.equal(a.promptEdit(), 'Manual EN');
});

for (const outcome of ['abort', 'decode error', 'superseded upload error']) test(`failed reuse preserves in-flight active face analysis: ${outcome}`, async () => {
  const f = reuseOriginalFixture(), { a } = f, activeToken = a.pending, activePreview = a.preview();
  let finishDetector;
  a.detector = () => new Promise(resolve => { finishDetector = resolve; });
  // Run the actual analyzer and suspend it at the model await.
  const analysis = Object.getPrototypeOf(a).analyzeGlasses.call(a, { naturalWidth: 10, naturalHeight: 10 }, activeToken);
  assert.equal(a.glassesStatus(), 'analyzing');
  const work = a.reuseAlbumOriginal(f.request);
  assert.equal(a.pending, activeToken, 'An undecoded candidate must not invalidate the current input');
  if (outcome === 'abort') f.abort.abort();
  if (outcome === 'decode error') f.images[0].onerror();
  if (outcome === 'superseded upload error') {
    const next = a.choose(new File(['new candidate'], 'candidate.png', { type: 'image/png' }));
    f.images[1].onerror(); await next;
  }
  await work;
  finishDetector({ detect: () => ({ detections: [] }) }); await analysis;
  assert.equal(a.pending, activeToken); assert.equal(a.preview(), activePreview);
  assert.equal(a.glassesStatus(), 'uncertain', 'The retained input analysis must leave analyzing');
  assert.ok(a.glassesMessage().includes('Не открих достатъчно ясни лицеви ориентири'));
});

for (const language of ['bg', 'en']) test(`synchronous palette failure settles reuse with truthful partial success (${language})`, { timeout: 1000 }, async () => {
  const f = reuseOriginalFixture(), { a } = f;
  a.promptLang.set(language); a.promptEdit.set('Manual EN'); const activeToken = a.pending;
  a.analyze = () => { throw new Error('Canvas read failed'); };
  let busy = true;
  f.request.done = message => { busy = false; f.messages.push(message); };
  const work = a.reuseAlbumOriginal(f.request);
  assert.doesNotThrow(() => f.images[0].onload()); await work;
  assert.equal(busy, false); assert.equal(a.filename(), 'input.jpg');
  assert.equal(a.preview(), 'blob:upload-0'); assert.equal(a.pending, activeToken + 1);
  assert.equal(await a.originalFile.text(), 'original bytes');
  assert.equal(a.glassesStatus(), 'no', 'Independent face analysis still runs after palette failure');
  assert.ok(a.error()); assert.equal(a.promptLang(), language); assert.equal(a.promptEdit(), 'Manual EN');
  assert.equal(f.messages.length, 1);
  assert.ok(f.messages[0].includes('локалният анализ'));
  assert.ok(!f.messages[0].includes('Текущата снимка е запазена'));
  assert.ok(!f.revoked.includes(a.preview()), 'The committed input owns its URL after partial success');
  f.abort.abort(); assert.ok(!f.revoked.includes(a.preview()), 'Abort handler has been removed');
  a.release(); assert.equal(f.revoked.filter(url => url === a.preview()).length, 1);
});

test('successful replacement invalidates only the old face analysis after decode', async () => {
  const f = reuseOriginalFixture(), { a } = f, oldToken = a.pending;
  let finishDetector; a.detector = () => new Promise(resolve => { finishDetector = resolve; });
  const oldAnalysis = Object.getPrototypeOf(a).analyzeGlasses.call(a, { naturalWidth: 10, naturalHeight: 10 }, oldToken);
  const work = a.reuseAlbumOriginal(f.request); assert.equal(a.pending, oldToken);
  f.images[0].onload(); await work; assert.equal(a.pending, oldToken + 1); assert.equal(a.glassesStatus(), 'no');
  finishDetector({ detect() { assert.fail('Old input must not run detection after replacement'); } }); await oldAnalysis;
  assert.equal(a.glassesStatus(), 'no');
});

test('palette exception completes the actual album callback and clears originalBusy', { timeout: 1000 }, async () => {
  const albumSource = await readFile(new URL('./album.component.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(albumSource, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true
  } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, Blob, AbortController,
    require: () => ({ Component: () => value => value, ViewChild: () => () => {},
      inject: () => ({}), signal, input: signal, output: () => ({ emit() {} }), effect() {} }) });
  const album = new exports.AlbumComponent(), f = reuseOriginalFixture();
  album.originalPreview.set({ ...f.request.original, url: 'blob:album-original' });
  f.a.analyze = () => { throw new Error('Canvas failed'); };
  let work; album.useOriginal.emit = request => { work = f.a.reuseAlbumOriginal(request); };
  album.reuseOriginal(); assert.equal(album.originalBusy(), true);
  f.images[0].onload(); await work;
  assert.equal(album.originalBusy(), false);
  assert.ok(album.originalMessage().includes('Оригиналът е зареден, но локалният анализ'));
  assert.equal(album.originalPreview().url, 'blob:album-original');
  assert.equal(f.a.filename(), 'input.jpg');
});

const currentEyewear = [['yes','no'], ['no','yes'], ['auto','yes'], ['auto','no'], ['auto','uncertain'], ['auto','analyzing']];
for (const language of ['bg','en']) for (const style of ['preserve','illustrated']) for (const [mode, detected] of currentEyewear) {
  test(`album prompt uses current settings without restoring metadata (${language}/${style}/${mode}/${detected})`, () => {
    const a = fixture(); a.renderMode.set(style === 'preserve' ? 'illustrated' : 'preserve');
    a.glassesMode.set(mode === 'yes' ? 'no' : 'yes');
    const record = savedSettings(a), original = structuredClone(record);
    a.color.set('#2457A6'); a.renderMode.set(style); a.glassesMode.set(mode); a.glassesStatus.set(detected); a.promptLang.set(language);
    a.originalFile = new File(['current input'], 'current.jpg'); const file = a.originalFile, photo = a.preview(), seed = a.cloudSeed();
    const expected = a.defaultPrompt('en') + '\n\nKeep the expression dignified.';
    a.album.add = () => assert.fail('Must not save'); a.selectTemplate = () => assert.fail('Must not reload pose');
    assert.equal(a.reuseAlbumPrompt(record), true);
    assert.equal(a.englishPrompt(), expected); assert.equal(a.albumPromptWarnings().length, 0);
    assert.equal(a.promptLang(), language); assert.equal(a.interfaceLanguage, 'bg'); assert.equal(a.promptOpen(), true);
    assert.equal(a.color(), '#2457A6'); assert.equal(a.renderMode(), style); assert.equal(a.glassesMode(), mode); assert.equal(a.glassesStatus(), detected);
    assert.equal(a.preview(), photo); assert.equal(a.originalFile, file); assert.equal(a.cloudSeed(), seed);
    assert.deepEqual(record, original); assert.equal(a.processing(), false);
  });
}

for (const scenario of ['missing color', 'missing identity', 'missing pose', 'duplicate color', 'conflicting glasses', 'conflicting style', 'conflicting color', 'ambiguous color', 'conflicting pose', 'unsupported saved pose', 'unsupported current pose', 'invalid metadata', 'empty prompt']) {
  test(`ambiguous saved prompt is loaded unchanged with concrete warning: ${scenario}`, () => {
    const a = fixture(); let record = { ...savedSettings(a) };
    const parts = record.prompt.split('\n\n');
    if (scenario === 'missing color') record.prompt = record.prompt.replace(parts[4], 'Custom palette');
    if (scenario === 'missing identity') record.prompt = record.prompt.replace(parts[1], 'Custom identity');
    if (scenario === 'missing pose') record.prompt = record.prompt.replace(parts[7], 'Custom position');
    if (scenario === 'duplicate color') record.prompt += '\n\n' + parts[4];
    if (scenario === 'conflicting glasses') record.prompt += '\n\nRemove all eyewear.';
    if (scenario === 'conflicting style') record.prompt += '\n\nCompletely redraw the face as an illustration.';
    if (scenario === 'conflicting color') record.prompt += '\n\nMake the shirt crimson.';
    if (scenario === 'ambiguous color') record.prompt += '\n\nMake it blue.';
    if (scenario === 'conflicting pose') record.prompt += '\n\nRaise the other hand.';
    if (scenario === 'unsupported saved pose') record.pose = 'templates/unknown.png';
    if (scenario === 'unsupported current pose') a.selectedPose.set('templates/unknown.png');
    if (scenario === 'invalid metadata') record.glasses = undefined;
    if (scenario === 'empty prompt') record.prompt = '';
    a.color.set('#B62D3B'); a.renderMode.set('illustrated');
    assert.equal(a.reuseAlbumPrompt(record), true);
    assert.equal(a.englishPrompt(), record.prompt, 'No partial/destructive replacements');
    assert.ok(a.albumPromptWarnings().length > 0); assert.equal(a.color(), '#B62D3B'); assert.equal(a.renderMode(), 'illustrated');
    assert.ok(a.promptStatus()); assert.equal(a.promptOpen(), true);
  });
}

test('manual instructions and unrelated flag/background colors survive prompt adaptation byte-for-byte', () => {
  const a = fixture(); const manual = '\n\nKeep the expression dignified.\nFlag colors: white, green and red.\nBackground color: #123456.';
  const record = { ...savedSettings(a), prompt: a.defaultPrompt('en') + manual };
  a.color.set('#7C3A99'); a.glassesMode.set('no'); a.renderMode.set('illustrated');
  const expected = a.defaultPrompt('en') + manual;
  a.reuseAlbumPrompt(record); assert.equal(a.englishPrompt(), expected); assert.equal(a.albumPromptWarnings().length, 0);
});

for (const language of ['bg','en']) test(`prompt-only replacement refusal and active generation preserve state (${language})`, () => {
  let asks = 0;
  const a = fixture({ confirm: () => { asks++; return false; } }), record = savedSettings(a);
  a.promptLang.set(language); a.promptEdit.set('Unsaved EN');
  const before = [a.englishPrompt(),a.color(),a.glassesMode(),a.renderMode(),a.promptLang(),a.promptOpen(),a.preview(),a.cloudSeed(),a.reuseBaseline];
  assert.equal(a.reuseAlbumPrompt(record), false); assert.equal(asks, 1);
  assert.deepEqual([a.englishPrompt(),a.color(),a.glassesMode(),a.renderMode(),a.promptLang(),a.promptOpen(),a.preview(),a.cloudSeed(),a.reuseBaseline], before);
  a.processing.set(true); assert.equal(a.reuseAlbumPrompt(record), false); assert.equal(asks, 1);
  assert.equal(a.englishPrompt(), 'Unsaved EN'); assert.equal(a.albumPromptWarnings().length, 0);
});

test('accepting prompt-only reuse opens editor and explicitly submitted request uses adapted EN with BG preview', async () => {
  const requests = []; let confirmations = 0;
  const a = fixture({ confirm: () => { confirmations++; return true; },
    window: { setInterval: () => 1, clearInterval() {} },
    fetch: async (url, options) => { requests.push(options.body.get('prompt')); return Response.json({error:'mock'}, {status:400}); }
  });
  const record = savedSettings(a); a.promptEdit.set('Unsaved'); a.color.set('#2457A6');
  const expected = a.defaultPrompt('en') + '\n\nKeep the expression dignified.';
  a.reuseAlbumPrompt(record); assert.equal(confirmations, 1); assert.equal(requests.length, 0);
  assert.equal(a.promptLang(), 'bg'); assert.equal(a.promptOpen(), true);
  a.cloudReference = async () => new Blob(['mock reference'], {type:'image/png'});
  await a.generateCloud(); assert.deepEqual(requests, [expected]);
});

test('prompt-only reuse focuses the main editor after returning from preview', () => {
  const jobs = [], calls = [];
  const a = fixture({ queueMicrotask: job => jobs.push(job), document: { getElementById: id => {
    assert.equal(id, 'prompt-editor'); return { scrollIntoView: () => calls.push('scroll'), focus: () => calls.push('focus') };
  } } });
  const record = savedSettings(a); assert.equal(a.reuseAlbumPrompt(record), true);
  calls.push('preview closed'); jobs[0](); assert.deepEqual(calls, ['preview closed','scroll','focus']);
  assert.equal(a.promptLang(), 'bg'); assert.equal(a.promptOpen(), true);
});

for (const instruction of ['Make the garment black.', 'Make the clothing white.', 'Use grey apparel.',
  'Make the outfit yellow.', 'Make it brown.', 'Make the jacket orange.', 'Use pink fabric.',
  'Keep the background white and make the garment black.']) {
  test(`clothing/basic color conflict preserves entire saved prompt: ${instruction}`, () => {
    const a = fixture(), record = { ...savedSettings(a) };
    record.prompt += '\n\n' + instruction; const original = record.prompt;
    a.color.set('#2457A6'); a.renderMode.set('illustrated'); a.glassesMode.set('no');
    a.reuseAlbumPrompt(record);
    assert.equal(a.englishPrompt(), original); assert.equal(record.prompt, original);
    assert.ok(a.albumPromptWarnings().some(warning => warning.includes('цвят на носията')));
    assert.equal(a.color(), '#2457A6'); assert.equal(a.renderMode(), 'illustrated'); assert.equal(a.glassesMode(), 'no');
  });
}

test('expanded color detection keeps unrelated flag/background instructions eligible for adaptation', () => {
  const a = fixture(), manual = '\n\nKeep the flag white, green and red.\nMake the background black.';
  const record = { ...savedSettings(a), prompt: a.defaultPrompt('en') + manual };
  a.color.set('#7C3A99'); a.renderMode.set('illustrated');
  a.reuseAlbumPrompt(record);
  assert.equal(a.englishPrompt(), a.defaultPrompt('en') + manual);
  assert.equal(a.albumPromptWarnings().length, 0);
});

test('NOS-17 yellow-green regression preserves exact HEX/RGB and coherent BG/EN descriptions', () => {
  const a = fixture(); a.color.set('#d4ff00'); const c = a.colorInfo();
  assert.equal(c.hex, '#D4FF00'); assert.equal(c.rgb, 'RGB (212, 255, 0)');
  assert.equal(c.hueBg, 'жълто-зелено'); assert.equal(c.hueEn, 'yellow-green');
  assert.equal(c.bg, 'ярко силно наситено жълто-зелено');
  assert.equal(c.en, 'bright highly saturated yellow-green');
  for (const language of ['bg','en']) assert.ok(a.defaultPrompt(language).includes(c[language]));
});

const hexRGB = (r,g,b) => '#' + [r,g,b].map(n => n.toString(16).padStart(2,'0')).join('');
const hueEdges = [
  [[255,74,15],[255,75,15],[255,76,15], 'red','orange'],
  [[255,174,15],[255,175,15],[255,176,15], 'orange','yellow'],
  [[236,255,15],[235,255,15],[234,255,15], 'yellow','yellow-green'],
  [[136,255,15],[135,255,15],[134,255,15], 'yellow-green','green'],
  [[15,255,194],[15,255,195],[15,255,196], 'green','teal'],
  [[15,196,255],[15,195,255],[15,194,255], 'teal','blue'],
  [[74,15,255],[75,15,255],[76,15,255], 'blue','violet'],
  [[194,15,255],[195,15,255],[196,15,255], 'violet','magenta'],
  [[255,15,136],[255,15,135],[255,15,134], 'magenta','red']
];
for (const [before, edge, after, lower, upper] of hueEdges) test(`hue boundary ${lower}/${upper} is continuous and lower-inclusive`, () => {
  const a = fixture();
  for (const [rgb, expected] of [[before,lower],[edge,upper],[after,upper]]) {
    a.color.set(hexRGB(...rgb)); assert.equal(a.colorInfo().hueEn, expected, rgb.join(','));
    assert.equal(a.colorInfo().rgb, 'RGB (' + rgb.join(', ') + ')');
  }
});

for (const [max,min,expected] of [[60,40,'muted'],[61,39,'moderately saturated'],[70,30,'moderately saturated'],
  [71,29,'softly saturated'],[88,12,'softly saturated'],[89,11,'highly saturated'],[90,10,'highly saturated']]) {
  test(`HSL saturation interval at max/min ${max}/${min}`, () => {
    const a=fixture(); a.color.set(hexRGB(max-3,max,min));
    assert.ok(a.colorInfo().en.includes(expected), a.colorInfo().en);
    const bg={muted:'приглушено','moderately saturated':'умерено наситено','softly saturated':'меко наситено','highly saturated':'силно наситено'};
    assert.ok(a.colorInfo().bg.includes(bg[expected]),a.colorInfo().bg);
    assert.ok(!a.colorInfo().en.includes('bright'), 'Dark saturated colors must not be called bright');
  });
}

test('achromatic colors have no invented hue or saturation; shorthand stays exact', () => {
  const a=fixture();
  for (const [hex,bg,en] of [['#000','черно','black'],['#fff','бяло','white'],['#808080','сиво','gray']]) {
    a.color.set(hex); const c=a.colorInfo(); assert.equal(c.hueBg,bg); assert.equal(c.hueEn,en);
    assert.ok(!/saturated|red/.test(c.en)); assert.ok(!/наситено|червено/.test(c.bg));
  }
  a.color.set('#df0'); assert.equal(a.colorInfo().hex,'#DDFF00'); assert.equal(a.colorInfo().rgb,'RGB (221, 255, 0)');
  a.color.set('#ff0001'); assert.equal(a.colorInfo().hueEn,'red');
  a.color.set('#ff0100'); assert.equal(a.colorInfo().hueEn,'red');
});

test('brightness differentiates high-value vivid colors from dark saturated and very light colors', () => {
  const a=fixture();
  for(const [hex,tone] of [['#AACB00','medium'],['#ABCC00','bright'],['#4A5900','very dark'],['#F5FFCC','very light']]){
    a.color.set(hex); assert.ok(a.colorInfo().en.startsWith(tone+' '),a.colorInfo().en);
    assert.ok(a.colorInfo().en.includes('highly saturated'));
  }
  for(const [hex,en,bg] of [['#FFFF00','yellow','жълто'],['#D4FF00','yellow-green','жълто-зелено'],['#00FF00','green','зелено']]){
    a.color.set(hex); assert.equal(a.colorInfo().hueEn,en); assert.equal(a.colorInfo().hueBg,bg);
  }
});

for (const language of ['bg','en']) test(`saved prompt color adaptation uses yellow-green description (${language})`, () => {
  const a=fixture(), record=savedSettings(a); a.promptLang.set(language);
  a.reuseAlbumSettings(record); a.setColor('#D4FF00');
  assert.ok(a.englishPrompt().includes('bright highly saturated yellow-green (#D4FF00, RGB (212, 255, 0))'));
  assert.ok(a.englishPrompt().includes('Maintain the selected yellow-green hue'));
  assert.ok(a.englishPrompt().endsWith('Keep the expression dignified.'));
  assert.equal(a.reuseWarning(),false); assert.equal(a.promptLang(),language); assert.equal(a.interfaceLanguage,'bg');
  const b=fixture(); b.color.set('#D4FF00'); b.reuseAlbumPrompt(record);
  assert.ok(b.englishPrompt().includes('bright highly saturated yellow-green')); assert.equal(b.albumPromptWarnings().length,0);
});

for (const style of ['preserve','illustrated']) for (const [hex,rgb] of [
  ['#FF0000','RGB (255, 0, 0)'],['#212A18','RGB (33, 42, 24)'],['#FFFFFF','RGB (255, 255, 255)']]) {
  test(`NOS-18 whole-shirt instructions: ${style} ${hex}`, () => {
    const a=fixture(); a.color.set(hex); a.renderMode.set(style);
    for(const lang of ['bg','en']){
      const prompt=a.defaultPrompt(lang), old=a.defaultPrompt(lang,false,true);
      assert.ok(prompt.includes(hex)); assert.ok(prompt.includes(rgb));
      const blocks=prompt.split('\n\n'), oldBlocks=old.split('\n\n');
      assert.deepEqual(blocks.filter((_,i)=>i!==5),oldBlocks.filter((_,i)=>i!==5));
      if(lang==='en'){
        assert.match(blocks[5],/selected HEX\/RGB color takes priority over the original base-fabric color in the second reference image/);
        assert.match(blocks[5],/entire base fabric.*front and both sleeves/);
        assert.match(blocks[5],/Leave no white fabric unless the selected color is white/);
        assert.match(blocks[5],/same hue.*slightly darker shade/);
        assert.match(blocks[5],/Preserve the original red embroidery and decorative patterns/);
        assert.match(blocks[5],/not to embroidery, decorative elements, the flag or other accessories/);
      }else{
        assert.match(blocks[5],/HEX\/RGB цвят има приоритет над оригиналния цвят.*второто референтно изображение/);
        assert.match(blocks[5],/цялата основна материя.*предницата и двата ръкава/);
        assert.match(blocks[5],/Не оставяй бял плат, освен когато избраният цвят е бяло/);
        assert.match(blocks[5],/същия нюанс.*малко по-тъмен/);
        assert.match(blocks[5],/Запази оригиналната червена бродерия и декоративните шарки/);
        assert.match(blocks[5],/а не до шевиците, декоративните елементи, знамето или останалите аксесоари/);
      }
    }
  });
}

for(const legacyColor of [false,true])for(const style of ['preserve','illustrated'])for(const lang of ['bg','en']){
  test(`NOS-18 migrates exact old clothing rules: legacyColor=${legacyColor}, ${style}, ${lang}`,()=>{
    const a=fixture(); a.color.set('#D4FF00');a.renderMode.set(style);a.promptLang.set(lang);
    const manual='\n\nKeep the expression dignified.';
    const record=Object.freeze({...savedSettings(a),prompt:a.defaultPrompt('en',legacyColor,true)+manual});
    const original=record.prompt;
    a.reuseAlbumSettings(record);a.setColor('#FF0000');
    assert.equal(a.englishPrompt(),a.defaultPrompt('en')+manual);assert.equal(a.reuseWarning(),false);
    assert.equal(a.promptLang(),lang);assert.equal(a.interfaceLanguage,'bg');
    a.reuseAlbumPrompt(record);
    assert.equal(a.englishPrompt(),a.defaultPrompt('en')+manual);assert.equal(a.albumPromptWarnings().length,0);
    assert.equal(a.promptLang(),lang);assert.equal(record.prompt,original);
  });
}

for(const mutation of [p=>p.replace('both sleeves','one sleeve'),p=>p+'\n\n'+p.split('\n\n')[5],
  p=>p+'\n\nKeep the fabric white.',p=>p+'\n\nUse pink apparel.']){
  test('NOS-18 ambiguous clothing instructions are preserved with Bulgarian warnings',()=>{
    const a=fixture();a.promptLang.set('bg');
    const record={...savedSettings(a),prompt:mutation(a.defaultPrompt('en'))};
    a.reuseAlbumSettings(record);a.setColor('#FF0000');
    assert.equal(a.englishPrompt(),record.prompt);assert.equal(a.reuseWarning(),true);
    a.reuseAlbumPrompt(record);assert.equal(a.englishPrompt(),record.prompt);
    assert.ok(a.albumPromptWarnings().some(w=>w.includes('цвят на носията')));
    assert.equal(a.promptLang(),'bg');assert.equal(a.interfaceLanguage,'bg');
  });
}

for (const [hex,legacy] of [['#D4FF00','Use medium vivid and highly saturated green (#D4FF00, RGB (212, 255, 0)) as the primary costume color. Maintain the selected green hue; do not shift it to another color family.'],
 ['#FF0000','Use medium vivid and highly saturated red (#FF0000, RGB (255, 0, 0)) as the primary costume color. Maintain the selected red hue; do not shift it to another color family.']]) {
  test(`pre-NOS-17 saved color wording remains safely adaptable: ${hex}`, () => {
    const a=fixture(); a.color.set(hex);
    const current=a.defaultPrompt('en').split('\n\n')[4];
    const record={...savedSettings(a),prompt:a.defaultPrompt('en').replace(current,legacy)+'\n\nKeep the expression dignified.'};
    const original=record.prompt;
    a.reuseAlbumSettings(record); a.setColor('#D4FF00');
    // Choosing the same color is intentionally a no-op; change to another color first.
    a.setColor('#2457A6');
    assert.equal(a.reuseWarning(),false); assert.ok(a.englishPrompt().includes(a.colorInfo().en));
    const b=fixture(); b.color.set('#D4FF00'); b.reuseAlbumPrompt(record);
    assert.equal(b.albumPromptWarnings().length,0);
    assert.equal(b.englishPrompt(),b.defaultPrompt('en')+'\n\nKeep the expression dignified.');
    assert.equal(record.prompt,original);
  });
}


for (const language of ['bg', 'en']) for (const hex of ['#212A18', '#FF0000', '#FFFFFF']) {
  for (const [mode, detected] of currentEyewear) test('NOS-22 bounded illustration ' + [language, hex, mode, detected].join('/'), () => {
    const a = fixture(); a.renderMode.set('illustrated'); a.color.set(hex);
    a.glassesMode.set(mode); a.glassesStatus.set(detected); a.promptLang.set(language);
    const en = a.defaultPrompt('en'), bg = a.defaultPrompt('bg');
    assert.match(en, /Redraw only the face and hair/);
    assert.match(en, /mandatory base for the body, exact pose, costume, garment cuts, embroidery and accessories/);
    assert.match(en, /without redrawing, redesigning or replacing them/);
    assert.match(en, /selected color never applies to the flag/);
    assert.match(en, /white, green and red from top to bottom/);
    assert.match(en, /without yellow, green or blue tint/);
    assert.match(bg, /Прерисувай само лицето и косата/);
    assert.match(bg, /бяла, зелена и червена отгоре надолу/);
    assert.match(bg, /без жълт, зелен или син оттенък/);
    assert.ok(en.includes(a.glassesInstruction('en'))); assert.ok(bg.includes(a.glassesInstruction('bg')));
    assert.ok(en.includes(hex)); assert.ok(bg.includes(hex));
    assert.doesNotMatch(en, /entire person from scratch|Recreate the face, hair, body and clothing/);
    assert.equal(a.interfaceLanguage, 'bg'); assert.equal(a.englishPrompt(), en);
  });
}

for (const lang of ['bg','en']) for (const legacyColor of [false,true]) for (const legacyClothing of [false,true]) {
  test('NOS-22 migrates exact historical identity and preserves manual text ' + [lang,legacyColor,legacyClothing].join('/'), () => {
    const a=fixture(); a.renderMode.set('illustrated'); a.color.set('#212A18');
    const manual='\n\nKeep the expression dignified.';
    const record=savedSettings(a,{prompt:a.defaultPrompt('en',legacyColor,legacyClothing,true)+manual});
    a.promptLang.set(lang); a.color.set('#FF0000');
    assert.equal(a.reuseAlbumPrompt(record),true);
    assert.equal(a.englishPrompt(),a.defaultPrompt('en')+manual);
    assert.equal(a.albumPromptWarnings().length,0); assert.equal(a.promptLang(),lang);
  });
}
for (const lang of ['bg','en']) test('NOS-22 warns on modified historical identity without losing edits '+lang,()=>{
  const a=fixture(); a.renderMode.set('illustrated'); a.promptLang.set(lang);
  const record=savedSettings(a,{prompt:a.defaultPrompt('en',false,false,true).replace('entire person','whole person')+'\n\nKeep my custom detail.'});
  a.reuseAlbumPrompt(record); assert.equal(a.englishPrompt(),record.prompt);
  assert.ok(a.albumPromptWarnings().length>0); assert.equal(a.promptLang(),lang);
});
for(const legacyIdentity of [false,true])test('NOS-22 color adaptation retains known illustrated identity '+legacyIdentity,()=>{
  const a=fixture();a.renderMode.set('illustrated');
  const record=savedSettings(a,{prompt:a.defaultPrompt('en',false,false,legacyIdentity)});
  a.reuseAlbumSettings(record);a.setColor('#212A18');
  assert.equal(a.reuseWarning(),false);
  assert.equal(a.englishPrompt(),a.defaultPrompt('en',false,false,legacyIdentity));
});

for (const lang of ['bg','en']) for (const hex of ['#212A18','#FF0000','#FFFFFF']) {
  test(`NOS-22 QA shirt priority is isolated (${lang}/${hex})`, () => {
    const a=fixture(); a.renderMode.set('illustrated'); a.color.set(hex);
    const current=a.defaultPrompt(lang), previous=a.defaultPrompt(lang,false,false,false,true);
    const shirt=lang==='bg'?'- Риза:':'- Shirt:';
    const currentLines=current.split('\n'), previousLines=previous.split('\n');
    assert.deepEqual(currentLines.filter(line=>!line.startsWith(shirt)),previousLines.filter(line=>!line.startsWith(shirt)));
    const instruction=currentLines.find(line=>line.startsWith(shirt));
    if(lang==='bg') {
      assert.match(instruction,/задължително и има приоритет над всички инструкции за запазване на шаблона и носията/);
      assert.match(instruction,/предницата и двата ръкава/);
      assert.match(instruction,/Запази кройката и шевиците/);
      assert.match(instruction,/Не оцветявай шевиците/);
    } else {
      assert.match(instruction,/mandatory and takes priority over all instructions to preserve the template and costume/);
      assert.match(instruction,/the front and both sleeves/);
      assert.match(instruction,/Preserve the cut and embroidery/);
      assert.match(instruction,/Do not recolor the embroidery/);
    }
    assert.ok(current.includes(hex));
    a.renderMode.set('preserve');
    assert.equal(a.defaultPrompt(lang),a.defaultPrompt(lang,false,false,false,true));
  });
}
for (const lang of ['bg','en']) for (const legacyIdentity of [false,true]) {
  test(`NOS-22 QA adapts previous shirt block safely (${lang}/${legacyIdentity})`,()=>{
    const a=fixture();a.renderMode.set('illustrated');a.color.set('#212A18');a.promptLang.set(lang);
    const manual='\n\nKeep the expression dignified.';
    const record=savedSettings(a,{prompt:a.defaultPrompt('en',false,false,legacyIdentity,true)+manual});
    a.color.set('#FF0000');a.reuseAlbumPrompt(record);
    assert.equal(a.englishPrompt(),a.defaultPrompt('en')+manual);
    assert.equal(a.albumPromptWarnings().length,0);assert.equal(a.promptLang(),lang);
    a.promptEdit.set(null);a.reuseAlbumSettings(record);a.setColor('#FFFFFF');
    assert.equal(a.reuseWarning(),false);
    assert.equal(a.englishPrompt(),a.defaultPrompt('en',false,false,legacyIdentity)+manual);
    assert.equal(a.promptLang(),lang);
  });
}
test('NOS-22 QA preserves ambiguous historical shirt edits with a warning',()=>{
  const a=fixture();a.renderMode.set('illustrated');
  const record=savedSettings(a,{prompt:a.defaultPrompt('en',false,false,false,true).replace('Leave no white fabric','Leave some white fabric')});
  a.reuseAlbumPrompt(record);assert.equal(a.englishPrompt(),record.prompt);
  assert.ok(a.albumPromptWarnings().length>0);
});

for(const hex of ['#212A18','#212a18'])test('NOS-26 exact approved swatch '+hex,()=>{
  const a=fixture();a.color.set(hex);const c=a.colorInfo();
  assert.equal(c.hex,'#212A18');assert.equal(c.rgb,'RGB (33, 42, 24)');
  assert.equal(c.en,'very dark olive green, almost black');assert.equal(c.hueEn,'olive green');
  assert.equal(c.bg,'много тъмно маслиненозелено, почти черно');
  assert.equal(a.colorInfo('kiwi').en,'very dark moderately saturated yellow-green');
});
for(const hex of ['#FF0000','#212A17','#212A19','#202A18','#222A18','#D4FF00','#FFFFFF','#000000']){
  test('NOS-26 leaves other color descriptions unchanged '+hex,()=>{
    const a=fixture();a.color.set(hex);
    assert.deepEqual({...a.colorInfo()},{...a.colorInfo('kiwi')});
    if(hex==='#FF0000'){
      assert.equal(a.colorInfo().en,'bright highly saturated red');
      assert.equal(a.colorInfo().rgb,'RGB (255, 0, 0)');
    }
  });
}
for(const lang of ['bg','en'])for(const style of ['preserve','illustrated']){
  test(`NOS-26 approved wording and safe legacy reuse (${lang}/${style})`,()=>{
    const a=fixture();a.color.set('#212A18');a.renderMode.set(style);a.promptLang.set(lang);
    const en=a.defaultPrompt('en'),bg=a.defaultPrompt('bg');
    assert.match(en,/very dark olive green, almost black \(#212A18, RGB \(33, 42, 24\)\)/);
    assert.match(en,/Maintain the selected olive green hue/);
    assert.match(bg,/много тъмно маслиненозелено, почти черно \(#212A18, RGB \(33, 42, 24\)\)/);
    const manual='\n\nKeep the expression dignified.';
    const record=savedSettings(a,{prompt:a.defaultPrompt('en','kiwi')+manual});
    a.reuseAlbumSettings(record);
    assert.equal(a.englishPrompt(),record.prompt);assert.equal(a.promptLang(),lang);
    a.promptEdit.set(null);a.reuseAlbumPrompt(record);
    assert.equal(a.englishPrompt(),en+manual);assert.equal(a.albumPromptWarnings().length,0);
    assert.equal(a.interfaceLanguage,'bg');assert.equal(a.promptLang(),lang);
    a.promptEdit.set(null);a.reuseAlbumSettings(record);a.setColor('#FF0000');
    assert.equal(a.reuseWarning(),false);
    assert.equal(a.englishPrompt(),a.defaultPrompt('en')+manual);
    a.color.set('#212A18');
    const changed={...record,prompt:record.prompt.replace('very dark moderately saturated','custom dark')};
    a.promptEdit.set(null);a.reuseAlbumPrompt(changed);
    assert.equal(a.englishPrompt(),changed.prompt);assert.ok(a.albumPromptWarnings().length>0);
  });
}
