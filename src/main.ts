import { describeColor } from './color-description';
import { FaceDetector, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { Component, computed, signal, OnDestroy, isDevMode, inject } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import packageInfo from '../package.json';
import { AlbumComponent, OriginalReuseRequest } from './album.component';
import { AlbumMetadata, AlbumRecord, AlbumService } from './album.service';
import { PromptEditorComponent } from './prompt-editor/prompt-editor.component';
import { DictionaryAdminComponent } from './dictionary-admin/dictionary-admin.component';
import { DictionaryIndex, DictionaryRepository, fallbackDictionary } from './command-analysis/dictionary';
import type { CommandDictionary } from './command-analysis/models';
import { applyEdit, createDocument, documentKey, proposeEdit, reconcileDocument, setGlassesModeDocument } from './prompt-editor/editor';
import type { EditorTransaction, PromptDocument, TemplateCatalog, TextPair } from './prompt-editor/models';
type OrtSession = {inputNames:string[];outputNames:string[];run(feeds:Record<string,unknown>):Promise<Record<string,{data:ArrayLike<number>}>>};
type EditorSnapshot={promptEdit:string|null;promptBgEdit:string|null;editorOwned:PromptDocument|null;editorStyle:string;editorColor:string;
 reusingSettings:boolean;reuseBaseline:string|null;reuseWarning:boolean;albumPromptWarnings:string[];promptStatus:string;color:string;glassesMode:'auto'|'yes'|'no'};
type TestUser = 'test_user_dev'|'test_user_prod';
type AdminLimits = {day:string; revision:number; dailyLimit:number; total:number; users:{userId:TestUser;limit:number;used:number;remaining:number}[]};
type OrtRuntime = {env:{wasm:{numThreads:number}};InferenceSession:{create(url:string,options:{executionProviders:string[]}):Promise<OrtSession>};Tensor:new(type:string,data:Float32Array,dims:number[])=>unknown};
let runtimePromise:Promise<OrtRuntime>|undefined;
let styleSession:Promise<OrtSession>|undefined;
function loadOrt():Promise<OrtRuntime>{
 return runtimePromise??=new Promise<OrtRuntime>((resolve,reject)=>{
 const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.11.0/dist/ort.js';
 script.onload=()=>{const ort=(window as unknown as {ort:OrtRuntime}).ort;if(!ort){reject(new Error('ONNX не се зареди.'));return;}ort.env.wasm.numThreads=1;resolve(ort);};
 script.onerror=()=>{script.remove();reject(new Error('ONNX не може да се зареди.'));};document.head.appendChild(script);
 }).catch(e=>{runtimePromise=undefined;throw e;});
}
async function stylizeHead(cut:HTMLCanvasElement){
 const ort=await loadOrt();
 const session=await(styleSession??=ort.InferenceSession.create('https://josephrocca.github.io/anime-gan-v2-web/anime-gan-v2.onnx',{executionProviders:['wasm']}).catch(e=>{styleSession=undefined;throw e;}));
 const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d')!;
 const scale=512/Math.max(cut.width,cut.height),w=Math.round(cut.width*scale),h=Math.round(cut.height*scale),x=Math.floor((512-w)/2),y=Math.floor((512-h)/2);
 g.fillStyle='#888';g.fillRect(0,0,512,512);g.drawImage(cut,x,y,w,h);
 const n=512*512,d=g.getImageData(0,0,512,512).data,t=new Float32Array(n*3);
 for(let i=0;i<n;i++)for(let k=0;k<3;k++)t[k*n+i]=d[i*4+k]/127.5-1;
 const result=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',t,[1,3,512,512])});
 const a=result[session.outputNames[0]].data;if(a.length!==n*3)throw new Error('Неочакван AI резултат.');
 const pixels=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++){for(let k=0;k<3;k++)pixels[i*4+k]=(a[k*n+i]+1)*127.5;pixels[i*4+3]=255;}
 g.putImageData(new ImageData(pixels,512,512),0,0);
 const ctx=cut.getContext('2d')!;ctx.clearRect(0,0,cut.width,cut.height);ctx.drawImage(c,x,y,w,h,0,0,cut.width,cut.height);
}

const version = packageInfo.version;
document.title = 'Nosia – v' + version;

@Component({
 selector: 'app-root',
 imports: [AlbumComponent,PromptEditorComponent,DictionaryAdminComponent],
 template: `
 <main class="min-h-screen text-green-50" style="background:#000a03;">
 <header class="border-b border-green-800 px-6 py-5 flex justify-between items-center w-full">
 <span class="inline-flex items-center gap-3" aria-label="НОСИЯ"><svg viewBox="0 0 40 40" class="w-8 h-8 shrink-0" aria-hidden="true"><path d="M0 20L20 0 40 20 20 40Z M8 20L20 8 32 20 20 32Z" fill="#47944e" fill-rule="evenodd"/><path d="M13 20L20 13 27 20 20 27Z" fill="#c9a65b"/><path d="M0 0h8v8H0M32 0h8v8h-8M0 32h8v8H0M32 32h8v8h-8" fill="#a8cf72"/></svg><span class="font-black leading-none whitespace-nowrap" style="font-size:clamp(22px,3vw,32px)"><span style="color:#f2f2e8">НО</span><span style="color:#47944e">СИ</span><span style="color:#c74b45;font-size:1.256410256em">Я</span></span></span><span class="text-xs text-green-300">v{{version}} · ПРЕГЛЕД</span>
 </header>
 @if(devAdmin){
 <aside class="mx-5 mt-5 rounded-xl border border-amber-700 bg-green-950/70" aria-label="Локална администрация">
  <button type="button" class="block w-full rounded-xl p-5 text-left font-bold text-amber-200" [attr.aria-expanded]="adminOpen()" aria-controls="dev-admin-content" (click)="toggleAdmin()">Административен панел · DEV</button>
  @if(adminOpen()){
   <div id="dev-admin-content" class="px-5 pb-5">
   <nosia-dictionary-admin (changed)="loadDictionary()" />
   <p class="mt-3 text-sm text-green-200">Отделни дневни лимити за DEV и PROD. Промените важат веднага и запазват използваните генерации. Въведи 0, за да спреш даден профил.</p>
   @if(adminSnapshot(); as snapshot){
    <p class="mt-3 text-sm text-green-200">Ден: {{snapshot.day}} (UTC) · Общ бюджет: {{snapshot.total}} / {{snapshot.dailyLimit}}. Защитата за Neurons продължава да важи.</p>
   }
    <div class="mt-4 grid sm:grid-cols-2 gap-3">
     @for(userId of adminUsers; track userId){
      <div class="rounded-lg border border-green-800 p-4">
       <strong class="block">{{userId}}</strong>
       @if(adminUserStats(userId); as user){<p class="my-2 text-sm text-green-200">Приложен лимит: {{user.limit}} · Използвани: {{user.used}} · Остават: {{user.remaining}}</p>}
       @else{<p class="my-2 text-sm text-green-200">Данните още не са заредени.</p>}
       <label class="text-sm">Нов дневен лимит<input type="number" min="0" [max]="adminSnapshot()?.dailyLimit ?? 50" step="1" [attr.aria-label]="'Дневен лимит за ' + userId" class="ml-3 w-24 rounded border border-green-700 bg-[#000a03] px-3 py-2" [value]="adminLoaded() ? adminDraft()[userId] : ''" [disabled]="adminBusy() || !adminLoaded()" (input)="editAdminLimit(userId,$any($event.target).value)"></label>
      </div>
     }
    </div>
   <div class="mt-4 flex flex-wrap items-end gap-3">
    <button type="button" class="rounded border border-green-700 px-4 py-2" (click)="loadAdmin()" [disabled]="adminBusy()">Обнови</button>
    <button type="button" class="rounded bg-[#47944e] px-4 py-2 font-bold" (click)="saveAdmin()" [disabled]="adminBusy() || !adminLoaded() || !adminDraftValid()">{{adminBusy() ? 'Изчаквай…' : 'Запази двата лимита'}}</button>
   </div>
   @if(adminLoaded() && !adminDraftValid()){<p class="mt-3 text-sm text-amber-200">Въведи цели числа между 0 и общия дневен лимит.</p>}
   <p role="status" class="mt-2 text-sm text-green-200">{{adminMessage()}}</p>
   @if(adminError()){<p role="alert" class="mt-2 text-sm text-red-300">{{adminError()}}</p>}
   </div>
  }
 </aside>
 }
 <section class="w-full px-5 py-8">
 <div class="text-center mb-8">
 <svg viewBox="0 0 280 32" class="w-64 max-w-full mx-auto" aria-hidden="true"><defs><pattern id="folk" width="56" height="32" patternUnits="userSpaceOnUse"><path d="M0 16h6v-4h6V8h6V4h10V0h4v4h10v4h6v4h6v4h2v4h-8v4h-6v4H32v4h-4v-4H18v-4h-6v-4H6v-4Z" fill="#47944e"/><path d="M18 16l12-10 12 10-12 10Z" fill="#000a03"/><path d="M24 16l6-6 6 6-6 6Z" fill="#c9a65b"/><path d="M0 0h8v4H4v4H0M56 32h-8v-4h4v-4h4" fill="#c9a65b"/></pattern></defs><rect width="280" height="32" fill="url(#folk)"/></svg>
 <p class="text-xs tracking-[.3em] text-amber-300 mt-4">БЪЛГАРСКИ ДУХ · БОЙНА АРЕНА</p>
 <h1 class="text-4xl md:text-6xl font-black text-[#a8cf72] mt-3">Фолклорна арена</h1>
 <p class="text-green-200 mt-3">Влез в арената. Създай своя герой.</p>
 </div>
 <div class="grid md:grid-cols-2 gap-5">
 <section id="generation-preparation" tabindex="-1" class="rounded-xl border border-green-700 bg-green-950/70 p-5 flex flex-col">
 <h2 class="text-lime-300 font-bold tracking-wider mb-4">01 / ТВОЯТ ГЕРОЙ</h2>
 <input #picker type="file" accept="image/png,image/jpeg,image/webp" class="hidden" (change)="choose(picker.files?.item(0)); picker.value = ''">
 <button type="button" (click)="picking() ? null : picker.click()" (dragover)="drag($event,true)" (dragleave)="drag($event,false)" (drop)="drop($event)" class="w-full flex-1 min-h-64 rounded-lg border-2 border-dashed border-green-700 hover:border-lime-400 bg-black/20 flex flex-col items-center justify-center p-4">
 @if(preview()){<img [src]="preview()" alt="Твоят герой" class="max-h-64 max-w-full object-contain" (pointermove)="moveLens($event)" (pointerleave)="lens.set(null)" (click)="pickPixel($event)"><span class="text-xs mt-2">{{filename()}}</span>}
 @else{<span class="text-5xl text-lime-400">＋</span><span class="mt-3 font-bold">Добави изображение</span><span class="text-sm text-green-300 mt-2">Пусни файл или натисни тук</span>}
 </button>
 @if(preview() || reusingSettings()){<div class="flex items-center gap-3 flex-wrap mt-4"><input type="color" aria-label="Характерен цвят" aria-describedby="shared-color-help" [value]="color()" (input)="setColor($any($event.target).value)"><span>{{colorInfo().hex}}</span><span class="text-sm text-green-200">{{colorInfo().bg}}</span><span class="text-xs text-green-400">{{colorInfo().rgb}}</span><span id="shared-color-help" class="text-xs text-green-300">Общ цвят за ризата и панталона.</span>@if(editorDocument().controls.colors.shirt!==editorDocument().controls.colors.trousers){<button data-testid="apply-shared-color" type="button" (click)="setColor(color())" class="text-sm underline">Приложи общия цвят и за двете дрехи</button>}@for(swatch of palette();track swatch){<button type="button" [style.background-color]="swatch" [attr.aria-label]="swatch" (click)="setColor(swatch)" class="w-7 h-7 rounded border border-green-400"></button>}<button type="button" (click)="clear()" class="text-sm underline">Премахни</button></div>}
 @if(preview() || reusingSettings()){
 <div class="mt-4 rounded-lg border border-green-800 bg-black/20 p-3">
  <div class="flex flex-wrap items-center justify-between gap-2"><strong class="text-green-100 text-sm">Локален анализ на очилата</strong><span class="text-xs" [class.text-lime-300]="glassesStatus()==='yes'" [class.text-green-300]="glassesStatus()==='no'" [class.text-amber-300]="glassesStatus()==='analyzing'||glassesStatus()==='uncertain'">{{glassesLabel()}}</span></div>
  @if(glassesStatus()==='analyzing'){<p class="text-xs text-green-300 mt-2">Проверявам областта около очите…</p>}
  @if(glassesStatus()==='yes'||glassesStatus()==='no'){<p class="text-xs text-green-300 mt-2">Предварителна оценка: {{glassesConfidence()}}% увереност. Анализът се изпълнява на устройството.</p>}
  @if(glassesStatus()==='uncertain'){<p class="text-xs text-amber-200 mt-2">{{glassesMessage()}}</p>}
  <div class="flex flex-wrap gap-2 mt-3" role="group" aria-label="Потвърди наличие на очила">
   <button type="button" (click)="setGlassesMode('auto')" [attr.aria-pressed]="glassesMode()==='auto'" [style.background]="glassesMode()==='auto'?'#47944e':'transparent'" class="rounded border border-green-700 px-3 py-1 text-xs">Автоматично</button>
   <button type="button" (click)="setGlassesMode('yes')" [attr.aria-pressed]="glassesMode()==='yes'" [style.background]="glassesMode()==='yes'?'#47944e':'transparent'" class="rounded border border-green-700 px-3 py-1 text-xs">Има очила</button>
   <button type="button" (click)="setGlassesMode('no')" [attr.aria-pressed]="glassesMode()==='no'" [style.background]="glassesMode()==='no'?'#47944e':'transparent'" class="rounded border border-green-700 px-3 py-1 text-xs">Няма очила</button>
  </div>
 </div>
 } 
 @if(error()){<p role="alert" class="text-red-300 mt-3">{{error()}}</p>}
 </section>
 <section class="rounded-xl border border-green-700 bg-green-950/70 p-5">
 <h2 class="text-lime-300 font-bold tracking-wider mb-4">02 / ИЗБЕРИ ПОЗА</h2>
 <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
 <button type="button" (click)="selectTemplate(poses[0])" [attr.aria-pressed]="selectedPose()===poses[0]" [style.border]="selectedPose()===poses[0] ? '2px solid #8bc76a' : '1px solid #14532d'" [style.box-shadow]="selectedPose()===poses[0] ? '0 0 22px #47944e66' : 'none'" [style.background]="selectedPose()===poses[0] ? 'linear-gradient(to bottom,#47944e,#153a24)' : 'rgba(0,0,0,.2)'" class="rounded-lg p-3 transition-all cursor-pointer"><img src="templates/pose-01.png" alt="Знаменосец" class="h-32 w-full object-contain"><span class="block text-green-50 font-bold text-sm mt-2">Знаменосец</span><span class="block text-[10px] mt-1" [class.text-lime-300]="selectedPose()===poses[0]" [class.text-green-400]="selectedPose()!==poses[0]">{{selectedPose()===poses[0]?'Избрана поза':'Избери позата'}}</span></button>
 @for(name of ['Хороиграч','Поза 1','Поза 2','Поза 3'];track name){<button disabled type="button" class="rounded-lg border border-green-800 bg-black/20 p-3 text-green-400/60"><span class="flex h-32 items-center justify-center text-4xl">◇</span><span class="block text-sm">{{name}}</span><span class="text-[10px]">Очаквайте скоро</span></button>}
 </div>
 </section>
 </div>
 <section class="mt-5 rounded-xl border border-green-700 bg-green-950/70 p-5">
 <div class="flex flex-wrap items-center justify-between gap-3"><h2 class="text-lime-300 font-bold tracking-wider">03 / ПОДГОТОВКА НА ЗАЯВКАТА</h2><label class="flex gap-2 items-center text-sm"><input type="checkbox" [checked]="promptOpen()" (change)="promptOpen.set($any($event.target).checked)">Разширен режим</label></div>
 <div class="mt-4">
  <p class="text-sm text-green-200 mb-2">Стил на преобразяване</p>
  <div class="grid sm:grid-cols-2 gap-2" role="group" aria-label="Стил на преобразяване">
   <button type="button" (click)="setRenderMode('preserve')" [attr.aria-pressed]="renderMode()==='preserve'" [style.background]="renderMode()==='preserve'?'#47944e':'rgba(0,0,0,.2)'" [style.border-color]="renderMode()==='preserve'?'#a8cf72':'#166534'" class="rounded-lg border px-4 py-3 text-left">
    <strong class="block text-sm">Запазване на оригинала</strong><span class="block text-xs mt-1 text-green-100/80">Максимално реалистично лице и външен вид</span>
   </button>
   <button type="button" (click)="setRenderMode('illustrated')" [attr.aria-pressed]="renderMode()==='illustrated'" [style.background]="renderMode()==='illustrated'?'#47944e':'rgba(0,0,0,.2)'" [style.border-color]="renderMode()==='illustrated'?'#a8cf72':'#166534'" class="rounded-lg border px-4 py-3 text-left">
    <strong class="block text-sm">Художествено прерисуване</strong><span class="block text-xs mt-1 text-green-100/80">Прерисуване от нулата в стила на носията</span>
   </button>
  </div>
  <p class="text-xs text-green-400 mt-2">Настройката за очилата и избраният цвят важат и за двата режима.</p>
 </div>
 @if(promptOpen()){
 <div class="flex flex-wrap items-center gap-2 mt-4"><span class="mr-auto text-green-200">Автоматично генериран prompt</span><button #editorOpenButton type="button" data-testid="open-prompt-editor" [disabled]="processing()" aria-haspopup="dialog" aria-controls="prompt-edit-dialog" class="border border-green-500 rounded px-3 py-2" (click)="openPromptEditor(editorOpenButton,localEditor)">Редактирай промпта</button>@for(lang of ['bg','en'];track lang){<button type="button" [attr.data-original-language]="lang" (click)="promptLang.set(lang)" [attr.aria-pressed]="promptLang()===lang" [style.background-color]="promptLang()===lang?'#47944e':'transparent'" class="border border-green-700 rounded px-4 py-2">{{lang==='bg'?'БГ':'EN'}}</button>}</div>
 <textarea id="prompt-editor" rows="7" class="mt-3 w-full rounded-lg border border-green-700 bg-[#000a03] p-3 text-green-100" [value]="promptLang()==='bg'?bgPrompt():englishPrompt()" [readOnly]="promptLang()==='bg'" (input)="promptEdit.set($any($event.target).value)" aria-label="Текст за генериране"></textarea>
 @if(!bgPrompt()){<p class="text-sm mt-2" role="status">Липсва запазен BG контекст. Не се създава автоматичен превод на EN текста.</p>}
 <div class="flex flex-wrap gap-3 items-center mt-2"><button type="button" class="border border-green-700 rounded px-3 py-2" (click)="copyPrompt()">Копирай</button><button type="button" class="border border-green-700 rounded px-3 py-2" (click)="resetPrompt()">Възстанови шаблона</button><button type="button" data-testid="undo-main-edit" class="border border-green-700 rounded px-3 py-2 disabled:opacity-40" [disabled]="processing()||!localEditor.canUndo()" (click)="localEditor.undo()">Отмени</button><span role="status" class="text-xs">{{promptStatus()}}</span></div>
 <p class="text-xs text-green-300 mt-3">БГ: преглед на шаблона. EN: редактиране на заявката към облака. Ръчните редакции на EN не се превеждат автоматично.</p>
 <p class="text-xs text-green-300 mt-2">Референции: оригинал + Знаменосец · Резолюция: автоматична · Начална стойност: случаен · FLUX.2 Klein 4B</p>
 @if(promptEdit()!==null && !reusingSettings()){<p class="text-amber-300 text-xs mt-2">Използва се ръчно редактиран EN prompt. При смяна на цвета възстанови шаблона, ако искаш автоматично обновяване.</p>}
 @if(reuseWarning()){<p role="alert" class="text-amber-300 mt-3">Цветовите инструкции не могат да се обновят безопасно. Провери и редактирай английския prompt ръчно преди генериране.</p>}
 @for(warning of albumPromptWarnings(); track warning){<p role="alert" class="text-amber-300 mt-3">{{warning}}</p>}
 <p role="status" class="text-sm text-amber-200">{{dictionaryMessage()}}</p>
 <button type="button" class="text-sm underline" [disabled]="dictionaryBusy()" (click)="loadDictionary()">Обнови речника</button>
 }
 <dialog id="prompt-edit-dialog" aria-labelledby="local-editor-title" (cancel)="cancelPromptEditor($event,localEditor)"><nosia-prompt-editor #localEditor [dictionary]="commandDictionary()" [document]="editorDocument()" [busy]="processing()" [development]="devAdmin" [promptLanguage]="promptLang()==='en'?'en':'bg'" (dismiss)="closePromptEditor(localEditor)" (applied)="promptStatus.set('Промените са приложени.'); closePromptEditor(localEditor)" (undone)="promptStatus.set('Последното прилагане е отменено.')" (change)="commitEditor($event)" /></dialog>
 </section>
 <div class="text-center my-7"><button [disabled]="!preview() || !templateUrl() || processing() || !localCloud" (click)="generateCloud()" type="button" class="rounded-lg border border-lime-500 bg-[#47944e] px-10 py-4 font-black text-[#000a03] disabled:opacity-50 disabled:cursor-not-allowed">⚔ {{processing() ? 'ГЕНЕРИРАНЕ…' : 'СЪЗДАЙ СВОЯ ГЕРОЙ'}}</button>@if(processing()){<p role="status" class="text-green-200 mt-2">{{stage()}} · {{elapsed()}} сек.</p>}@if(!localCloud){<p class="text-xs text-amber-300 mt-2">Облачният генератор е достъпен само при локален тест.</p>}@if(cloudError()){<p role="alert" class="text-red-300 mt-2">{{cloudError()}}</p>}</div>
 <section class="rounded-xl border border-green-700 bg-green-950/70 p-5"><h2 class="text-lime-300 font-bold tracking-wider mb-4">04 / РЕЗУЛТАТ</h2><div class="min-h-64 flex flex-col items-center justify-center border border-green-800 rounded-lg bg-black/20 text-green-300">@if(resultUrl()){<img [src]="resultUrl()" alt="Генериран герой" class="max-h-[720px] max-w-full object-contain"><a [href]="resultUrl()" download="nosia-hero.png" class="my-3 underline">Изтегли PNG</a><p class="text-xs mb-3">Начална стойност: {{cloudSeed()}} · {{elapsed()}} сек.</p>}@else{<span class="text-5xl text-green-700">◇</span><p class="mt-3">Тук ще се появи твоят герой</p>}</div></section>
 @if(albumSaveFailed() && resultUrl()){<p role="alert" class="text-amber-300 mt-3">Изображението е готово, но не беше запазено в локалния албум. Можете да го прегледате и изтеглите отгоре. Проверете свободното място и разрешенията на браузъра.</p>}
 <nosia-album #albumView [language]="interfaceLanguage" [generating]="processing()" (reuse)="reuseAlbumSettings($event) && albumView.closePreview()" (reusePrompt)="reuseAlbumPrompt($event) && albumView.closePreview()" (useOriginal)="reuseAlbumOriginal($event)" />
 </section>
 <footer class="text-center py-6 border-t border-green-800 text-green-400 text-xs tracking-widest">◆ ◇ ◆ NOSIA · ИИИИХУУУУУУУ! ◆ ◇ ◆</footer>
 </main>`,
 styles:[`#prompt-edit-dialog{position:fixed;inset:0;margin:auto;width:min(50rem,calc(100% - 1.5rem));max-height:calc(100dvh - 1.5rem);padding:0;overflow-y:auto;overflow-x:hidden;background:#062719;color:#dceddf;border:1px solid #356e49;border-radius:.9rem;box-shadow:0 1.5rem 5rem #0009;overscroll-behavior:contain;color-scheme:dark;scrollbar-color:#356e49 #062719;scrollbar-width:thin}#prompt-edit-dialog::backdrop{background:#000b}#prompt-edit-dialog::-webkit-scrollbar{width:8px}#prompt-edit-dialog::-webkit-scrollbar-track{background:#062719}#prompt-edit-dialog::-webkit-scrollbar-thumb{background:#356e49;border-radius:5px}`]
})
class App implements OnDestroy {
 readonly version = version;
 private readonly album = inject(AlbumService);
 private originalFile?: File;
 private pendingUpload?: { cancel: () => void };
 private originalReuseSequence = 0;
 async reuseAlbumOriginal(request: OriginalReuseRequest): Promise<void> {
  const sequence = ++this.originalReuseSequence, pending = this.pending;
  const current = () => sequence === this.originalReuseSequence && pending === this.pending && request.isCurrent();
  try {
   if (this.processing()) { request.done('Изчакайте текущата генерация, преди да смените снимката.'); return; }
   const original = request.original;
   if (this.preview()) {
    let same = false;
    if (this.originalFile && this.originalFile.size === original.image.size) {
     const [a, b] = await Promise.all([this.originalFile.arrayBuffer(), original.image.arrayBuffer()]);
     const bytes = new Uint8Array(b);
     same = new Uint8Array(a).every((byte, index) => byte === bytes[index]);
    }
    if (!current()) { request.done(''); return; }
    if (this.processing()) { request.done('Изчакайте текущата генерация, преди да смените снимката.'); return; }
    if (!same && !confirm('Да заменя ли текущата снимка с оригинала от албума? Избраните настройки ще бъдат запазени.')) {
     request.done('Подмяната на снимката е отказана.'); return;
    }
   }
   if (!current() || this.processing()) { request.done(''); return; }
   const file = new File([original.image], original.name, { type: original.mimeType });
   const loaded = await this.choose(file, true, request.isCurrent, request.signal);
   request.done(loaded === 'analysis-error' ? 'Оригиналът е зареден, но локалният анализ не завърши успешно. Настройките са запазени. Можете да опитате отново.' : loaded ? 'Оригиналът е зареден. Настройките са запазени.' : 'Оригиналът не беше зареден. Текущата снимка е запазена.');
  } catch { request.done('Оригиналът не може да бъде зареден. Текущата снимка е запазена.'); }
 }
 readonly albumSaveFailed = signal(false);
 readonly localCloud = ['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 readonly devAdmin = isDevMode() && this.localCloud;
 readonly commandDictionary=signal<CommandDictionary>(fallbackDictionary);
 readonly dictionaryIndex=computed(()=>new DictionaryIndex(this.commandDictionary()));
 readonly dictionaryMessage=signal('');
 readonly dictionaryBusy=signal(false);
 private dictionaryRepository:DictionaryRepository|null=null;
 private dictionaryAbort:AbortController|null=null;
 private dictionaryDestroyed=false;
 private dictionaryReloadQueued=false;
 ngOnInit(){void this.loadDictionary();}
 async loadDictionary(){
   if(this.dictionaryDestroyed)return;
   if(this.dictionaryBusy()){this.dictionaryReloadQueued=true;return;}
   this.dictionaryBusy.set(true);
   if(!this.dictionaryRepository){
     let cache:Storage|undefined;
     try{cache=localStorage;}catch{/* Storage may be disabled; the built-in dictionary remains usable. */}
     this.dictionaryRepository=new DictionaryRepository(this.devAdmin?'development':'production',cache);
     this.commandDictionary.set(this.dictionaryRepository.snapshot());
   }
   this.dictionaryAbort=new AbortController();
   const timeout=setTimeout(()=>this.dictionaryAbort?.abort(),12000);
   try{
     const loaded=await this.dictionaryRepository.refresh(async url=>{
       const response=await fetch(url,{headers:this.devAdmin?new Headers({'X-Nosia-Local':'1'}):new Headers(),credentials:'omit',signal:this.dictionaryAbort!.signal});
       if(!response.ok)throw Error('Речникът е недостъпен.');
       const text=await response.text();
       if(text.length>262144)throw Error('Речникът е твърде голям.');
       return JSON.parse(text);
     });
     if(this.dictionaryDestroyed)return;
     this.commandDictionary.set(this.dictionaryRepository.snapshot());
     this.dictionaryMessage.set(loaded?'Речникът е обновен от облака.':'Облачният речник е недостъпен. Използва се последният валиден локален или вграден речник.');
   }finally{
     clearTimeout(timeout);this.dictionaryBusy.set(false);
     if(this.dictionaryReloadQueued&&!this.dictionaryDestroyed){this.dictionaryReloadQueued=false;void this.loadDictionary();}
   }
 }
 adminOpen = signal(false);
 adminBusy = signal(false);
 adminLoaded = signal(false);
 adminSnapshot = signal<AdminLimits|null>(null);
 readonly adminUsers:TestUser[] = ['test_user_dev','test_user_prod'];
 adminUserStats(user:TestUser){ return this.adminLoaded() ? this.adminSnapshot()?.users.find(item=>item.userId===user) : undefined; }
 adminDraft = signal<Record<TestUser,number>>({test_user_dev:10,test_user_prod:5});
 editAdminLimit(user:TestUser,value:string){ this.adminDraft.update(draft => ({...draft,[user]:value.trim()===''?NaN:Number(value)})); }
 adminDraftValid(){
   const snapshot=this.adminSnapshot();
   return !!snapshot && Object.values(this.adminDraft()).every(value => Number.isSafeInteger(value) && value>=0 && value<=snapshot.dailyLimit);
 }
 adminMessage = signal('');
 adminError = signal('');
 toggleAdmin(){
   this.adminOpen.update(open => !open);
   if(this.adminOpen()) void this.loadAdmin();
 }
 async loadAdmin(){ await this.adminRequest('GET'); }
 async saveAdmin(){ if(this.adminLoaded() && this.adminDraftValid()) await this.adminRequest('PUT'); }
 private async adminRequest(method:'GET'|'PUT'){
   if(!this.devAdmin || this.adminBusy()) return;
   this.adminBusy.set(true); this.adminError.set(''); this.adminMessage.set('');
   try {
     const response = await fetch('/api/nosia/admin/limits', {
       method, headers: {'X-Nosia-Local':'1', ...(method==='PUT'?{'Content-Type':'application/json'}:{})},
       ...(method==='PUT'?{body:JSON.stringify({revision:this.adminSnapshot()?.revision,limits:this.adminDraft()})}:{}),
       signal:AbortSignal.timeout(20000)
     });
     const data = await response.json() as AdminLimits & {error?:string};
     if(!response.ok) throw new Error(response.status===409 ? 'Лимитите са променени от друг прозорец. Натисни „Обнови“ преди нов запис.' : response.status===401 ? 'Административният ключ не е приет от Worker-а. Провери настройките на проксито.' : data.error || 'Администрацията не е достъпна.');
     if(!Number.isSafeInteger(data.revision) || !Array.isArray(data.users) || data.users.length!==2 || !['test_user_dev','test_user_prod'].every(id=>data.users.some(user=>user.userId===id && Number.isSafeInteger(user.limit)))) throw new Error('Неочакван отговор от проксито.');
     this.adminSnapshot.set(data);
     this.adminDraft.set(Object.fromEntries(data.users.map(user=>[user.userId,user.limit])) as Record<TestUser,number>);
     this.adminLoaded.set(true);
     if(method==='PUT') this.adminMessage.set('Двата лимита са записани в облака. Броячите са запазени.');
   } catch(error) {
     this.adminLoaded.set(false);
     this.adminError.set(error instanceof Error ? error.message : 'Неуспешна връзка с локалното прокси.');
   } finally { this.adminBusy.set(false); }
 }
 elapsed = signal(0);
 cloudError = signal('');
 cloudSeed = signal('');
 private async cloudReference(source:string):Promise<Blob>{
   const img=new Image();img.src=source;await img.decode();
   const scale=Math.min(1,500/Math.max(img.naturalWidth,img.naturalHeight));
   const canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
   canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
   const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Не може да се подготви изображението.');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
   return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Не може да се кодира изображението.')),'image/png'));
 }
 async generateCloud(){
   const source=this.preview(),pose=this.templateUrl(),prompt=this.englishPrompt().trim();
   if(!this.localCloud||!source||!pose||this.processing())return;
   if(!prompt||prompt.length>5000){this.cloudError.set('Prompt трябва да съдържа между 1 и 5000 символа.');return;}
   const originalFile=this.originalFile;
   const albumId=crypto.randomUUID();
   const albumMetadata:AlbumMetadata={pose,colorHex:this.colorInfo().hex,style:this.renderMode(),glasses:{mode:this.glassesMode(),detected:this.glassesStatus()},prompt,appVersion:this.version,
    ...(this.bgPrompt()?{promptBg:this.bgPrompt()}:{}),editorColors:{...this.editorDocument().controls.colors}};
   const token=this.pending,templateToken=this.templateToken;
   this.albumSaveFailed.set(false);
   this.processing.set(true);this.cloudError.set('');this.resultUrl.set('');this.cloudSeed.set('');this.elapsed.set(0);
   this.stage.set('Подготовка на изображенията…');
   const start=Date.now(),timer=window.setInterval(()=>this.elapsed.set(Math.floor((Date.now()-start)/1000)),250);
   try{
     const [original,reference]=await Promise.all([this.cloudReference(source),this.cloudReference(pose)]);
     if(token!==this.pending||templateToken!==this.templateToken)return;
     const form=new FormData();form.append('prompt',prompt);form.append('image0',original,'original.png');form.append('image1',reference,'pose.png');form.append('aspectRatio','auto');
     this.stage.set('Cloudflare създава героя…');
     const response=await fetch('/api/nosia/generate',{method:'POST',body:form,headers:{'X-Nosia-Local':'1'}});
     if(!response.ok){
       const data = await response.json().catch(() => ({})) as {code?: string; error?: string; userCount?: number; limit?: number};
       const userLimitMessage = data.code === 'user_daily_limit'
         ? (Number.isFinite(data.userCount) && Number.isFinite(data.limit)
             ? `Дневният лимит за този потребител е достигнат: ${data.userCount} от ${data.limit} генерации.`
             : 'Дневният лимит за генериране за този потребител е достигнат.')
         : null;
       throw new Error(userLimitMessage || (data.code==='DAILY_NEURON_SAFETY_LIMIT'?'Достигнат е дневният предпазен праг от Neurons.':data.code==='NEURON_USAGE_UNAVAILABLE'?'Cloudflare не може да провери дневния бюджет.':data.error||('Cloudflare: HTTP '+response.status)));
     }
     if(!response.headers.get('content-type')?.startsWith('image/'))throw new Error('Не е получено изображение. Провери локалния proxy.');
     const resultBlob=await response.blob();
     const url=URL.createObjectURL(resultBlob);
     try{
       const image=new Image();image.src=url;await image.decode();
       const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
       const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Не може да се прочете резултатът.');
       ctx.drawImage(image,0,0);
       if(token===this.pending&&templateToken===this.templateToken){
         this.resultUrl.set(canvas.toDataURL('image/png'));this.cloudSeed.set(response.headers.get('X-Nosia-Seed')||'—');
         try{await this.album.add({...albumMetadata,...(originalFile?{original:{image:originalFile,name:originalFile.name}}:{}),id:response.headers.get('X-Nosia-Request-Id')||albumId,image:resultBlob,generatedAt:new Date().toISOString(),seed:response.headers.get('X-Nosia-Seed')||undefined});}
         catch{this.albumSaveFailed.set(true);}
       }
     }finally{URL.revokeObjectURL(url);}
   }catch(e){if(token===this.pending&&templateToken===this.templateToken)this.cloudError.set(e instanceof Error?e.message:'Генерирането е неуспешно.');}
   finally{window.clearInterval(timer);this.elapsed.set(Math.floor((Date.now()-start)/1000));this.processing.set(false);this.stage.set('');}
 }

 promptOpen=signal(true);
 renderMode=signal<'preserve'|'illustrated'>('preserve');
 setRenderMode(mode:'preserve'|'illustrated'){
  if(this.renderMode()===mode)return;
  this.renderMode.set(mode);
  // A mode change must restore the matching generated prompt, not retain edits from the other mode.
  this.resetPrompt();
  this.promptStatus.set('');
 }
 // UI localization is independent of the prompt content preview language.
 readonly interfaceLanguage='bg' as const;
 promptLang=signal('bg');
 promptEdit=signal<string|null>(null);
 private promptBgEdit=signal<string|null>(null);
 private editorOwned=signal<PromptDocument|null>(null);
 private editorStyle='';
 // Track the shared setting separately from the retained prompt's garment colors.
 private editorColor='';
 private editorUndoState:{before:EditorSnapshot;beforeKey:string;afterKey:string}|null=null;
 private promptEditorOpener:HTMLButtonElement|null=null;
 openPromptEditor(button:HTMLButtonElement,editor:PromptEditorComponent):void {
  if(this.processing())return;
  const dialog=document.getElementById('prompt-edit-dialog') as HTMLDialogElement|null;
  if(!dialog||dialog.open)return;
  this.promptEditorOpener=button;editor.beginPreview();dialog.showModal();
 }
 closePromptEditor(editor:PromptEditorComponent):void {
  const dialog=document.getElementById('prompt-edit-dialog') as HTMLDialogElement|null;
  editor.discard();
  if(dialog?.open)dialog.close();
  if(this.promptEditorOpener?.isConnected)this.promptEditorOpener.focus({preventScroll:true});
  this.promptEditorOpener=null;
 }
 cancelPromptEditor(event:Event,editor:PromptEditorComponent):void {event.preventDefault();this.closePromptEditor(editor);}
 readonly editorDocument=computed(()=>{
  const texts={bg:this.bgPrompt(),en:this.englishPrompt()},owned=this.editorOwned();
  if(owned&&this.editorColor===this.color()&&owned.controls.glassesMode===this.glassesMode()&&this.editorStyle===this.renderMode())
   return owned.texts.bg===texts.bg&&owned.texts.en===texts.en?owned:reconcileDocument(owned,texts);
  const prompt={bg:this.defaultPrompt('bg'),en:this.defaultPrompt('en')};
  const pair=(mode:'auto'|'yes'|'no'):TextPair=>{
    const model:App=Object.create(this);Object.assign(model,{glassesMode:()=>mode});
    return {bg:model.glassesInstruction('bg'),en:model.glassesInstruction('en')};
  };
  const catalog:TemplateCatalog={prompt,colorBlock:{bg:prompt.bg.split('\n\n').slice(4,6).join('\n\n'),en:prompt.en.split('\n\n').slice(4,6).join('\n\n')},
    glasses:{auto:pair('auto'),yes:pair('yes'),no:pair('no')},baseColor:this.color()};
  return createDocument(texts,catalog,{colors:{shirt:this.color(),trousers:this.color()},glassesMode:this.glassesMode()},this.dictionaryIndex?.());
 });
 bgPrompt(){
  if(this.promptEdit()===null)return this.defaultPrompt('bg');
  // A manually changed EN prompt has no verified corresponding BG context.
  if(this.editorOwned()&&!this.englishPrompt().includes(this.editorOwned()!.texts.en))return '';
  return this.promptBgEdit()??(this.englishPrompt().includes(this.defaultPrompt('en'))?this.defaultPrompt('bg'):'');
 }
 private editorSnapshot():EditorSnapshot {
  return {promptEdit:this.promptEdit(),promptBgEdit:this.promptBgEdit(),editorOwned:this.editorOwned(),editorStyle:this.editorStyle,editorColor:this.editorColor,
   reusingSettings:this.reusingSettings(),reuseBaseline:this.reuseBaseline,reuseWarning:this.reuseWarning(),albumPromptWarnings:[...this.albumPromptWarnings()],
   promptStatus:this.promptStatus(),color:this.color(),glassesMode:this.glassesMode()};
 }
 private restoreEditorSnapshot(before:EditorSnapshot):void {
  this.promptEdit.set(before.promptEdit);this.promptBgEdit.set(before.promptBgEdit);this.editorStyle=before.editorStyle;this.editorColor=before.editorColor;this.editorOwned.set(before.editorOwned);
  this.reusingSettings.set(before.reusingSettings);this.reuseBaseline=before.reuseBaseline;this.reuseWarning.set(before.reuseWarning);
  this.albumPromptWarnings.set([...before.albumPromptWarnings]);this.promptStatus.set(before.promptStatus);this.color.set(before.color);this.glassesMode.set(before.glassesMode);
 }
 commitEditor(transaction:EditorTransaction):void {
  if(this.processing()||transaction.base!==documentKey(this.editorDocument()))return;
  if(transaction.kind==='undo') {
   const saved=this.editorUndoState;
   if(!saved||saved.afterKey!==transaction.base||saved.beforeKey!==documentKey(transaction.next))return;
   this.restoreEditorSnapshot(saved.before);this.editorUndoState=null;transaction.accept();return;
  }
  if(transaction.kind!=='apply')return;
  const next=transaction.next;
  // Validate all payload fields before the synchronous commit. No observer sees an async half-apply.
  if(!next.texts.bg||!next.texts.en||!['auto','yes','no'].includes(next.controls.glassesMode)||
    Object.values(next.controls.colors).some(hex=>!/^#[0-9a-f]{6}$/i.test(hex)))return;
  if(documentKey(next)===transaction.base){transaction.accept();return;}
  const before=this.editorSnapshot();
  this.promptBgEdit.set(next.texts.bg);this.promptEdit.set(next.texts.en);
  this.color.set(next.controls.colors.shirt??this.color());this.glassesMode.set(next.controls.glassesMode);
  this.editorStyle=this.renderMode();this.editorColor=this.color();this.editorOwned.set(next);
  this.reusingSettings.set(true);this.reuseBaseline=next.texts.en;
  this.reuseWarning.set(false);this.albumPromptWarnings.set([]);
  this.editorUndoState={before,beforeKey:transaction.base,afterKey:documentKey(next)};transaction.accept();
 }
 private editorControl(source:string):boolean {
  const before=this.editorDocument(),proposal=proposeEdit(before,source,undefined,this.dictionaryIndex?.());
  if(!proposal.next){this.promptStatus.set('Промяната не може да се приложи еднозначно. Използвай локалния редактор.');return false;}
  const next=applyEdit(before,proposal,proposal.source,this.dictionaryIndex?.());let accepted=false;
  this.commitEditor({kind:'apply',base:documentKey(before),next,accept:()=>{accepted=true;}});return accepted;
 }
 setGlassesMode(mode:'auto'|'yes'|'no'){
  if(mode===this.glassesMode())return;
  if(this.editorOwned()){
   try{const before=this.editorDocument(),next=setGlassesModeDocument(before,mode,this.dictionaryIndex?.());this.commitEditor({kind:'apply',base:documentKey(before),next,accept:()=>{}});}
   catch{this.promptStatus.set('Промяната не може да се приложи еднозначно. Използвай локалния редактор.');}
   return;
  }
  this.glassesMode.set(mode);
 }
 promptStatus=signal('');
 reusingSettings=signal(false);
 reuseWarning=signal(false);
 albumPromptWarnings=signal<string[]>([]);
 private reuseBaseline:string|null=null;
 resetPrompt(){this.albumPromptWarnings.set([]);this.reuseWarning.set(false);this.reuseBaseline=null;this.promptEdit.set(null);this.promptBgEdit?.set(null);this.editorOwned?.set(null);this.editorUndoState=null;}
 private albumPromptTemplate(record:AlbumRecord, legacyColor:boolean|'kiwi'=false, legacyClothing=false, legacyIdentity=false, legacyShirt=false):string {
  // Read-only view for the existing generators; never apply saved settings to App.
  const model:App=Object.create(this);
  Object.assign(model,{color:()=>record.colorHex,renderMode:()=>record.style,
   glassesMode:()=>record.glasses.mode,glassesStatus:()=>record.glasses.detected});
  return model.defaultPrompt('en',legacyColor,legacyClothing,legacyIdentity,legacyShirt);
 }
 reuseAlbumPrompt(record:AlbumRecord):boolean {
  if(this.processing())return false;
  const edited=this.promptEdit();
  if(edited!==null && edited!==(this.reuseBaseline??this.defaultPrompt('en')) &&
   !confirm('Да заменя ли незапазените редакции със запазения промпт, адаптиран към текущите настройки?'))return false;
  const warnings:string[]=[];
  const text=typeof record.prompt==='string'?record.prompt:'';
  let next=text;
  const valid=/^#[0-9a-f]{6}$/i.test(record.colorHex) && ['preserve','illustrated'].includes(record.style) &&
   record.glasses && ['auto','yes','no'].includes(record.glasses.mode) && ['analyzing','yes','no','uncertain'].includes(record.glasses.detected);
  if(!text.trim())warnings.push('Запазеният английски промпт липсва. Въведете текст в основния EN редактор.');
  if(!valid)warnings.push('Запазените данни за цвят, стил или очила не се разпознават. Проверете английския промпт ръчно.');
  if(record.pose!==this.poses[0] || this.selectedPose()!==this.poses[0])warnings.push('Позата не се поддържа за безопасна адаптация. Проверете инструкциите за позата ръчно.');
  if(text.trim() && valid){
   const before=this.albumPromptTemplate(record).split('\n\n'), after=this.defaultPrompt('en').split('\n\n');
   // Recognize the exact previous color wording in existing album prompts too.
   for(const legacyColor of [false,true,'kiwi'] as const)for(const legacyClothing of [false,true])for(const legacyShirt of [false,true]){
    const candidate=this.albumPromptTemplate(record,legacyColor,legacyClothing,false,legacyShirt).split('\n\n');
    if(text.split(candidate[4]+'\n\n'+candidate[5]).length===2){before[4]=candidate[4];before[5]=candidate[5];}
   }
   // Only an exact historical identity block is safe to migrate.
   const oldIdentity=this.albumPromptTemplate(record,false,false,true).split('\n\n')[1];
   if(text.split(oldIdentity).length===2)before[1]=oldIdentity;
   const uniqueColor=text.split(before[4]).length===2 && text.split(before[5]).length===2;
   before[4]+='\n\n'+before[5];after[4]+='\n\n'+after[5];
   const custom=text.split('\n').filter(line=>line.trim() && !before.join('\n\n').split('\n').includes(line));
   const clothing=/\b(shirts?|trousers|costumes?|garments?|clothing|clothes|outfits?|apparel|attire|uniforms?|dresses|dress|pants|jackets?|coats?|tunics?|robes?|sleeves?|fabric)\b/i;
   const blocks=[
    {index:1,name:'стил и очила',conflict:/\b(glasses|eyewear|spectacles|frames?|lenses|photos?|photograph\w*|illustrat\w*|realistic|redraw|render\w*)\b/i},
    {index:4,name:'цвят на носията',conflict:/#[0-9a-f]{3,8}\b|\b(colou?rs?|hues?|shades?|black|white|gr[ae]y|yellow|orange|brown|pink|beige|cyan|magenta|gold|silver|maroon|burgundy|olive|turquoise|green|blue|red|violet|purple|navy|crimson|teal)\b/i},
    {index:7,name:'поза',conflict:/\b(pose|limbs?|arms?|hands?|gaze|look|head|turn|raise\w*)\b/i}
   ];
   for(const block of blocks){
    const conflicting=custom.some(line=>(block.conflict.test(line) || (block.index===4 && clothing.test(line))) && !(block.index===4 &&
     /\b(flag|background|sash|vest|socks|handkerchief|shoes|embroidery)\b/i.test(line) && !clothing.test(line) && !/\b(hues?|shades?)\b/i.test(line)));
    if(text.split(before[block.index]).length!==2 || (block.index===4 && !uniqueColor) || conflicting)
     warnings.push('Блокът „'+block.name+'“ липсва, е променен или има противоречиви инструкции. Проверете го в основния EN редактор.');
   }
   // All-or-nothing: a partial adaptation must never look like a completed one.
   if(!warnings.length)for(const block of blocks)next=next.replace(before[block.index],after[block.index]);
  }
  this.promptBgEdit?.set('');this.editorOwned?.set(null);this.editorUndoState=null;
  this.promptEdit.set(next);this.reuseBaseline=next;this.reusingSettings.set(true);
  if(record.editorColors||typeof record.promptBg==='string'&&record.promptBg.trim()) {
   let bg=typeof record.promptBg==='string'?record.promptBg:'';
   if(next!==text) {
    const model:App=Object.create(this);
    Object.assign(model,{color:()=>record.colorHex,renderMode:()=>record.style,glassesMode:()=>record.glasses.mode,glassesStatus:()=>record.glasses.detected});
    const before=model.defaultPrompt('bg').split('\n\n'),after=this.defaultPrompt('bg').split('\n\n');
    before[4]+='\n\n'+before[5];after[4]+='\n\n'+after[5];
    if([1,4,7].every(index=>bg.split(before[index]).length===2))for(const index of [1,4,7])bg=bg.replace(before[index],after[index]);
    else bg='';
   }
   this.promptBgEdit.set(bg);
   if(bg||next===text&&record.editorColors) {
    const current=this.editorDocument();
    // Keep saved controls only when the saved text was retained verbatim.
    const colors={...current.controls.colors,...(next===text?record.editorColors:{})};
    for(const target of Object.keys(colors))if(!/^#[0-9a-f]{6}$/i.test(colors[target]))delete colors[target];
    if(next===text&&Object.entries(colors).some(([target,hex])=>hex.toLowerCase()!==(['shirt','trousers'].includes(target)?this.color():current.controls.colors[target])?.toLowerCase()))
     warnings.push('Запазените цветове в промпта се различават от текущите настройки. Текстът и индивидуалните цветове са запазени без адаптация; текущият общ цвят не е променен. Проверете ги в локалния редактор.');
    this.editorStyle=this.renderMode();this.editorColor=this.color();
    this.editorOwned.set(createDocument({bg,en:next},current.catalog,{colors,glassesMode:this.glassesMode()},this.dictionaryIndex?.()));
   }
  }
  this.reuseWarning.set(false);this.albumPromptWarnings.set(warnings);
  this.promptStatus.set(warnings.length?'Промптът е зареден без адаптация. Нужна е ръчна проверка в EN.':'Промптът е адаптиран към текущите настройки.');
  this.promptOpen.set(true);
  queueMicrotask(()=>{
   const editor=document.getElementById('prompt-editor');
   editor?.scrollIntoView({behavior:'smooth',block:'center'});editor?.focus({preventScroll:true});
  });
  return true;
 }
 reuseAlbumSettings(record:AlbumRecord):boolean {
  if(this.processing())return false;
  if(!/^#[0-9a-f]{6}$/i.test(record.colorHex) || !this.poses.includes(record.pose) || record.pose!==this.poses[0]){
   this.promptStatus.set('Тези запазени настройки не се поддържат.');return false;
  }
  const edited=this.promptEdit();
  if(edited!==null && edited!==(this.reuseBaseline??this.defaultPrompt('en')) &&
   !confirm('Да заменя ли незапазените редакции на prompt-а със запазените настройки?'))return false;
  this.promptBgEdit?.set('');this.editorOwned?.set(null);this.editorUndoState=null;
  this.color.set(record.colorHex);
  this.albumPromptWarnings.set([]);
  this.renderMode.set(record.style);
  this.glassesMode.set(record.glasses.mode);
  this.glassesStatus.set(record.glasses.detected);
  // The only enabled pose is already loaded by the constructor. Do not fetch
  // another reference image or use the saved generated image as an input.
  this.selectedPose.set(record.pose);
  this.promptEdit.set(record.prompt);
  if(record.editorColors||typeof record.promptBg==='string'&&record.promptBg.trim()) {
   const bg=typeof record.promptBg==='string'?record.promptBg:'';
   this.promptBgEdit.set(bg);
   const current=this.editorDocument();
   const colors={...current.controls.colors};
   for(const [target,hex] of Object.entries(record.editorColors??{}))if(Object.hasOwn(colors,target)||/^(glasses|kalpak|belt|ornaments|sleeves|boots|vest|hair|beard|pose)$/.test(target)) {
    if(/^#[0-9a-f]{6}$/i.test(hex))colors[target]=hex;
   }
   this.editorStyle=this.renderMode();this.editorColor=this.color();
   this.editorOwned.set(createDocument({bg,en:record.prompt},current.catalog,{colors,glassesMode:this.glassesMode()},this.dictionaryIndex?.()));
  }
  this.reuseBaseline=record.prompt;
  this.reusingSettings.set(true);this.reuseWarning.set(false);this.promptStatus.set('');
  this.promptOpen.set(true);
  queueMicrotask(()=>{
   const preparation=document.getElementById('generation-preparation');
   preparation?.scrollIntoView({behavior:'smooth',block:'start'});preparation?.focus({preventScroll:true});
  });
  return true;
 }
 setColor(hex:string){
  // The shared control explicitly sets both garments; individual editor controls remain independent.
  if(this.editorOwned?.()){
   const colors=this.editorDocument().controls.colors;
   if(['shirt','trousers'].every(target=>colors[target]?.toLowerCase()===hex.toLowerCase()))return;
   this.editorControl(`Make shirt ${hex}. Make trousers ${hex}.`);return;
  }
  if(this.color().toLowerCase()===hex.toLowerCase())return;
  const edited=this.promptEdit();
  let previous=this.defaultPrompt('en');
  let paragraph=previous.split('\n\n').slice(4,6).join('\n\n');
  for(const legacyColor of [false,true,'kiwi'] as const)for(const legacyClothing of [false,true])for(const legacyIdentity of [false,true])for(const legacyShirt of [false,true]){
   const candidate=this.defaultPrompt('en',legacyColor,legacyClothing,legacyIdentity,legacyShirt);
   const section=candidate.split('\n\n').slice(4,6).join('\n\n');
   if(edited!==null && edited.split(section).length===2 && edited.includes(candidate.split('\n\n')[1])){previous=candidate;paragraph=section;}
  }
  this.color.set(hex);
  if(!this.reusingSettings() || edited===null)return;
  // Only the unchanged, known color section is safe to replace. Treat custom
  // color instructions conservatively rather than guessing at their meaning.
  const customLines=edited.split('\n').filter(line=>line.trim() && !previous.split('\n').includes(line));
  const ambiguous=customLines.some(line=>/#[0-9a-f]{3,8}\b|\b(rgb|colou?rs?|hues?|shades?|shirts?|trousers|costumes?|garments?|clothing|clothes|outfits?|apparel|attire|uniforms?|dresses|dress|pants|jackets?|coats?|tunics?|robes?|sleeves?|fabric|black|white|gr[ae]y|yellow|orange|brown|pink|beige|cyan|magenta|gold|silver|maroon|burgundy|olive|turquoise|green|blue|red|violet|purple|navy|crimson|teal)\b/i.test(line));
  if(edited.split(paragraph).length!==2 || paragraph.split('\n\n').some(part=>edited.split(part).length!==2) || ambiguous){this.reuseWarning.set(true);return;}
  const replacement=this.defaultPrompt('en').split('\n\n').slice(4,6).join('\n\n');
  const next=edited.replace(paragraph,replacement);
  if(edited===this.reuseBaseline)this.reuseBaseline=next;
  this.promptEdit.set(next);this.reuseWarning.set(false);
 }

 glassesStatus=signal<'analyzing'|'yes'|'no'|'uncertain'>('uncertain');
 glassesMode=signal<'auto'|'yes'|'no'>('auto');
 glassesConfidence=signal(0);
 glassesMessage=signal('Качи снимка, за да проверя лицето локално.');
 glassesLabel():string {
  if(this.glassesStatus()==='analyzing')return 'Анализирам…';
  const mode=this.glassesMode();
  if(mode==='yes')return 'Потвърдено: има очила';
  if(mode==='no')return 'Потвърдено: няма очила';
  if(this.glassesStatus()==='yes')return 'Вероятно има очила';
  if(this.glassesStatus()==='no')return 'Вероятно няма очила';
  return 'Нужна е проверка';
 }
 private glassesInstruction(lang:'bg'|'en'):string {
  const detected=this.glassesStatus();
  const mode=this.glassesMode();
  const wears=mode==='yes'||(mode==='auto'&&detected==='yes');
  const absent=mode==='no'||(mode==='auto'&&detected==='no');
  if(lang==='bg'){
   if(wears)return 'Оригиналният човек носи очила. Запази очилата му и тяхната форма; не ги премахвай и не ги заменяй.';
   if(absent)return 'ВНИМАНИЕ: Избрано е умишлено премахване на очилата, независимо че ги има в оригиналната снимка. Премахни очилата напълно. Изобрази естествено двете очи, клепачите и веждите. Не оставяй рамки, стъкла, отблясъци или части от очилата. Не добавяй никакви очила или други аксесоари върху очите.';
   return 'Запази точно наличието или липсата на очила от оригиналната снимка. Не добавяй очила, ако човекът не носи такива.';
  }
  if(wears)return 'The person in the original photo wears glasses. Preserve their glasses and frame shape; do not remove or replace them.';
  if(absent)return 'IMPORTANT: The glasses are intentionally requested to be removed, even though they are visible in the original reference photo. Completely remove the glasses. Render both eyes, eyelids and eyebrows naturally. Leave no frames, lenses, reflections or remnants of the glasses. Do not add any eyewear or accessories over the eyes.';
  return 'Preserve exactly whether the person in the original photo wears glasses or not. Do not add glasses if none are present.';
 }
 async analyzeGlasses(img:HTMLImageElement,token:number){
  this.glassesStatus.set('analyzing');this.glassesConfidence.set(0);this.glassesMessage.set('Зареждам локалния модел за лице…');
  const started=performance.now();
  try{
   const detector=await this.detector();
   if(token!==this.pending)return;
   const scale=Math.min(1,768/Math.max(img.naturalWidth,img.naturalHeight));
   const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
   const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Не може да се анализира изображението.');
   ctx.drawImage(img,0,0,canvas.width,canvas.height);
   const detections=detector.detect(canvas).detections;
   const face=detections.sort((a,b)=>(b.boundingBox?.width??0)-(a.boundingBox?.width??0))[0];
   const box=face?.boundingBox;const eyes=face?.keypoints?.slice(0,2);
   if(!box||!eyes||eyes.length<2){this.glassesStatus.set('uncertain');this.glassesMessage.set('Не открих достатъчно ясни лицеви ориентири. Можеш ръчно да потвърдиш резултата.');return;}
   const imageData=ctx.getImageData(0,0,canvas.width,canvas.height).data;
   const eyeScores=eyes.map(point=>{
    const ex=point.x*canvas.width,ey=point.y*canvas.height;
    const rw=Math.max(8,box.width*.25),rh=Math.max(6,box.height*.19);
    const x0=Math.max(0,Math.floor(ex-rw/2)),x1=Math.min(canvas.width-1,Math.ceil(ex+rw/2));
    const y0=Math.max(0,Math.floor(ey-rh/2)),y1=Math.min(canvas.height-1,Math.ceil(ey+rh/2));
    let dark=0,edge=0,ring=0,ringEdge=0,inner=0,innerEdge=0;
    for(let y=y0+1;y<y1;y++)for(let x=x0+1;x<x1;x++){
     const idx=(y*canvas.width+x)*4,lum=.299*imageData[idx]+.587*imageData[idx+1]+.114*imageData[idx+2];
     const left=(y*canvas.width+x-1)*4,up=((y-1)*canvas.width+x)*4;
     const contrast=Math.max(Math.abs(lum-(.299*imageData[left]+.587*imageData[left+1]+.114*imageData[left+2])),Math.abs(lum-(.299*imageData[up]+.587*imageData[up+1]+.114*imageData[up+2])));
     const isRing=(x-x0)<rw*.18||(x1-x)<rw*.18||(y-y0)<rh*.2||(y1-y)<rh*.2;
     if(isRing){ring++;if(lum<115&&contrast>28)ringEdge++;}
     else{inner++;if(lum<115&&contrast>28)innerEdge++;}
     if(lum<95&&contrast>32)dark++;
     if(contrast>40)edge++;
    }
    const perimeter=ringEdge/Math.max(1,ring),center=innerEdge/Math.max(1,inner);
    return Math.max(0,Math.min(1,perimeter*2.5-center*.35+(dark/Math.max(1,(x1-x0)*(y1-y0)))*.25));
   });
   const avg=(eyeScores[0]+eyeScores[1])/2,diff=Math.abs(eyeScores[0]-eyeScores[1]);
   if(avg>.105&&diff<.12){this.glassesStatus.set('yes');this.glassesConfidence.set(Math.min(88,Math.round(58+avg*150-diff*80)));this.glassesMessage.set('Открити са сходни контрастни рамки около двете очи.');}
   else if(avg<.045){this.glassesStatus.set('no');this.glassesConfidence.set(Math.min(86,Math.round(68+(0.045-avg)*350)));this.glassesMessage.set('Не са открити ясни рамки около очите.');}
   else{this.glassesStatus.set('uncertain');this.glassesConfidence.set(Math.round(Math.max(35,Math.min(65,100-Math.abs(avg-.075)*500))));this.glassesMessage.set('Сигналът около очите е нееднозначен. Провери и избери „Има очила“ или „Няма очила“.');}
   this.glassesMessage.update(v=>v+' Анализът отне '+((performance.now()-started)/1000).toFixed(1)+' сек.');
  }catch(e){if(token!==this.pending)return;this.glassesStatus.set('uncertain');this.glassesMessage.set('Локалният анализ не успя: '+(e instanceof Error?e.message:'неизвестна грешка')+'. Можеш да избереш ръчно.');}
 }
 defaultPrompt(lang:string,legacyColor:boolean|'kiwi'=false,legacyClothing=false,legacyIdentity=false,legacyShirt=false):string {
 const color=this.colorInfo(legacyColor),glasses=this.glassesInstruction(lang as 'bg'|'en');
 const illustrated=this.renderMode()==='illustrated';
 const identityBg=illustrated
  ? legacyIdentity ? 'Използвай първото изображение единствено като референция за идентичността на човека – лицето, формата на главата, прическата и разпознаваемите му черти. Прерисувай целия човек от нулата като единна, висококачествена, полу-реалистична дигитална илюстрация. Изгради наново лицето, косата, тялото и облеклото в единен художествен стил, съответстващ на стила, линиите, засенчването и детайлността на второто изображение. Не запазвай фотографската текстура и не поставяй изрязано фотографско лице върху илюстрирано тяло. Запази силната прилика с оригиналния човек.'
  : 'Използвай първото изображение само за идентичността на лицето и косата. Прерисувай само лицето и косата като висококачествена полу-реалистична дигитална илюстрация в стила на второто изображение, като запазиш разпознаваемите черти, формата на главата и прическата. Не запазвай фотографската текстура на лицето и косата и не поставяй изрязано фотографско лице върху илюстрираното тяло. Спазвай избраното правило за очила. Второто референтно изображение е задължителната основа за тялото, точната поза, носията, кройката, шевиците и аксесоарите: запази ги без прерисуване, преработване или замяна. Единственото изключение е изричното оцветяване на основния плат на цялата риза и панталона по правилата по-долу. Избраният цвят не се прилага към знамето: запази точно три равни хоризонтални ивици - бяла, зелена и червена отгоре надолу; бялата остава неутрално бяла, без жълт, зелен или син оттенък. Запази оригиналните цветове и дизайн на всички останали елементи.'
  : 'Запази максимално точно лицето, формата на главата, прическата, пропорциите и характерните черти на човека от първото изображение. Стреми се към реалистичен външен вид и не променяй неговата идентичност.';
 const identityEn=illustrated
  ? legacyIdentity ? 'Use the first image only as an identity reference for the person: facial structure, head shape, hairstyle and recognizable features. Completely redraw the entire person from scratch as one cohesive, high-quality semi-realistic digital illustration. Recreate the face, hair, body and clothing in one consistent artistic style matching the style, linework, shading and level of detail of the second reference image. Do not retain photographic textures or paste a cut-out photographic face onto an illustrated body. Preserve a strong recognizable resemblance to the original person.'
  : "Use the first image only for the identity of the face and hair. Redraw only the face and hair as a high-quality semi-realistic digital illustration matching the second image, preserving recognizable facial features, head shape and hairstyle. Do not retain photographic textures on the face and hair or paste a cut-out photographic face onto the illustrated body. Follow the selected eyewear instruction. The second reference image is the mandatory base for the body, exact pose, costume, garment cuts, embroidery and accessories: preserve them without redrawing, redesigning or replacing them. The only exception is the explicitly selected coloring of the entire base fabric of the shirt and trousers according to the rules below. The selected color never applies to the flag: preserve exactly three equal horizontal stripes: white, green and red from top to bottom; keep the white stripe neutral white without yellow, green or blue tint. Preserve the original colors and designs of all other elements."
  : 'Preserve the person from the first image as accurately as possible: facial structure, head shape, hairstyle, proportions and distinctive features. Aim for a realistic appearance and do not change the person’s identity.';
 return lang==='bg'?
 `Преобразувай човека от първото референтно изображение в български народен знаменосец.

${identityBg} ${glasses}

Използвай второто изображение като основна визуална референция за точната поза, традиционната българска народна носия и аксесоарите.

Възпроизведи вярно носията от второто изображение, включително:
- Оригиналната бродирана жилетка.
- Кройката на ризата и традиционната ѝ бродерия.
- Традиционния панталон.
- Червения пояс.
- Белите чорапи с червени декоративни шарки.
- Традиционните кафяви кожени цървули.
- Бродираната бяла кърпичка.

Използвай ${color.bg} (${color.hex}, ${color.rgb}) като основен цвят на носията. Запази точно избрания цвят, без да го изместваш към друга цветова гама.

Приложи избрания цвят според следните правила:
- Риза: ${legacyClothing?'възпроизведи точно избрания основен цвят.':'избраният HEX/RGB цвят има приоритет над оригиналния цвят на основния плат във второто референтно изображение. Оцвети цялата основна материя на ризата, включително предницата и двата ръкава, точно в избрания цвят. Не оставяй бял плат, освен когато избраният цвят е бяло.'}${illustrated&&!legacyClothing&&!legacyShirt?' За основния плат на ризата това оцветяване е задължително и има приоритет над всички инструкции за запазване на шаблона и носията. Запази кройката и шевиците, но замени оригиналния цвят на целия основен плат — предницата и двата ръкава — с избрания HEX/RGB цвят. Не оцветявай шевиците.':''}
- Панталон: използвай същия нюанс като ризата, но малко по-тъмен.
- Поддържай ясно видима тонална разлика между ризата и панталона, като ги запазиш в една цветова гама.
- Запази оригиналната червена бродерия и декоративните шарки и на двете дрехи.
- Запази непроменени оригиналните цветове и дизайн на жилетката, пояса, чорапите, обувките и кърпичката.${legacyClothing?'':' Инструкциите за оцветяване се отнасят само до основния плат на ризата и панталона, а не до шевиците, декоративните елементи, знамето или останалите аксесоари.'}

Не заменяй традиционните обувки с ботуши. Не преработвай и не осъвременявай носията.

Следвай позата на тялото и разположението на крайниците от второто изображение.

Обърни главата на героя леко към собствената му вдигната дясна ръка (отляво за зрителя). Героят трябва да гледа леко нагоре, право към българското знаме, като и главата, и погледът са насочени към знамето. Запази естествено, гордо изражение. Не гледай право към зрителя.

Героят държи българско знаме в собствената си вдигната дясна ръка (отляво за зрителя), с точно три равни хоризонтални ивици: бяла, зелена и червена отгоре надолу. Запази бялата ивица неутрално бяла, без синкав оттенък. Героят държи бродираната бяла кърпичка в собствената си лява ръка.

Покажи целия герой, включително цялото знаме и традиционните обувки, на чист бял фон. Без надписи.`:
 `Transform the person in the first reference image into a Bulgarian folk flag bearer.

${identityEn} ${glasses}

Use the second reference image as the primary visual reference for the exact pose, traditional Bulgarian folk costume and accessories.

Faithfully reproduce the costume from the second reference image, including:
- The original embroidered vest.
- The shirt's cut and traditional embroidery.
- The traditional trousers.
- The red waist sash.
- The white socks with red decorative patterns.
- The traditional brown leather tsarvuli shoes.
- The embroidered white handkerchief.

Use ${color.en} (${color.hex}, ${color.rgb}) as the primary costume color. Maintain the selected ${color.hueEn} hue; do not shift it to another color family.

Apply the selected color according to these rules:
- Shirt: ${legacyClothing?'reproduce the exact selected base color.':'the selected HEX/RGB color takes priority over the original base-fabric color in the second reference image. Color the entire base fabric of the shirt, including the front and both sleeves, in the exact selected color. Leave no white fabric unless the selected color is white.'}${illustrated&&!legacyClothing&&!legacyShirt?' For the shirt base fabric, this recoloring is mandatory and takes priority over all instructions to preserve the template and costume. Preserve the cut and embroidery, but replace the original color of the entire base fabric — the front and both sleeves — with the selected HEX/RGB color. Do not recolor the embroidery.':''}
- Trousers: use the same hue as the shirt, but in a slightly darker shade.
- Maintain a clearly visible tonal difference between the shirt and trousers while keeping them in the same color family.
- Preserve the original red embroidery and decorative patterns on both garments.
- Keep the original colors and designs of the vest, waist sash, socks, shoes and handkerchief unchanged.${legacyClothing?'':' These coloring instructions apply only to the base fabric of the shirt and trousers, not to embroidery, decorative elements, the flag or other accessories.'}

Do not replace the traditional shoes with boots. Do not redesign or modernize the costume.

Match the body pose and limb positions of the second reference image.

Turn the character's head slightly toward their raised right hand (viewer's left). The character must look slightly upward directly at the Bulgarian flag, with both the head orientation and eye gaze directed toward the flag. Maintain a natural, proud facial expression. Do not look directly at the viewer.

The character holds a Bulgarian flag in their own raised right hand (viewer's left), with exactly three equal horizontal stripes: white, green and red from top to bottom. Keep the white stripe neutral white, without any blue tint. The character holds the embroidered white handkerchief in their own left hand.

Show the entire character, including the complete flag and traditional footwear, on a clean white background. No text.`;
 }
 englishPrompt(){return this.promptEdit()??this.defaultPrompt('en');}

 async copyPrompt(){try{await navigator.clipboard.writeText(this.promptLang()==='bg'?this.bgPrompt():this.englishPrompt());this.promptStatus.set('Копирано');}catch{this.promptStatus.set('Копирането не е достъпно.');}}

 templateUrl = signal('');
 resultUrl = signal('');
 private templateImage: HTMLImageElement | null = null;
 private templateToken = 0;
 readonly poses = ['templates/pose-01.png','templates/action-02.png'];
 selectedPose = signal('');
 constructor() { this.selectTemplate(this.poses[0]); }
 selectTemplate(pose: string) {
 if(this.processing())return;
 const token=++this.templateToken;
 this.selectedPose.set(pose); this.templateImage=null; this.templateUrl.set(''); this.resultUrl.set('');
 const img=new Image();
 img.onload=()=>{if(token!==this.templateToken)return;this.templateImage=img;this.templateUrl.set(pose);};
 img.onerror=()=>{if(token===this.templateToken)this.error.set('Шаблонът не може да бъде прочетен.');};
 img.src=pose;
 }
 private segmenterPromise?: Promise<ImageSegmenter>;
 private segmenter() {
 return this.segmenterPromise ??= FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm").then(files=>ImageSegmenter.createFromOptions(files,{baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite"},runningMode:"IMAGE",outputCategoryMask:true,outputConfidenceMasks:false})).catch(e=>{this.segmenterPromise=undefined;throw e;});
 }
 debug = signal(false);
 debugFrames = signal<{label:string,url:string}[]>([]);
 private debugFrame(label:string,canvas:HTMLCanvasElement){this.debugFrames.update(v=>[...v,{label,url:canvas.toDataURL('image/png')}]);}
 processing = signal(false);
 stage = signal("");
 stylize = signal(true);
 private detectorPromise?: Promise<FaceDetector>;
 private detector() {
 return this.detectorPromise ??= FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm").then(files => FaceDetector.createFromOptions(files,{baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"},runningMode:"IMAGE",minDetectionConfidence:0.45})).catch(e=>{this.detectorPromise=undefined;throw e;});
 }
 async renderCostume() {
 let img=this.templateImage;const source=this.preview(), pose=this.selectedPose(), token=this.pending, templateToken=this.templateToken;if(!img || !source || this.processing())return;
 this.processing.set(true);this.stage.set('Разпознаване на лице…');this.error.set('');this.debugFrames.set([]);
 try {
 const fixed=pose===this.poses[0]?await fetch('templates/pose-01.json').then(r=>{if(!r.ok)throw new Error('Липсват координати на шаблона.');return r.json() as Promise<{body:string;face:{x:number;y:number;width:number;height:number};eyes:{x:number;y:number}[];chin:{x:number;y:number};neck:{x:number;y:number};crown:{x:number;y:number};nose:{x:number;y:number}}>;}):null;
 if(fixed){const body=new Image();body.src=fixed.body;await body.decode();img=body;}
 const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
 const ctx=canvas.getContext('2d');if(!ctx)return;ctx.drawImage(img,0,0);
 const frame=ctx.getImageData(0,0,canvas.width,canvas.height),d=frame.data;
 const hex=this.color();const target=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
 for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
 const i=(y*canvas.width+x)*4;if(!d[i+3])continue;
 const r=d[i],g=d[i+1],b=d[i+2];
 const nx=x/canvas.width,ny=y/canvas.height;
 // Approximate shirt-only region; exclude flag, face, scarf and trousers.
 if(this.selectedPose() === this.poses[1] ? (nx<.115 || nx>.875 || ny<.16 || ny>.345) : (nx<.09 || nx>.82 || ny<.235 || ny>.50))continue;
 const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
 if(lo<105 || hi-lo>48 || r-b>42)continue;
 const shade=(r+g+b)/765;
 for(let c=0;c<3;c++)d[i+c]=Math.round(target[c]*shade);
 }
 ctx.putImageData(frame,0,0);
 const original=new Image();original.src=source;await original.decode();
 const detector=await this.detector();
 const detectHead=(image:HTMLImageElement)=>{
 const scan=(x:number,y:number,w:number,h:number)=>{
 const c=document.createElement('canvas');const scale=Math.min(3,768/Math.max(w,h));c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));const g=c.getContext('2d');if(!g)return undefined;
 g.drawImage(image,x,y,w,h,0,0,c.width,c.height);
 const detection=detector.detect(c).detections.sort((a,b)=>(b.boundingBox?.width??0)-(a.boundingBox?.width??0))[0];const b=detection?.boundingBox;
 return b?{originX:x+b.originX*w/c.width,originY:y+b.originY*h/c.height,width:b.width*w/c.width,height:b.height*h/c.height,eyes:detection.keypoints.slice(0,2).map(k=>({x:x+k.x*w,y:y+k.y*h})).sort((a,b)=>a.x-b.x)}:undefined;
 };
 const w=image.naturalWidth,h=image.naturalHeight;
 return scan(0,0,w,h)??scan(0,0,w,h*.5)??scan(w*.2,0,w*.6,h*.4)??scan(0,h*.1,w,h*.45);
 };
 const face=detectHead(original);
 if(!face)throw new Error('Не е открито лице в оригиналното изображение. Опитай с по-ясно или по-близко лице.');
 const dest:typeof face|undefined=fixed?{originX:fixed.face.x*canvas.width,originY:fixed.face.y*canvas.height,width:fixed.face.width*canvas.width,height:fixed.face.height*canvas.height,eyes:fixed.eyes.map((p:{x:number,y:number})=>({x:p.x*canvas.width,y:p.y*canvas.height}))}:detectHead(img);
 if(!dest)throw new Error('Не е открито лице в избрания шаблон на носията.');
 const head=(b:typeof face,w:number,h:number)=>{const x=Math.max(0,b.originX-b.width*.24),y=Math.max(0,b.originY-b.height*.48);return {x,y,w:Math.min(w-x,b.width*1.48),h:Math.min(h-y,b.height*1.58)};};
 const a=head(face,original.naturalWidth,original.naturalHeight),b=head(dest,canvas.width,canvas.height);
 const mark=(image:HTMLImageElement,box:typeof face,crop:typeof a,label:string)=>{
 const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight;const g=c.getContext('2d');if(!g)return;
 g.drawImage(image,0,0);g.lineWidth=Math.max(1,c.width/300);g.strokeStyle='#00ff88';g.strokeRect(box.originX,box.originY,box.width,box.height);g.strokeStyle='#ffcc00';g.strokeRect(crop.x,crop.y,crop.w,crop.h);
 g.fillStyle='#00ffff';for(const eye of box.eyes){g.beginPath();g.arc(eye.x,eye.y,Math.max(2,c.width/180),0,Math.PI*2);g.fill();}this.debugFrame(label,c);
 };
 mark(original,face,a,'1. Оригинал – лице, очи и зона за изрязване');
 mark(img,dest,b,'2. Шаблон – лице, очи и зона за поставяне');
 const cut=document.createElement('canvas');cut.width=512;cut.height=Math.max(1,Math.round(512*a.h/a.w));
 const g=cut.getContext('2d');if(!g)throw new Error('Не може да се обработи главата.');
 g.drawImage(original,a.x,a.y,a.w,a.h,0,0,cut.width,cut.height);
 this.debugFrame("3. Изрязана глава преди AI",cut);
 if(this.stylize()){this.stage.set("AI стилизиране…");await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));await stylizeHead(cut);this.debugFrame("3а. Стилизирана глава",cut);}
 this.stage.set("AI сегментация…");
 const segmenter=await this.segmenter();
 const result=segmenter.segment(cut);
 const mask=result.categoryMask;
 if(!mask){result.close();throw new Error('AI моделът не върна маска.');}
 const labels=mask.getAsUint8Array(),mw=mask.width,mh=mask.height;
 const pixels=g.getImageData(0,0,cut.width,cut.height);
 let count=0;
 const skinRows=new Array<number>(cut.height).fill(0),skinXs=new Array<number>(cut.height).fill(0);const skinSum=[0,0,0];let skinCount=0;
 for(let y=0;y<cut.height;y++)for(let x=0;x<cut.width;x++){
 const category=labels[Math.floor(y*mh/cut.height)*mw+Math.floor(x*mw/cut.width)];
 // Hair (1), face skin (3), accessories (5) within the detected head crop.
 const ox=a.x+x/cut.width*a.w,oy=a.y+y/cut.height*a.h;
 const fx=(ox-face.originX)/face.width,fy=(oy-face.originY)/face.height;
 const inside=fx>=-.16&&fx<=1.16&&fy>=-.48&&fy<=1.06;
 const keep=inside&&(category===1||category===3||(category===5&&fy<.65));
 if(!keep)pixels.data[(y*cut.width+x)*4+3]=0;else {count++;if(category===3){skinRows[y]++;skinXs[y]+=x;const i=(y*cut.width+x)*4;if(fy>.25&&fy<.8&&pixels.data[i]>pixels.data[i+1]&&pixels.data[i+1]>pixels.data[i+2]){for(let k=0;k<3;k++)skinSum[k]+=pixels.data[i+k];skinCount++;}}}
 }
 const mc=document.createElement("canvas");mc.width=mw;mc.height=mh;const mg=mc.getContext("2d");if(mg){const md=mg.createImageData(mw,mh);const colors=[[0,0,0],[160,90,240],[255,180,90],[80,220,130],[230,70,70],[80,160,255]];for(let i=0;i<labels.length;i++){const c=colors[labels[i]]??[255,255,255];md.data.set([...c,255],i*4);}mg.putImageData(md,0,0);this.debugFrame("4. AI маска – лилаво: коса, зелено: лице, синьо: аксесоари",mc);}
 result.close();
 if(count<cut.width*cut.height*.12)throw new Error('AI моделът не успя да отдели главата. Опитай с по-ясно лице.');
 g.putImageData(pixels,0,0);this.debugFrame("5. Глава след AI сегментация",cut);
 if(this.stylize()){
 const w=cut.width,h=cut.height,d=pixels.data;
 // Keep the largest connected foreground component, removing isolated debris.
 const seen=new Uint8Array(w*h),queue=new Int32Array(w*h);let largest:number[]=[];
 for(let i=0;i<w*h;i++){if(seen[i]||!d[i*4+3])continue;let end=1;queue[0]=i;seen[i]=1;
 for(let j=0;j<end;j++){const q=queue[j],x=q%w;for(const k of [x>0?q-1:-1,x<w-1?q+1:-1,q-w,q+w]){if(k>=0&&k<w*h&&!seen[k]&&d[k*4+3]){seen[k]=1;queue[end++]=k;}}}
 if(end>largest.length)largest=Array.from(queue.subarray(0,end));}
 const keep=new Uint8Array(w*h);for(const i of largest)keep[i]=1;
 const clean=new Uint8ClampedArray(d);
 for(let i=0;i<w*h;i++)if(!keep[i])clean[i*4+3]=0;
 // Remove a narrow contaminated fringe and feather the new edge.
 const alpha=new Uint8Array(w*h);
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(!keep[i])continue;let n=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)n+=keep[i+dy*w+dx];alpha[i]=n===9?255:n>=7?160:0;}
 for(let i=0;i<w*h;i++)clean[i*4+3]=alpha[i];
 // Mild color simplification and saturation, preserving facial features.
 for(let i=0;i<w*h;i++){if(!alpha[i])continue;const k=i*4,l=.299*clean[k]+.587*clean[k+1]+.114*clean[k+2];for(let c=0;c<3;c++){const v=l+(clean[k+c]-l)*1.12;clean[k+c]=.65*v+.35*Math.round(v/16)*16;}}
 g.putImageData(new ImageData(clean,w,h),0,0);
 const outline=document.createElement('canvas');outline.width=w;outline.height=h;const og=outline.getContext('2d')!;
 og.drawImage(cut,0,0);og.globalCompositeOperation='source-in';og.fillStyle='#30251f';og.fillRect(0,0,w,h);
 g.clearRect(0,0,w,h);for(const [dx,dy] of [[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,1],[-1,1],[1,-1]])g.drawImage(outline,dx,dy);
 const fg=document.createElement('canvas');fg.width=w;fg.height=h;fg.getContext('2d')!.putImageData(new ImageData(clean,w,h),0,0);g.drawImage(fg,0,0);
 this.debugFrame("5б. Почистена глава с рисуван контур",cut);
 }

 const eyeGeometry=(eyes:{x:number,y:number}[])=>{if(eyes.length!==2)return null;const [l,r]=eyes;return {x:(l.x+r.x)/2,y:(l.y+r.y)/2,d:Math.hypot(r.x-l.x,r.y-l.y),angle:Math.atan2(r.y-l.y,r.x-l.x)};};
 const srcEyes=eyeGeometry(face.eyes),dstEyes=eyeGeometry(dest.eyes);
 if(srcEyes&&dstEyes&&srcEyes.d>1&&dstEyes.d>1){
 const scale=fixed?1.02*dest.width/face.width:Math.max(.65*dest.width/face.width,Math.min(1.5*dest.width/face.width,dstEyes.d/srcEyes.d));
 const angle=dstEyes.angle-srcEyes.angle;
 let tx=dstEyes.x,ty=dstEyes.y;
 if(fixed){
 const maxRow=Math.max(...skinRows);let chinRow=skinRows.length-1;while(chinRow>0&&skinRows[chinRow]<Math.max(3,maxRow*.12))chinRow--;
 if(skinRows[chinRow]>0){
 const cx=a.x+(skinXs[chinRow]/skinRows[chinRow])/cut.width*a.w-srcEyes.x;
 const cy=a.y+chinRow/cut.height*a.h-srcEyes.y;
 const px=tx+scale*(cx*Math.cos(angle)-cy*Math.sin(angle)),py=ty+scale*(cx*Math.sin(angle)+cy*Math.cos(angle));
 const limit=dest.width*.30;tx+=Math.max(-limit,Math.min(limit,fixed.neck.x*canvas.width-px));ty+=Math.max(-limit,Math.min(limit,fixed.neck.y*canvas.height-py+dest.height*.035));
 }
 if(skinCount>0){
 const body=ctx.getImageData(0,0,canvas.width,canvas.height),data=body.data;
 const nx=fixed.neck.x,ny=fixed.neck.y;const sample=[0,0,0];let samples=0;
 const isSkin=(r:number,g:number,b:number)=>r>110&&r-g>12&&r-g<105&&g-b>8&&g-b<100;
 for(let y=Math.max(0,Math.floor((ny+.005)*canvas.height));y<Math.min(canvas.height,(ny+.035)*canvas.height);y++)for(let x=Math.max(0,Math.floor((nx-.025)*canvas.width));x<Math.min(canvas.width,(nx+.025)*canvas.width);x++){const i=(y*canvas.width+x)*4;if(data[i+3]>200&&isSkin(data[i],data[i+1],data[i+2])){for(let k=0;k<3;k++)sample[k]+=data[i+k];samples++;}}
 if(samples>20){const delta=sample.map((v,k)=>Math.max(-35,Math.min(35,(skinSum[k]/skinCount-v/samples)*.65)));for(let y=0;y<canvas.height*.45;y++)for(let x=0;x<canvas.width;x++){const u=x/canvas.width,v=y/canvas.height;const region=(Math.abs(u-nx)<.055&&v>ny-.015&&v<ny+.065)||(u<.16&&v>.12&&v<.32)||(u>.76&&v>.22&&v<.40);if(!region)continue;const i=(y*canvas.width+x)*4;if(data[i+3]>0&&isSkin(data[i],data[i+1],data[i+2]))for(let k=0;k<3;k++)data[i+k]+=delta[k];}ctx.putImageData(body,0,0);this.debugFrame("5а. Носия след цветова корекция",canvas);}
 }
 }
 ctx.save();ctx.translate(tx,ty);ctx.rotate(angle);ctx.scale(scale,scale);
 ctx.drawImage(cut,a.x-srcEyes.x,a.y-srcEyes.y,a.w,a.h);ctx.restore();
 }else ctx.drawImage(cut,b.x,b.y,b.w,b.h);
 this.debugFrame("6. Краен резултат",canvas);
 if(token===this.pending && templateToken===this.templateToken && pose===this.selectedPose())this.resultUrl.set(canvas.toDataURL('image/png'));
 } catch(e) {if(token===this.pending && templateToken===this.templateToken)this.error.set(e instanceof Error?e.message:'Грешка при разпознаване на лице.');} finally {this.processing.set(false);}
 }

 preview = signal('');
 filename = signal('');
 error = signal('');
 dragging = signal(false);
 notice = signal(false);
 color = signal('#059669');
 palette = signal<string[]>([]);
 colorInfo(legacy:boolean|'kiwi'=false){ return describeColor(this.color(),legacy); }
 readonly eyedropperCursor = 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2728%27 height=%2728%27 viewBox=%270 0 28 28%27%3E%3Cpath d=%27M3 25l2-7L19 4a3.5 3.5 0 0 1 5 5L10 23z%27 fill=%27white%27 stroke=%27black%27 stroke-width=%271.5%27/%3E%3Cpath d=%27m15 8 5 5%27 stroke=%27black%27 stroke-width=%272%27/%3E%3C/svg%3E") 3 25, crosshair';
 picking = signal(false);
 lens = signal<{x:number,y:number}|null>(null);
 moveLens(event: PointerEvent) {
 if(!this.picking())return;
 const img=event.currentTarget as HTMLImageElement, rect=img.getBoundingClientRect();
 const x=Math.min(img.naturalWidth-1,Math.max(0,Math.floor((event.clientX-rect.left)*img.naturalWidth/rect.width)));
 const y=Math.min(img.naturalHeight-1,Math.max(0,Math.floor((event.clientY-rect.top)*img.naturalHeight/rect.height)));
 this.lens.set({x:Math.max(0,Math.min(event.clientX-62,window.innerWidth-132)),y:event.clientY>=140 ? event.clientY-140 : event.clientY+32});
 requestAnimationFrame(()=>{if(!this.picking())return;const c=document.querySelector('canvas') as HTMLCanvasElement|null;const ctx=c?.getContext('2d');if(!ctx)return;ctx.clearRect(0,0,11,11);ctx.imageSmoothingEnabled=false;ctx.drawImage(img,x-5,y-5,11,11,0,0,11,11);});
 }

 pickPixel(event: MouseEvent) {
 if (!this.picking()) return;
 event.stopPropagation();
 const img = event.currentTarget as HTMLImageElement;
 const rect = img.getBoundingClientRect();
 const x = Math.min(img.naturalWidth-1, Math.max(0, Math.floor((event.clientX-rect.left)*img.naturalWidth/rect.width)));
 const y = Math.min(img.naturalHeight-1, Math.max(0, Math.floor((event.clientY-rect.top)*img.naturalHeight/rect.height)));
 const canvas = document.createElement('canvas'); canvas.width=1; canvas.height=1;
 const ctx=canvas.getContext('2d'); if(!ctx)return;
 ctx.drawImage(img,x,y,1,1,0,0,1,1);
 const d=ctx.getImageData(0,0,1,1).data;
 if(d[3]===0)return;
 this.setColor('#'+Array.from(d.slice(0,3)).map(v=>v.toString(16).padStart(2,'0')).join(''));
 this.picking.set(false); this.lens.set(null);
 }
 private pending = 0;
 private analyze(img: HTMLImageElement, preserveSettings = false) {
 const canvas = document.createElement('canvas');
 const scale = Math.min(1, 180 / Math.max(img.naturalWidth,img.naturalHeight));
 canvas.width = Math.max(1,Math.round(img.naturalWidth*scale));
 canvas.height = Math.max(1,Math.round(img.naturalHeight*scale));
 const ctx = canvas.getContext('2d'); if (!ctx) return;
 ctx.drawImage(img,0,0,canvas.width,canvas.height);
 const w=canvas.width,h=canvas.height,d=ctx.getImageData(0,0,w,h).data;
 const key=(r:number,g:number,b:number)=>[r,g,b].map(v=>Math.floor(v/32)).join(',');
 const edges=new Map<string,number>();
 const bins=new Map<string,{r:number,g:number,b:number,n:number,score:number}>();
 for(let y=0;y<h;y++) for(let x=0;x<w;x++){
 if(x>1 && y>1 && x<w-2 && y<h-2) continue;
 const i=(y*w+x)*4;if(d[i+3]<128)continue;
 const k=key(d[i],d[i+1],d[i+2]);edges.set(k,(edges.get(k)||0)+1);
 }
 const edgeMax=Math.max(1,...edges.values());
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
 const i=(y*w+x)*4;if(d[i+3]<128)continue;
 const r=d[i],g=d[i+1],b=d[i+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b),sat=(hi-lo)/Math.max(1,hi);
 if(lo>245)continue;
 const skin=r>g && g>b && r-g<95 && g-b<75 && sat<.65;
 const k=key(r,g,b),edge=(edges.get(k)||0)/edgeMax;
 const center=1-.5*Math.abs(x/w-.5)-.5*Math.abs(y/h-.5);
 const score=Math.max(.04,sat)*center*(skin ? .2 : 1)*(edge > .45 ? .08 : 1);
 const bin=bins.get(k)||{r:0,g:0,b:0,n:0,score:0};bin.r+=r;bin.g+=g;bin.b+=b;bin.n++;bin.score+=score;bins.set(k,bin);
 }
 const ranked=[...bins.values()].sort((a,b)=>b.score-a.score);
 const neutral=ranked.filter(v=>{const hi=Math.max(v.r,v.g,v.b)/v.n,lo=Math.min(v.r,v.g,v.b)/v.n;return hi<150 && (hi<55 || (hi-lo)/Math.max(1,hi)<.25);}).sort((a,b)=>b.n-a.n).slice(0,2);
 const colors=[...new Set([...ranked.slice(0,6),...neutral])].map(v=>'#'+[v.r,v.g,v.b].map(c=>Math.round(c/v.n).toString(16).padStart(2,'0')).join(''));
 this.palette.set(colors);if(!preserveSettings && !this.reusingSettings())this.setColor(colors[0]||'#059669');
 }
 drag(event: DragEvent, active: boolean) { event.preventDefault(); this.dragging.set(active); }
 drop(event: DragEvent) { this.drag(event,false); this.choose(event.dataTransfer?.files.item(0)); }
 choose(file: File | null | undefined, preserveSettings = false, isCurrent: () => boolean = () => true, signal?: AbortSignal): Promise<'loaded' | 'analysis-error' | false> {
 if (!file || this.processing() || signal?.aborted || !isCurrent()) return Promise.resolve(false);
 if (!['image/png','image/jpeg','image/webp'].includes(file.type)) { this.error.set('Избери PNG, JPG или WEBP изображение.'); return Promise.resolve(false); }
 if (file.size > 20 * 1024 * 1024) { this.error.set('Максималният размер е 20 MB.'); return Promise.resolve(false); }
 this.pendingUpload?.cancel();
 // The upload owns its handle; pending belongs only to the committed input.
 // A failed decode must leave that input's in-flight face analysis valid.
 const token = this.pending;
 const url = URL.createObjectURL(file);
 const img = new Image();
 return new Promise(resolve => {
  let settled = false;
  const finish = (loaded: 'loaded' | 'analysis-error' | false) => {
   if (settled) return; settled = true;
   img.onload = null; img.onerror = null;
   signal?.removeEventListener('abort', upload.cancel);
   if (!loaded) URL.revokeObjectURL(url);
   if (this.pendingUpload === upload) this.pendingUpload = undefined;
   resolve(loaded);
  };
  const upload = { cancel: () => finish(false) }; this.pendingUpload = upload;
  signal?.addEventListener('abort', upload.cancel, { once: true });
  img.onload = () => {
   if (settled || this.pendingUpload !== upload || token !== this.pending || !isCurrent() || this.processing()) { finish(false); return; }
   let replaced = false, analysisFailed = false;
   try {
    this.error.set(''); this.notice.set(false); this.picking.set(false);
    this.release(); this.resultUrl.set(''); this.preview.set(url); replaced = true;
    this.originalFile=file; this.filename.set(file.name);
    const inputToken = ++this.pending;
    if (!preserveSettings && !this.reusingSettings()) this.glassesMode.set('auto');
    this.glassesStatus.set('analyzing'); this.glassesConfidence.set(0); this.glassesMessage.set('Подготвям локалния анализ…');
    // Palette failure must not prevent the independent face analysis from starting.
    try { this.analyze(img, preserveSettings); } catch { analysisFailed = true; }
    void this.analyzeGlasses(img,inputToken);
   } catch {
    analysisFailed = true;
    if (replaced) { this.glassesStatus.set('uncertain'); this.glassesMessage.set('Локалният анализ не завърши. Можете да изберете очилата ръчно.'); }
   } finally {
    if (analysisFailed) this.error.set(replaced ? 'Снимката е заредена, но локалният анализ не завърши успешно.' : 'Изображението не може да бъде заредено.');
    // After replacement the active input owns the URL, even if analysis failed.
    finish(replaced ? analysisFailed ? 'analysis-error' : 'loaded' : false);
   }
  };
  img.onerror = () => { if (!settled && this.pendingUpload === upload && token === this.pending && isCurrent()) this.error.set('Изображението не може да бъде прочетено.'); finish(false); };
  img.src = url;
 });
 }
 private release() { if (this.preview()) URL.revokeObjectURL(this.preview()); }
 clear() { if(this.processing())return; this.pendingUpload?.cancel(); this.cloudError.set(''); this.resultUrl.set(''); this.picking.set(false); ++this.pending; this.release(); this.preview.set(''); this.originalFile=undefined; this.filename.set(''); this.palette.set([]); this.setColor('#059669'); this.error.set(''); this.notice.set(false); this.glassesStatus.set('uncertain'); if(!this.reusingSettings())this.glassesMode.set('auto'); this.glassesConfidence.set(0); this.glassesMessage.set('Качи снимка, за да проверя лицето локално.'); }
 ngOnDestroy() { this.dictionaryDestroyed=true; this.dictionaryAbort?.abort(); this.pendingUpload?.cancel(); ++this.pending; ++this.templateToken; this.release(); }
}
bootstrapApplication(App).catch(console.error);
