import { Component, ElementRef, OnDestroy, ViewChild, effect, inject, input, output, signal } from '@angular/core';
import { AlbumOriginal, AlbumRecord, AlbumService } from './album.service';

export type OriginalReuseRequest = { original: AlbumOriginal; signal: AbortSignal; isCurrent: () => boolean; done: (message: string) => void };

type AlbumCard = AlbumRecord & { url: string };
const labels = {
  bg: {
    original: 'Преглед на оригинала', useOriginal: 'Използвай оригинала', back: 'Към резултата',
    reuse: 'Възстанови промпта и настройките',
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
    original: 'Преглед на оригинала', useOriginal: 'Използвай оригинала', back: 'Към резултата',
    title: 'My Album', count: 'saved images',
    local: 'Your album is stored locally in this browser. Clearing site data may delete it.',
    empty: 'No saved images yet. Your successful generations will appear here automatically.',
    reuse: 'Restore prompt and settings', view: 'View', rename: 'Rename', download: 'Download', remove: 'Delete',
    save: 'Save', cancel: 'Cancel', close: 'Close', name: 'Image name',
    confirm: 'Delete this image from your local album? This does not change AI limits.',
    error: 'The local album is unavailable or the operation could not be saved. Check browser storage and permissions, then try again.',
    retry: 'Try again', loading: 'Loading…', nameConflict: 'An image with this name already exists.'
  }
};

@Component({
  selector: 'nosia-album',
  styles: [`
    .album-viewer { position: fixed; inset: 0; margin: auto; box-sizing: border-box;
      width: min(56rem, calc(100vw - 2rem)); max-width: calc(100vw - 2rem);
      max-height: calc(100dvh - 2rem); overflow: auto; }
    .preview-image { display: block; width: auto; height: auto; max-width: 100%;
      max-height: min(42dvh, 26rem); object-fit: contain; margin-inline: auto; }
    .preview-actions { display: flex; flex-wrap: wrap; gap: .75rem; margin-top: 1rem; }
    .preview-actions > * { max-width: 100%; overflow-wrap: anywhere; }
    .preview-prompt { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16rem; overflow: auto; }
  `],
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
    <dialog #viewer [attr.aria-label]="previewTitle()" (cancel)="onViewerCancel($event)" (close)="onPreviewClosed()" (click)="onViewerClick($event)" class="album-viewer rounded-xl border border-green-700 bg-[#000a03] p-4 text-green-100 backdrop:bg-black/80">
      @if(selected(); as item) {
        <div class="flex items-center justify-between gap-4 mb-3"><h3 class="min-w-0 break-words">{{previewTitle()}}</h3>
          <button type="button" (click)="dismissPreview()" class="shrink-0 rounded border border-green-700 px-3 py-1"><span aria-hidden="true">× </span>{{t('close')}}</button></div>
        @if(originalPreview(); as original) {
          <p class="mb-2 break-words">{{original.name}}</p>
          <details class="mb-3">
            <summary>Свързани изображения: {{originalLinks().length}}</summary>
            <ul class="list-disc pl-5">
              @for(link of originalLinks(); track link.id) {
                <li>{{link.name}} @if(link.id===item.id) { <strong>(текущ запис)</strong> }</li>
              }
            </ul>
          </details>
          <img [src]="original.url" [alt]="original.name" (error)="originalImageFailed()" class="preview-image">
          <div class="preview-actions">
            <a [href]="original.url" [download]="original.name" class="rounded border border-green-700 px-3 py-2">Изтегли оригинала</a>
            <button type="button" [disabled]="generating() || originalBusy() || busy()" (click)="reuseOriginal()" class="rounded border border-green-700 px-3 py-2">{{t('useOriginal')}}</button>
            <button type="button" (click)="resetOriginal()" class="rounded border border-green-700 px-3 py-2">{{t('back')}}</button>
          </div>
          <div class="preview-actions">
            <button type="button" [disabled]="busy() || originalBusy()" (click)="removeOriginal(false)" class="rounded border border-amber-700 text-amber-300 px-3 py-2">Премахни връзката с текущото изображение</button>
            <button type="button" [disabled]="busy() || originalBusy()" (click)="removeOriginal(true)" class="rounded border border-red-800 text-red-300 px-3 py-2">Изтрий оригинала навсякъде</button>
          </div>
        } @else {
          <img [src]="item.url" [alt]="item.name" class="preview-image">
          <div class="preview-actions">
            <button type="button" [disabled]="originalBusy() || busy()" (click)="viewOriginal()" class="rounded border border-green-700 px-3 py-2">{{t('original')}}</button>
            <a [href]="item.url" [download]="filename(item)" class="rounded border border-green-700 px-3 py-2">{{t('download')}}</a>
          </div>
        }
        <section class="mt-4 border-t border-green-800 pt-3" aria-label="Запазен английски промпт">
          <h4 class="font-bold">Запазен английски промпт</h4>
          <pre class="preview-prompt text-sm mt-2" tabindex="0">{{item.prompt}}</pre>
          @if(item.promptBg){
            <h4 class="font-bold mt-3">Запазен BG контекст</h4>
            <pre class="preview-prompt text-sm mt-2" tabindex="0">{{item.promptBg}}</pre>
          } @else {
            <p class="text-xs mt-2">Липсва запазен BG контекст. Не се създава автоматичен превод на EN текста.</p>
          }
          <p class="text-xs mt-2">BG контекстът не е автоматичен превод на ръчните EN редакции. За редакция изберете EN в основния редактор.</p>
          <div class="preview-actions">
            <button type="button" [disabled]="generating()" (click)="reuse.emit(item)" class="rounded border border-green-700 px-3 py-2">{{t('reuse')}}</button>
            <button type="button" [disabled]="generating()" (click)="reusePrompt.emit(item)" class="rounded border border-green-700 px-3 py-2">Използвай промпта с текущите настройки</button>
          </div>
        </section>
        @if(originalBusy()) { <p role="status">Зареждане на оригинала…</p> }
        @if(originalMessage()) { <p role="status" class="text-amber-300 mt-3">{{originalMessage()}}</p> }
      }
    </dialog>
  </section>`
})
export class AlbumComponent implements OnDestroy {
  readonly reuse = output<AlbumRecord>();
  readonly reusePrompt = output<AlbumRecord>();
  readonly useOriginal = output<OriginalReuseRequest>();
  readonly generating = input(false);
  readonly originalPreview = signal<(AlbumOriginal & { url: string }) | null>(null);
  readonly originalMessage = signal('');
  readonly originalBusy = signal(false);
  readonly originalLinks = signal<AlbumRecord[]>([]);
  private originalSequence = 0;
  private reuseAbort?: AbortController;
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
      const original = this.originalPreview();
      if (original) {
        if (this.selected()?.originalId !== original.id) this.resetOriginal();
        else this.originalLinks.set(records.filter(record => record.originalId === original.id));
      }
      this.error.set(false);
    } catch { if (sequence === this.loadSequence) this.error.set(true); }
    finally { if (sequence === this.loadSequence) this.loading.set(false); }
  }
  openPreview(item: AlbumCard): void { this.resetOriginal(); this.selected.set(item); if (!this.viewer.nativeElement.open) this.viewer.nativeElement.showModal(); }
  previewTitle(): string {
    const name = this.selected()?.name;
    return name ? (this.originalPreview() ? 'Преглед на оригинала. ' : '') + name : this.t('view');
  }
  onViewerClick(event: MouseEvent): void {
    // Angular cancels the link default action when a listener returns false.
    if (event.target !== this.viewer.nativeElement) return;
    const rect = this.viewer.nativeElement.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) this.dismissPreview();
  }
  onViewerCancel(event: Event): void { event.preventDefault(); this.dismissPreview(); }
  dismissPreview(): void {
    if (this.originalPreview()) this.resetOriginal();
    else this.closePreview();
  }
  closePreview(): void { this.resetOriginal(); this.selected.set(null); this.viewer.nativeElement.close(); }
  onPreviewClosed(): void {
    // A queued close event from an earlier opening must not close a new preview.
    if (this.viewer.nativeElement.open) return;
    this.resetOriginal(); this.selected.set(null);
  }
  resetOriginal(): void {
    this.reuseAbort?.abort(); this.reuseAbort = undefined;
    ++this.originalSequence;
    const original = this.originalPreview();
    if (original) URL.revokeObjectURL(original.url);
    this.originalPreview.set(null); this.originalLinks.set([]); this.originalBusy.set(false); this.originalMessage.set('');
  }
  originalImageFailed(): void {
    this.resetOriginal(); this.originalMessage.set('Оригиналната снимка не може да бъде прочетена.');
  }
  async viewOriginal(): Promise<void> {
    if (this.busy()) return;
    this.resetOriginal();
    const item = this.selected(), sequence = this.originalSequence;
    if (!item) return;
    if (!item.originalId) { this.originalMessage.set('Този запис няма запазен оригинал.'); return; }
    this.originalBusy.set(true);
    try {
      const [original, links] = await Promise.all([
        this.album.getOriginal(item.originalId), this.album.getOriginalLinks(item.originalId)
      ]);
      if (sequence !== this.originalSequence || this.selected()?.id !== item.id || this.selected()?.originalId !== item.originalId) return;
      if (!links.some(link => link.id === item.id)) {
        this.originalMessage.set('Връзката към оригинала е променена. Обновете албума и опитайте отново.'); return;
      }
      if (!original || !(original.image instanceof Blob) || !original.image.size || !original.mimeType.startsWith('image/')) {
        this.originalMessage.set('Оригиналната снимка липсва или не може да бъде прочетена.'); return;
      }
      this.originalPreview.set({ ...original, url: URL.createObjectURL(original.image) });
      this.originalLinks.set(links);
    } catch {
      if (sequence === this.originalSequence) this.originalMessage.set('Оригиналът не може да бъде зареден от локалния албум. Опитайте отново.');
    } finally { if (sequence === this.originalSequence) this.originalBusy.set(false); }
  }
  reuseOriginal(): void {
    const original = this.originalPreview(), sequence = this.originalSequence;
    if (!original || this.generating() || this.originalBusy() || this.busy()) return;
    this.originalBusy.set(true); this.originalMessage.set('');
    this.reuseAbort = new AbortController();
    const isCurrent = () => sequence === this.originalSequence && this.originalPreview() === original;
    this.useOriginal.emit({ original, signal: this.reuseAbort.signal, isCurrent, done: message => {
      if (isCurrent()) { this.originalBusy.set(false); this.originalMessage.set(message); }
    } });
  }
  async removeOriginal(everywhere: boolean): Promise<void> {
    const original = this.originalPreview(), item = this.selected(), sequence = this.originalSequence;
    if (!original || !item || this.busy() || this.originalBusy()) return;
    this.busy.set(true);
    this.originalMessage.set('');
    const isCurrent = () => sequence === this.originalSequence && this.selected()?.id === item.id;
    try {
      const links = await this.album.getOriginalLinks(original.id);
      if (!isCurrent()) return;
      this.originalLinks.set(links);
      if (!links.some(link => link.id === item.id)) {
        this.resetOriginal();
        this.originalMessage.set('Връзките са променени. Проверете актуалните данни и потвърдете отново.');
        await this.refresh();
        return;
      }
      const question = everywhere
        ? 'Да изтрия ли оригинала навсякъде? Засегнати записи: ' + links.length + '. Генерираните изображения и настройките им ще се запазят.'
        : 'Да премахна ли връзката с текущото изображение?' + (links.length === 1
          ? ' Това е последната връзка. Оригиналната снимка също ще бъде изтрита.' : ' Оригиналната снимка ще остане за другите свързани записи.');
      if (!confirm(question)) return;
      await this.album.removeOriginal(original.id, item.id, links.map(link => link.id), everywhere);
      if (isCurrent()) this.resetOriginal();
      await this.refresh();
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof Error && error.message === 'ALBUM_ORIGINAL_SCOPE_CHANGED') {
        try {
          const links = await this.album.getOriginalLinks(original.id);
          if (!isCurrent()) return;
          if (!links.some(link => link.id === item.id)) this.resetOriginal();
          else this.originalLinks.set(links);
        } catch { if (!isCurrent()) return; }
        this.originalMessage.set('Връзките са променени. Операцията е прекратена. Проверете актуалните данни и потвърдете отново.');
      } else this.originalMessage.set('Промяната не беше записана. Оригиналът и връзките са запазени. Опитайте отново.');
    } finally { this.busy.set(false); }
  }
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
    this.resetOriginal();
    ++this.loadSequence;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
