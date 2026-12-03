import { FaceDetector, FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { Component, signal, computed, OnDestroy } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import packageInfo from '../package.json';
type OrtSession = {inputNames:string[];outputNames:string[];run(feeds:Record<string,unknown>):Promise<Record<string,{data:ArrayLike<number>}>>};
type OrtRuntime = {env:{wasm:{numThreads:number}};InferenceSession:{create(url:string,options:{executionProviders:string[]}):Promise<OrtSession>};Tensor:new(type:string,data:Float32Array,dims:number[])=>unknown};
let runtimePromise:Promise<OrtRuntime>|undefined;
let styleSession:Promise<OrtSession>|undefined;
function loadOrt():Promise<OrtRuntime>{
 return runtimePromise??=new Promise<OrtRuntime>((resolve,reject)=>{
 const script=document.createElement('script');script.src='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.11.0/dist/ort.js';
 script.onload=()=>{const ort=(window as unknown as {ort:OrtRuntime}).ort;if(!ort){reject(new Error('ONNX_LOAD'));return;}ort.env.wasm.numThreads=1;resolve(ort);};
 script.onerror=()=>{script.remove();reject(new Error('ONNX_NETWORK'));};document.head.appendChild(script);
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
 const a=result[session.outputNames[0]].data;if(a.length!==n*3)throw new Error('UNEXPECTED_AI');
 const pixels=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++){for(let k=0;k<3;k++)pixels[i*4+k]=(a[k*n+i]+1)*127.5;pixels[i*4+3]=255;}
 g.putImageData(new ImageData(pixels,512,512),0,0);
 const ctx=cut.getContext('2d')!;ctx.clearRect(0,0,cut.width,cut.height);ctx.drawImage(c,x,y,w,h,0,0,cut.width,cut.height);
}

const version = packageInfo.version;
document.title = 'Nosia – v' + version;

type FixedTemplate = {
 body: string;
 face: { x: number; y: number; width: number; height: number };
 eyes: Array<{ x: number; y: number }>;
 neck: { x: number; y: number };
};

const ERROR_MESSAGES: Record<string, { bg: string; en: string }> = {
  onnxLoad: { bg: 'ONNX не се зареди.', en: 'ONNX failed to load.' },
  onnxNetwork: { bg: 'ONNX не може да се зареди.', en: 'ONNX could not be loaded.' },
  unexpectedAi: { bg: 'Неочакван AI резултат.', en: 'Unexpected AI result.' },
  templateRead: { bg: 'Шаблонът не може да бъде прочетен.', en: 'The template could not be read.' },
  templateCoordinates: { bg: 'Липсват координати на шаблона.', en: 'Template coordinates are missing.' },
  faceOriginal: { bg: 'Не е открито лице в оригиналното изображение. Опитай с по-ясно или по-близко лице.', en: 'No face was detected in the original image. Try a clearer image or a closer face.' },
  faceTemplate: { bg: 'Не е открито лице в избрания шаблон на носията.', en: 'No face was detected in the selected costume template.' },
  headProcess: { bg: 'Не може да се обработи главата.', en: 'The head could not be processed.' },
  noMask: { bg: 'AI моделът не върна маска.', en: 'The AI model did not return a mask.' },
  headSegment: { bg: 'AI моделът не успя да отдели главата. Опитай с по-ясно лице.', en: 'The AI model could not isolate the head. Try a clearer face.' },
  faceDetect: { bg: 'Грешка при разпознаване на лице.', en: 'Face detection error.' },
  fileType: { bg: 'Избери PNG, JPG или WEBP изображение.', en: 'Choose a PNG, JPG, or WEBP image.' },
  fileSize: { bg: 'Максималният размер е {limit} MB.', en: 'Maximum file size is {limit} MB.' },
  imageRead: { bg: 'Изображението не може да бъде прочетено.', en: 'The image could not be read.' }
};

@Component({
 selector: 'app-root',
 template: `
 <main class="min-h-screen bg-stone-950 text-stone-100">
 <div class="h-2 bg-gradient-to-r from-white via-emerald-600 to-red-600"></div>
 <header class="max-w-6xl mx-auto px-6 py-6 flex items-center justify-between border-b border-stone-800">
 <span class="font-black text-2xl tracking-widest text-emerald-400">NOSIA 🇧🇬</span><div class="flex items-center gap-3"><div class="flex gap-1 text-xs"><button type="button" (click)="language.set('bg')" [attr.aria-pressed]="language()==='bg'" class="rounded px-2 py-1 border border-stone-600" [class.text-emerald-400]="language()==='bg'">BG</button><button type="button" (click)="language.set('en')" [attr.aria-pressed]="language()==='en'" class="rounded px-2 py-1 border border-stone-600" [class.text-emerald-400]="language()==='en'">EN</button></div><span class="text-xs text-stone-400">v{{version}}</span></div>
 </header>
 <section class="max-w-6xl mx-auto px-6 py-12">
 <div class="text-center mb-10">
 <div class="text-red-400 tracking-[.5em] text-xl" aria-hidden="true">◇ ◆ ◇ ◆ ◇</div>
 <h1 class="text-4xl md:text-5xl font-black mt-4">Облечи героя си в носия</h1>
 <p class="text-stone-400 mt-4">Дай български дух на любимия си герой.</p>
 </div>
 <div class="grid gap-6 max-w-3xl mx-auto">
 <section class="rounded-2xl border border-stone-700 bg-stone-900 p-5">
 <h2 class="font-bold mb-4">1. Оригинално изображение</h2>
 <input #picker type="file" accept="image/png,image/jpeg,image/webp" class="hidden" (change)="choose(picker.files?.item(0)); picker.value = ''">
 <button type="button" (click)="picking() ? null : picker.click()" [style.cursor]="picking() ? eyedropperCursor : null" (dragover)="drag($event,true)" (dragleave)="drag($event,false)" (drop)="drop($event)" [class.border-emerald-400]="dragging()" class="w-full min-h-72 rounded-xl border-2 border-dashed border-stone-600 bg-stone-950 flex flex-col items-center justify-center p-4 hover:border-emerald-400 cursor-pointer">
 @if (preview()) { <img (pointermove)="moveLens($event)" (pointerleave)="lens.set(null)" (click)="pickPixel($event)" [style.cursor]="picking() ? eyedropperCursor : null" [src]="preview()" alt="Оригинално изображение" class="max-h-64 max-w-full object-contain"> <span class="text-xs text-stone-400 mt-3 break-all">{{filename()}}</span> }
 @else { <span class="text-5xl text-emerald-400 mb-4">↑</span><span class="font-semibold">Пусни изображение тук</span><span class="text-sm text-stone-400 mt-2">или натисни, за да избереш файл</span><span class="text-xs text-stone-500 mt-4">PNG, JPG, WEBP · до {{maxFileSizeMb}} MB</span> }
 </button>
 @if (preview()) { <button type="button" class="mt-4 text-sm text-red-400 hover:underline" (click)="clear()">Премахни изображението</button> }
 @if (preview()) {
 <div class="mt-5 border-t border-stone-700 pt-4">
 <h3 class="font-semibold">Характерен цвят на героя</h3>
 <div class="flex items-center gap-3 mt-3 flex-wrap">
 <input type="color" aria-label="Цвят на ризата" [value]="color()" (input)="color.set($any($event.target).value)" class="w-12 h-10 cursor-pointer">
 <span class="font-mono">{{color()}}</span>
 <button type="button" title="Натисни върху желания пиксел от снимката." (click)="picking.set(!picking()); lens.set(null)" [attr.aria-pressed]="picking()" class="flex items-center gap-2 rounded-lg border border-stone-600 px-3 py-2 hover:border-emerald-400" [class.text-emerald-400]="picking()"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 5 5 5M3 21l3-1 12-12a2.8 2.8 0 0 0-4-4L2 16v5z"/></svg>Пипетка</button>

 @for (swatch of palette(); track swatch) {
 <button type="button" [style.background-color]="swatch" [attr.aria-label]="'Избери '+swatch" [attr.aria-pressed]="color() === swatch" (click)="color.set(swatch)" class="w-9 h-9 rounded-lg border border-stone-500"></button>
 }
 </div>
 <p class="text-xs text-stone-400 mt-2">Автоматично предложение за цвета на ризата. Можеш да го смениш.</p>
 </div>
 }
 @if (error()) { <p role="alert" class="mt-3 text-red-400 text-sm">{{error()}}</p> }
 </section>

 </div>
 @if (picking() && lens(); as l) { <div aria-hidden="true" class="fixed z-50 pointer-events-none rounded-full overflow-hidden border-2 border-white shadow-xl" [style.left.px]="l.x" [style.top.px]="l.y" style="width:132px;height:132px;transform:none"><canvas #lensCanvas width="11" height="11" [style.width.px]="132" [style.height.px]="132" style="image-rendering:pixelated"></canvas><div class="absolute inset-0" style="background-image:linear-gradient(to right,#0005 1px,transparent 1px),linear-gradient(to bottom,#0005 1px,transparent 1px);background-size:12px 12px"></div><div class="absolute border-2 border-white outline outline-black" style="width:12px;height:12px;left:58px;top:58px"></div></div> }
 <section class="max-w-3xl mx-auto mt-6 rounded-2xl border border-stone-700 bg-stone-900 p-5">
 <h2 class="font-bold mb-3">Избери носия</h2>
 <div class="grid grid-cols-2 gap-3">
 @for (pose of poses; track pose) {
 <button type="button" (click)="selectTemplate(pose)" [attr.aria-pressed]="selectedPose() === pose" [class.ring-2]="selectedPose() === pose" class="rounded-xl border border-stone-700 ring-emerald-400 p-2 hover:border-emerald-400">
 <span class="block font-semibold mb-2">{{$index === 0 ? "Знаменосец" : "Хороиграч"}}</span><img [src]="pose" [alt]="$index === 0 ? 'Знаменосец' : 'Хороиграч'" class="h-28 w-full object-contain">
 </button>
 }
 </div>
 <p class="text-xs text-stone-400 mt-3">Избраният цвят се прилага върху бялата риза. Лицето се открива автоматично.</p>
 </section>
 <div class="text-center mt-8">
 <label class="flex justify-center items-center gap-2 mb-4 text-sm"><input type="checkbox" [checked]="stylize()" [disabled]="processing()" (change)="stylize.set($any($event.target).checked)"> AI рисуван стил (експериментален)</label>
 <button type="button" [disabled]="!preview() || !templateUrl() || processing()" (click)="renderCostume()" class="rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed px-10 py-4 font-bold text-white">{{processing() ? stage() : "Облечи в носия"}}</button>
 @if (notice()) { <p role="status" class="mt-4 text-amber-300 text-sm">Изображението е готово за обработка. Генерирането ще бъде добавено в следваща версия.</p> }
 <p class="mt-5 text-xs text-stone-500">Изображението остава в твоя браузър.</p>
 </div>
 <div class="max-w-3xl mx-auto mt-8">
 <section class="rounded-2xl border border-stone-700 bg-stone-900 p-5">
 <h2 class="font-bold mb-4">2. Герой в носия</h2>
 <div class="min-h-72 rounded-xl border border-stone-700 bg-stone-950 flex flex-col items-center justify-center text-center p-6">
 @if (resultUrl()) { <img [src]="resultUrl()" alt="Преоцветена носия" class="max-h-96 max-w-full object-contain"><a [href]="resultUrl()" download="nosia.png" class="mt-4 rounded-lg bg-emerald-700 px-5 py-3">Свали PNG</a> } @else { <span class="text-5xl text-stone-600 mb-4">◇</span><p class="text-stone-400">Тук ще се появи резултатът</p> }
 </div>
 <label class="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" [checked]="debug()" (change)="debug.set($any($event.target).checked)"> Debug режим</label>
 @if(debug()){<div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">@for(frame of debugFrames();track frame.label){<div class="rounded-lg border border-stone-700 p-3"><p class="text-xs mb-2">{{frame.label}}</p><img [src]="frame.url" [alt]="frame.label" class="w-full max-h-80 object-contain bg-stone-950"></div>}</div>}
 <button type="button" disabled class="mt-4 rounded-xl border border-stone-700 px-5 py-3 text-stone-500 disabled:cursor-not-allowed">+ Генерирай друга поза</button><p class="mt-2 text-xs text-stone-500">Допълнителните пози ще се появяват под първия резултат.</p>
 </section>
 </div>
 </section>
 <footer class="text-center text-stone-500 text-xs py-8 border-t border-stone-800">◇ NOSIA · Създадено с български дух ◇ <a class="underline" href="ai-test.html">AI лаборатория</a></footer>
 </main>`
})
class App implements OnDestroy {
 readonly version = version;
 templateUrl = signal('');
 resultUrl = signal('');
 private templateImage: HTMLImageElement | null = null;
 private templateToken = 0;
 readonly poses = ['templates/pose-01.png','templates/action-02.png'];
 selectedPose = signal('');
 constructor() { this.selectTemplate(this.poses[0]); }
 selectTemplate(pose: string) {
 const token=++this.templateToken;
 this.selectedPose.set(pose); this.templateImage=null; this.templateUrl.set(''); this.resultUrl.set('');
 const img=new Image();
 img.onload=()=>{if(token!==this.templateToken)return;this.templateImage=img;this.templateUrl.set(pose);};
 img.onerror=()=>{if(token===this.templateToken)this.setError('templateRead');};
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
 this.processing.set(true);this.stage.set('Разпознаване на лице…');this.errorKey.set(null);this.debugFrames.set([]);
 try {
 const fixed: FixedTemplate | null = pose===this.poses[0] ? await fetch('templates/pose-01.json').then(async r=>{if(!r.ok)throw new Error('TEMPLATE_COORDINATES');return await r.json() as FixedTemplate;}) : null;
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
 if(!face)throw new Error('FACE_ORIGINAL');
 const dest:typeof face|undefined=fixed?{originX:fixed.face.x*canvas.width,originY:fixed.face.y*canvas.height,width:fixed.face.width*canvas.width,height:fixed.face.height*canvas.height,eyes:fixed.eyes.map((p:{x:number,y:number})=>({x:p.x*canvas.width,y:p.y*canvas.height}))}:detectHead(img);
 if(!dest)throw new Error('FACE_TEMPLATE');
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
 const g=cut.getContext('2d');if(!g)throw new Error('HEAD_PROCESS');
 g.drawImage(original,a.x,a.y,a.w,a.h,0,0,cut.width,cut.height);
 this.debugFrame("3. Изрязана глава преди AI",cut);
 if(this.stylize()){this.stage.set("AI стилизиране…");await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));await stylizeHead(cut);this.debugFrame("3а. Стилизирана глава",cut);}
 this.stage.set("AI сегментация…");
 const segmenter=await this.segmenter();
 const result=segmenter.segment(cut);
 const mask=result.categoryMask;
 if(!mask){result.close();throw new Error('NO_MASK');}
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
 if(count<cut.width*cut.height*.12)throw new Error('HEAD_SEGMENT');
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
 } catch(e) {if(token===this.pending && templateToken===this.templateToken)this.setError(({ONNX_LOAD:'onnxLoad',ONNX_NETWORK:'onnxNetwork',UNEXPECTED_AI:'unexpectedAi',TEMPLATE_COORDINATES:'templateCoordinates',FACE_ORIGINAL:'faceOriginal',FACE_TEMPLATE:'faceTemplate',HEAD_PROCESS:'headProcess',NO_MASK:'noMask',HEAD_SEGMENT:'headSegment'} as Record<string,string>)[e instanceof Error?e.message:''] ?? 'faceDetect');} finally {this.processing.set(false);}
 }

 preview = signal('');
 filename = signal('');
 language = signal<'bg'|'en'>('bg');
 readonly maxFileSizeMb = 20;
 readonly maxFileSizeBytes = this.maxFileSizeMb * 1024 * 1024;
 private errorKey = signal<{key:string; params?:Record<string,string|number>} | null>(null);
 error = computed(() => { const item=this.errorKey(); if(!item)return ''; const message=ERROR_MESSAGES[item.key]?.[this.language()] ?? item.key; return message.replace(/\{(\w+)\}/g,(_,name)=>String(item.params?.[name] ?? '')); });
 private setError(key:string, params?:Record<string,string|number>) { this.errorKey.set({key,params}); }
 dragging = signal(false);
 notice = signal(false);
 color = signal('#059669');
 palette = signal<string[]>([]);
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
 this.color.set('#'+Array.from(d.slice(0,3)).map(v=>v.toString(16).padStart(2,'0')).join(''));
 this.picking.set(false); this.lens.set(null);
 }
 private pending = 0;
 private analyze(img: HTMLImageElement) {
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
 this.palette.set(colors);this.color.set(colors[0]||'#059669');
 }
 drag(event: DragEvent, active: boolean) { event.preventDefault(); this.dragging.set(active); }
 drop(event: DragEvent) { this.drag(event,false); this.choose(event.dataTransfer?.files.item(0)); }
 choose(file: File | null | undefined) {
 if (!file) return;
 const token = ++this.pending;
 this.errorKey.set(null); this.notice.set(false); this.picking.set(false);
 if (!['image/png','image/jpeg','image/webp'].includes(file.type)) { this.setError('fileType'); return; }
 if (file.size > this.maxFileSizeBytes) { this.setError('fileSize',{limit:this.maxFileSizeMb}); return; }
 const url = URL.createObjectURL(file);
 const img = new Image();
 img.onload = () => { if (token !== this.pending) { URL.revokeObjectURL(url); return; } this.release(); this.resultUrl.set(''); this.preview.set(url); this.filename.set(file.name); this.analyze(img); };
 img.onerror = () => { URL.revokeObjectURL(url); if (token === this.pending) this.setError('imageRead'); };
 img.src = url;
 }
 private release() { if (this.preview()) URL.revokeObjectURL(this.preview()); }
 clear() { this.resultUrl.set(''); this.picking.set(false); ++this.pending; this.release(); this.preview.set(''); this.filename.set(''); this.palette.set([]); this.color.set('#059669'); this.errorKey.set(null); this.notice.set(false); }
 ngOnDestroy() { this.clear(); ++this.templateToken;  }
}
bootstrapApplication(App).catch(console.error);