import { Component, signal, OnDestroy } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { version } from '../package.json';
document.title = 'Nosia – v' + version;

@Component({
 selector: 'app-root',
 template: `
 <main class="min-h-screen bg-stone-950 text-stone-100">
 <div class="h-2 bg-gradient-to-r from-white via-emerald-600 to-red-600"></div>
 <header class="max-w-6xl mx-auto px-6 py-6 flex items-center justify-between border-b border-stone-800">
 <span class="font-black text-2xl tracking-widest text-emerald-400">NOSIA 🇧🇬</span><span class="text-xs text-stone-400">v{{version}}</span>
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
 <button type="button" (click)="picker.click()" (dragover)="drag($event,true)" (dragleave)="drag($event,false)" (drop)="drop($event)" [class.border-emerald-400]="dragging()" class="w-full min-h-72 rounded-xl border-2 border-dashed border-stone-600 bg-stone-950 flex flex-col items-center justify-center p-4 hover:border-emerald-400 cursor-pointer">
 @if (preview()) { <img [src]="preview()" alt="Оригинално изображение" class="max-h-64 max-w-full object-contain"> <span class="text-xs text-stone-400 mt-3 break-all">{{filename()}}</span> }
 @else { <span class="text-5xl text-emerald-400 mb-4">↑</span><span class="font-semibold">Пусни изображение тук</span><span class="text-sm text-stone-400 mt-2">или натисни, за да избереш файл</span><span class="text-xs text-stone-500 mt-4">PNG, JPG, WEBP · до 20 MB</span> }
 </button>
 @if (preview()) { <button type="button" class="mt-4 text-sm text-red-400 hover:underline" (click)="clear()">Премахни изображението</button> }
 @if (error()) { <p role="alert" class="mt-3 text-red-400 text-sm">{{error()}}</p> }
 </section>

 </div>
 <div class="text-center mt-8">
 <button type="button" [disabled]="!preview()" (click)="notice.set(true)" class="rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed px-10 py-4 font-bold text-white">Облечи в носия</button>
 @if (notice()) { <p role="status" class="mt-4 text-amber-300 text-sm">Изображението е готово за обработка. Генерирането ще бъде добавено в следваща версия.</p> }
 <p class="mt-5 text-xs text-stone-500">Изображението остава в твоя браузър.</p>
 </div>
 <div class="max-w-3xl mx-auto mt-8">
 <section class="rounded-2xl border border-stone-700 bg-stone-900 p-5">
 <h2 class="font-bold mb-4">2. Герой в носия</h2>
 <div class="min-h-72 rounded-xl border border-stone-700 bg-stone-950 flex flex-col items-center justify-center text-center p-6">
 <span class="text-5xl text-stone-600 mb-4">◇</span><p class="text-stone-400">Тук ще се появи резултатът</p><p class="text-xs text-stone-500 mt-2">AI обработката предстои</p>
 </div>
 <button type="button" disabled class="mt-4 rounded-xl border border-stone-700 px-5 py-3 text-stone-500 disabled:cursor-not-allowed">+ Генерирай друга поза</button><p class="mt-2 text-xs text-stone-500">Допълнителните пози ще се появяват под първия резултат.</p>
 </section>
 </div>
 </section>
 <footer class="text-center text-stone-500 text-xs py-8 border-t border-stone-800">◇ NOSIA · Създадено с български дух ◇</footer>
 </main>`
})
class App implements OnDestroy {
 readonly version = version;
 preview = signal('');
 filename = signal('');
 error = signal('');
 dragging = signal(false);
 notice = signal(false);
 private pending = 0;
 drag(event: DragEvent, active: boolean) { event.preventDefault(); this.dragging.set(active); }
 drop(event: DragEvent) { this.drag(event,false); this.choose(event.dataTransfer?.files.item(0)); }
 choose(file: File | null | undefined) {
 if (!file) return;
 const token = ++this.pending;
 this.error.set(''); this.notice.set(false);
 if (!['image/png','image/jpeg','image/webp'].includes(file.type)) { this.error.set('Избери PNG, JPG или WEBP изображение.'); return; }
 if (file.size > 20 * 1024 * 1024) { this.error.set('Максималният размер е 20 MB.'); return; }
 const url = URL.createObjectURL(file);
 const img = new Image();
 img.onload = () => { if (token !== this.pending) { URL.revokeObjectURL(url); return; } this.release(); this.preview.set(url); this.filename.set(file.name); };
 img.onerror = () => { URL.revokeObjectURL(url); if (token === this.pending) this.error.set('Изображението не може да бъде прочетено.'); };
 img.src = url;
 }
 private release() { if (this.preview()) URL.revokeObjectURL(this.preview()); }
 clear() { ++this.pending; this.release(); this.preview.set(''); this.filename.set(''); this.error.set(''); this.notice.set(false); }
 ngOnDestroy() { this.clear(); }
}
bootstrapApplication(App).catch(console.error);
