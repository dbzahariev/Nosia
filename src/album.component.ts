import { Component, ElementRef, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { AlbumRecord, AlbumService } from './album.service';

type AlbumCard = AlbumRecord & { url: string };
const labels = {
  bg: {
    reuse: 'Използвай за нова генерация',
    title: 'Моят албум', count: 'запазени изображения',
    local: 'Албумът се съхранява локално в текущия браузър. Изчистването на данните на сайта може да го изтрие.',
    empty: 'Все още нямате запазени изображения. Вашите успешни генерации ще се появяват тук автоматично.',
    view: 'Преглед', rename: 'Преименувай', download: 'Изтегли', remove: 'Изтрий',
    save: 'Запази', cancel: 'Отказ', close: 'Затвори', name: 'Име на изображението',
    confirm: 'Да изтрия ли това изображение от локалния албум? Това не променя AI лимитите.',
    error: 'Локалният албум не е достъпен или операцията не беше записана. Проверете свободното място и разрешенията на браузъра и опитайте отново.',
    retry: 'Опитай отново', loading: 'Зареждане…', nameConflict: 'Вече съществува изображение с това име.'
  },
  en: {
    title: 'My Album', count: 'saved images',
    local: 'Your album is stored locally in this browser. Clearing site data may delete it.',
    empty: 'No saved images yet. Your successful generations will appear here automatically.',
    reuse: 'Use for new generation', view: 'View', rename: 'Rename', download: 'Download', remove: 'Delete',
    save: 'Save', cancel: 'Cancel', close: 'Close', name: 'Image name',
    confirm: 'Delete this image from your local album? This does not change AI limits.',
    error: 'The local album is unavailable or the operation could not be saved. Check browser storage and permissions, then try again.',
    retry: 'Try again', loading: 'Loading…', nameConflict: 'An image with this name already exists.'
  }
};

@Component({
  selector: 'nosia-album',
  template: `
  <section class="rounded-xl border border-green-700 bg-green-950/70 p-5 mt-7" aria-labelledby="album-title">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-3">
      <h2 id="album-title" class="text-lime-300 font-bold tracking-wider">05 / {{t('title')}}</h2>
      <span class="text-sm text-green-200" aria-live="polite">{{items().length}} {{t('count')}}</span>
    </div>
    <p class="text-xs text-green-300 mb-4">{{t('local')}}</p>
    @if(nameConflict()) { <p role="alert" class="text-amber-300 mb-3">{{t('nameConflict')}}</p> }
    @if(error()) { <p role="alert" class="text-amber-300 mb-3">{{t('error')}}</p>
      <button type="button" class="underline mb-4" (click)="refresh()">{{t('retry')}}</button> }
    @if(loading()) { <p role="status" class="text-green-200">{{t('loading')}}</p> }
    @else if(!error() && !items().length) { <p class="text-green-200 py-6">{{t('empty')}}</p> }
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      @for(item of items(); track item.id) {
        <article class="rounded-lg border border-green-800 bg-black/20 p-3">
          <button type="button" class="w-full rounded bg-white overflow-hidden" (click)="openPreview(item)" [attr.aria-label]="t('view') + ': ' + item.name">
            <img [src]="item.url" [alt]="item.name" loading="lazy" class="h-56 w-full object-contain">
          </button>
          <h3 class="font-bold text-green-100 mt-3 break-words">{{item.name}}</h3>
          <time class="text-xs text-green-300" [attr.datetime]="item.generatedAt">{{date(item.generatedAt)}}</time>
          @if(editingId()===item.id) {
            <form class="flex flex-wrap gap-2 mt-3" (submit)="$event.preventDefault(); rename(item.id)">
              <input type="text" maxlength="120" required [attr.aria-label]="t('name')" [value]="draft()" (input)="draft.set($any($event.target).value); nameConflict.set(false)" class="min-w-0 w-full rounded border border-green-700 bg-[#000a03] p-2 text-green-100">
              <button type="submit" [disabled]="busy() || !draft().trim()" class="rounded border border-green-700 px-3 py-1">{{t('save')}}</button>
              <button type="button" (click)="editingId.set(null); nameConflict.set(false)" class="underline">{{t('cancel')}}</button>
            </form>
          }
          <div class="flex flex-wrap gap-2 mt-3 text-sm">
            <button type="button" (click)="openPreview(item)" class="rounded border border-green-700 px-3 py-1">{{t('view')}}</button>
            <button type="button" [disabled]="busy()" (click)="beginRename(item)" class="rounded border border-green-700 px-3 py-1">{{t('rename')}}</button>
            <a [href]="item.url" [download]="filename(item)" class="rounded border border-green-700 px-3 py-1">{{t('download')}}</a>
            <button type="button" [disabled]="busy()" (click)="remove(item)" class="rounded border border-red-800 text-red-300 px-3 py-1">{{t('remove')}}</button>
          </div>
        </article>
      }
    </div>
    <dialog #viewer [attr.aria-label]="t('view')" (close)="selected.set(null)" (click)="$event.target===viewer && closePreview()" class="max-w-[95vw] max-h-[95vh] rounded-xl border border-green-700 bg-[#000a03] p-4 text-green-100 backdrop:bg-black/80">
      @if(selected(); as item) {
        <div class="flex items-center justify-between gap-4 mb-3"><h3>{{item.name}}</h3>
          <button type="button" (click)="closePreview()" class="rounded border border-green-700 px-3 py-1">{{t('close')}}</button></div>
        <img [src]="item.url" [alt]="item.name" class="max-h-[78vh] max-w-full object-contain mx-auto">
        <button type="button" (click)="reuse.emit(item)" class="mt-3 rounded border border-green-700 px-3 py-2">{{t('reuse')}}</button>
      }
    </dialog>
  </section>`
})
export class AlbumComponent implements OnDestroy {
  readonly reuse = output<AlbumRecord>();
  readonly language = input<'bg' | 'en'>('bg');
  private readonly album = inject(AlbumService);
  readonly items = signal<AlbumCard[]>([]);
  readonly selected = signal<AlbumCard | null>(null);
  readonly editingId = signal<string | null>(null);
  readonly draft = signal('');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal(false);
  readonly nameConflict = signal(false);
  @ViewChild('viewer', { static: true }) private viewer!: ElementRef<HTMLDialogElement>;
  private loadSequence = 0;
  private readonly urls = new Map<string, string>();

  constructor() { effect(() => { this.album.revision(); void this.refresh(); }); }
  t(key: keyof typeof labels.bg): string { return labels[this.language()][key]; }
  date(value: string): string { return new Date(value).toLocaleString(this.language() === 'bg' ? 'bg-BG' : 'en-GB'); }
  filename(item: AlbumRecord): string {
    const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' } as Record<string, string>)[item.mimeType] || item.mimeType.split('/')[1] || 'image';
    return item.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') + '.' + extension;
  }
  async refresh(): Promise<void> {
    const sequence = ++this.loadSequence;
    this.loading.set(true);
    try {
      const records = await this.album.getAll();
      if (sequence !== this.loadSequence) return;
      const present = new Set(records.map(item => item.id));
      if (this.selected() && !present.has(this.selected()!.id)) this.closePreview();
      for (const [id, url] of this.urls) if (!present.has(id)) { URL.revokeObjectURL(url); this.urls.delete(id); }
      this.items.set(records.map(item => {
        let url = this.urls.get(item.id);
        if (!url) { url = URL.createObjectURL(item.image); this.urls.set(item.id, url); }
        return { ...item, url };
      }));
      if (this.selected()) this.selected.set(this.items().find(item => item.id === this.selected()!.id) || null);
      this.error.set(false);
    } catch { if (sequence === this.loadSequence) this.error.set(true); }
    finally { if (sequence === this.loadSequence) this.loading.set(false); }
  }
  openPreview(item: AlbumCard): void { this.selected.set(item); this.viewer.nativeElement.showModal(); }
  closePreview(): void { this.viewer.nativeElement.close(); this.selected.set(null); }
  beginRename(item: AlbumCard): void { this.nameConflict.set(false); this.editingId.set(item.id); this.draft.set(item.name); }
  async rename(id: string): Promise<void> {
    if (this.busy() || !this.draft().trim()) return;
    this.nameConflict.set(false);
    this.busy.set(true);
    try { await this.album.rename(id, this.draft()); this.editingId.set(null); }
    catch (error) {
      if (error instanceof Error && error.message === 'ALBUM_NAME_EXISTS') this.nameConflict.set(true);
      else this.error.set(true);
    }
    finally { this.busy.set(false); }
  }
  async remove(item: AlbumCard): Promise<void> {
    if (this.busy() || !confirm(this.t('confirm'))) return;
    this.busy.set(true);
    try { await this.album.delete(item.id); }
    catch { this.error.set(true); }
    finally { this.busy.set(false); }
  }
  ngOnDestroy(): void {
    ++this.loadSequence;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
