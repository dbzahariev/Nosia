import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('./main.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
const app = tree.statements.find(node => ts.isClassDeclaration(node) && node.name.text === 'App');
// Execute the actual component methods without bootstrapping Angular, loading models,
// or making network requests. No production prompt logic is duplicated here.
const methods = app.members.filter(node => ts.isMethodDeclaration(node) &&
  ['defaultPrompt', 'glassesInstruction', 'englishPrompt', 'colorInfo', 'setRenderMode', 'generateCloud', 'cloudReference', 'adminRequest'].includes(node.name.getText(tree)));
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
    FormData, Blob, Date, Error, crypto,
    fetch() { throw new Error('Unmocked network request forbidden'); },
    ...globals
  });
  return Object.assign(new App(), {
    version: '0.14.0', album: { add: async () => {} }, albumSaveFailed: signal(false),
    color: signal('#273731'), renderMode: signal('preserve'),
    glassesMode: signal('auto'), glassesStatus: signal('uncertain'),
    promptEdit: signal(null), promptStatus: signal(''),
    preview: signal('original-fixture'), templateUrl: signal('templates/pose-01.png'),
    processing: signal(false), cloudError: signal(''), resultUrl: signal(''),
    cloudSeed: signal(''), elapsed: signal(0), stage: signal(''),
    pending: 1, templateToken: 1, localCloud: true
  });
}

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
        assert.match(en, /Completely redraw the entire person from scratch/);
        assert.match(en, /Do not retain photographic textures/);
        assert.match(bg, /Прерисувай целия човек от нулата/);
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
  assert.match(a.englishPrompt(), /Completely redraw/);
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
  assert.match(source, /\(click\)="promptEdit\.set\(null\)"/);
  assert.match(source, /constructor\(\) \{ this\.selectTemplate\(this\.poses\[0\]\); \}/);
  assert.match(source, /readonly poses = \['templates\/pose-01\.png'/);
});

test('package and lock versions drive browser title and application header', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url)));
  assert.equal(pkg.version, '0.14.0'); assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(source, /const version = packageInfo\.version/);
  assert.match(source, /document\.title = 'Nosia – v' \+ version/);
  assert.ok(source.includes('v{{version}} · PREVIEW'));
});


function successfulGeneration(options = {}) {
  const saved = []; const revoked = []; let resolveResponse;
  const response = new Promise(resolve => { resolveResponse = resolve; });
  const a = fixture({
    window: { setInterval: () => 1, clearInterval() {} },
    fetch: async () => response,
    URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL: url => revoked.push(url) },
    Image: class { naturalWidth=10; naturalHeight=10; async decode() { if(options.decodeFailure) throw new Error('Bad image'); } },
    document: { createElement: () => ({ getContext: () => ({drawImage(){}}), toDataURL: () => 'data:image/png;base64,preview' }) }
  });
  a.cloudReference = async () => new Blob(['mock reference'],{type:'image/png'});
  a.album = { add: async input => { if(options.storageFailure) throw new Error('QuotaExceededError'); saved.push(input); } };
  return {a,saved,revoked,finish: (status=200) => resolveResponse(new Response(new Blob(['original result bytes'],{type:'image/webp'}),{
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
  assert.equal(record.appVersion,'0.14.0');assert.ok(Number.isFinite(Date.parse(record.generatedAt)));
  assert.equal(record.image.type,'image/webp');assert.equal(await record.image.text(),'original result bytes');
  assert.equal(Object.keys(record).some(key=>/original|secret|token|key/i.test(key)),false);
  assert.ok(a.resultUrl());assert.equal(a.albumSaveFailed(),false);assert.deepEqual(revoked,['blob:fixture']);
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
