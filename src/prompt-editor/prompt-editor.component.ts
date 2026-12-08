import { Component, OnDestroy, effect, input, output, signal } from '@angular/core';
import { CommandAnalysisService } from '../command-analysis/command-analysis.service';
import type { CommandDictionary } from '../command-analysis/models';
import { DictionaryIndex, fallbackDictionary } from '../command-analysis/dictionary';
import { applyEdit, documentKey, proposeEdit } from './editor';
import { editorLabels } from './labels';
import { corrections, highlights, problemReasons, replaceCorrection, type Correction } from './analysis-view';
import type { EditOptions, EditorTransaction, Language, PromptDocument, PromptProposal } from './models';

@Component({
  selector:'nosia-prompt-editor',
  template:`<section class="prompt-edit-content" data-testid="local-editor">
    <header class="editor-heading"><h2 id="local-editor-title">{{t().title}}</h2><button type="button" data-testid="close-prompt-editor" aria-label="Затвори редактора без прилагане" (click)="dismiss.emit()">×</button></header>
    <label class="block mt-3" for="local-command-input">{{t().instructions}}</label>
    <p id="command-analysis-help" class="text-xs mt-2">{{t().analysisHelp}}</p>
    <div class="command-field">
      <div aria-hidden="true" class="command-highlights"><div [style.transform]="scrollTransform()">@for(span of highlightSpans();track $index){<span [attr.data-highlight-status]="span.status" [class]="span.status?'highlight-'+span.status:''">{{span.text}}</span>}<span>{{'\n'}}</span></div></div>
      <textarea #commandInput id="local-command-input" autofocus rows="3" maxlength="20000" aria-describedby="command-analysis-help command-legend" [disabled]="busy()" [value]="source()" (input)="edit(commandInput.value)" (scroll)="syncScroll(commandInput)" (click)="selectAt(commandInput.selectionStart)" (keyup)="selectAt(commandInput.selectionStart)"></textarea>
    </div>
    <p id="command-legend" class="command-legend"><span class="highlight-recognized">{{t().recognized}}</span><span class="highlight-unsupported">{{t().unsupported}}</span><span class="highlight-ambiguous">{{t().ambiguous}}</span></p>
    @if(waiting()){<p role="status" data-testid="analysis-waiting">{{t().waiting}}</p>}
    @if(proposal();as p){
      <p role="status" aria-live="polite" data-testid="analysis-summary" [attr.data-analysis-source]="p.source">{{t().analysisReady}} {{p.analysis.commands.length}}</p>
      @if(!p.analysis.commands.length&&source().trim()){<p role="alert">{{t().unsupported}}. {{t().noCorrection}}</p>}
      <ul class="command-fragments">@for(command of p.analysis.commands;track $index){<li><button type="button" [attr.data-fragment-index]="$index" [attr.data-command-status]="command.status" [attr.aria-expanded]="selectedIndex()===$index" [attr.aria-controls]="selectedIndex()===$index?'command-clarification':null" [disabled]="busy()" (click)="selectFragment($index)"><span aria-hidden="true" class="status-icon" [class]="'status-icon status-'+command.status">{{command.status==='recognized'?'✓':command.status==='unsupported'?'×':'!'}}</span><span class="status-label">{{statusLabel(command.status)}}:</span> {{command.originalText}}</button></li>}</ul>
      @if(selectedFragment();as fragment){<section id="command-clarification" role="region" [attr.aria-label]="t().clarification">
        <h4>{{t().clarification}}: {{fragment.originalText}}</h4><p>{{statusLabel(fragment.status)}}</p>
        <ul>@for(reason of reasons();track $index){<li>{{reason}}</li>}</ul>
        @for(choice of correctionChoices();track $index){<button type="button" data-testid="fragment-correction" class="border rounded p-2 mr-2" [disabled]="busy()" (click)="correctFragment(choice,commandInput)">{{t().replace}} «{{choice.original}}» → «{{choice.text}}»</button>}
        @if(fragment.status!=='recognized'&&!correctionChoices().length){<p data-testid="no-reliable-correction">{{t().noCorrection}}</p>}
      </section>}
      @for(issue of p.issues;track $index){<p role="alert">{{issueLabel(issue.code)}} {{issue.target?targetLabel(issue.target):''}}</p>}
      @if(p.analysis.requiresConfirmation&&!p.analysis.conflicts.length){<label class="block mt-2"><input data-testid="partial-confirm" type="checkbox" [checked]="options().confirmPartial" [disabled]="busy()" (change)="confirm($any($event.target).checked)"> {{t().partial}}</label>}
      @for(target of missingTargets();track target){<label class="block">{{targetLabel(target)}} <select [attr.data-missing-target]="target" [disabled]="busy()" [value]="options().missing[target]||''" (change)="chooseMissing(target,$any($event.target).value)" class="bg-green-950 border rounded"><option value="">{{t().choose}}</option><option value="add">{{t().add}}</option><option value="skip">{{t().skip}}</option></select></label>}
    }
    <section class="proposal-section" aria-labelledby="proposal-heading"><div class="proposal-heading"><h3 id="proposal-heading">Предложен промпт</h3><div role="group" aria-label="Език на предложения промпт">@for(lang of languages;track lang){<button type="button" [attr.data-preview-language]="lang" [attr.aria-pressed]="previewLanguage()===lang" (click)="previewLanguage.set(lang)">{{lang==='bg'?'БГ':'EN'}}</button>}</div></div><textarea data-testid="proposal-preview" rows="6" readonly aria-label="Предложен промпт" [attr.lang]="previewLanguage()" [value]="proposal()?preview(previewLanguage()):document().texts[previewLanguage()]"></textarea></section>
    <fieldset class="color-proposals"><legend>Цветове</legend><p id="color-proposal-help" class="text-xs">{{t().staged}}</p><div class="color-grid">@for(target of colorTargets();track target){<label class="color-card"><strong>{{targetLabel(target)}}</strong><span class="color-values">@if(colorValue(target)!==document().controls.colors[target]){<span class="color-swatch" [style.background-color]="document().controls.colors[target]" aria-hidden="true"></span><span [attr.data-current-color]="target">{{document().controls.colors[target]}}</span><span aria-label="към">→</span>}<input type="color" [attr.data-color-target]="target" [attr.aria-label]="targetLabel(target)" aria-describedby="color-proposal-help" [value]="colorValue(target)" [disabled]="busy()" (input)="colorInput(target,$any($event.target))"><span [attr.data-color-hex]="target">{{colorValue(target)}}</span></span></label>}</div></fieldset>
    <div class="editor-actions"><button data-testid="apply-local-edit" type="button" class="apply-button" [disabled]="busy()||waiting()||!proposal()?.next" (click)="apply()"><span aria-hidden="true">✓ </span>{{t().apply}}</button><button data-testid="undo-local-edit" type="button" [disabled]="busy()||!canUndo()" (click)="undo()">{{t().undo}}</button><button data-testid="cancel-prompt-editor" type="button" (click)="dismiss.emit()">Отказ</button></div>
    @if(message()){<p role="status">{{issueLabel(message())}}</p>}
  </section>`,
  styles:[`
    :host{display:block;color:#f0fdf4}.prompt-edit-content{padding:clamp(1rem,3vw,1.8rem)}h2{font-size:clamp(1.25rem,3vw,1.65rem);font-weight:750}h3,legend{font-size:1.05rem;font-weight:700}.editor-heading,.proposal-heading{display:flex;align-items:center;justify-content:space-between;gap:.75rem}.editor-heading>button{font-size:1.5rem;line-height:1}.proposal-section{border-top:1px solid #47944e;margin-top:1rem;padding-top:1rem}.proposal-heading{margin-bottom:.5rem}.proposal-heading [aria-pressed=true]{background:#15803d;border-color:#86efac}.proposal-section textarea{width:100%;background:#000a03;border:1px solid #6b8c76;border-radius:.5rem;padding:.75rem;resize:vertical;min-height:8rem}.color-proposals{margin-top:1rem}.color-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:.6rem;margin-top:.5rem}.color-card{border:1px solid #47944e;border-radius:.5rem;padding:.7rem;min-width:0}.color-values{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;margin-top:.4rem;font-family:monospace}.color-swatch,input[type=color]{width:2rem;height:1.7rem;border:1px solid #6b8c76;border-radius:.3rem;flex-shrink:0}input[type=color]{padding:0;background:transparent}.editor-actions{display:flex;flex-wrap:wrap;gap:.6rem;margin-top:1.2rem}button{border:1px solid #6b8c76;border-radius:.4rem;padding:.4rem .7rem}button:disabled{opacity:.45;cursor:not-allowed}.apply-button{background:#15803d;border-color:#86efac;font-weight:750;padding:.65rem 1rem}.status-icon{display:inline-grid;place-items:center;width:1.3rem;height:1.3rem;border-radius:50%;font-weight:800;flex-shrink:0}.status-recognized{background:#16a34a;color:white}.status-unsupported{background:#dc2626;color:white}.status-ambiguous{background:#eab308;color:#052e16}.status-label{font-size:.8rem}button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #bbf7d0;outline-offset:2px}
    .command-field{position:relative;margin-top:.25rem;background:#052e16;border:1px solid #6b8c76;border-radius:.25rem;overflow:hidden}
    .command-field textarea,.command-highlights{font:inherit;line-height:1.6;letter-spacing:normal;tab-size:8;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;padding:.5rem;box-sizing:border-box}
    .command-field textarea{position:relative;display:block;width:100%;margin:0;border:0;border-radius:0;background:transparent;color:inherit;caret-color:white;resize:vertical;min-height:6rem;overflow-x:hidden;overflow-y:scroll}
    .command-field textarea:focus-visible{outline:2px solid #bbf7d0;outline-offset:-2px}
    .command-highlights{position:absolute;inset:0;pointer-events:none;color:transparent;overflow-x:hidden;overflow-y:scroll;scrollbar-color:transparent transparent}
    .command-highlights>div{will-change:transform}
    .highlight-recognized{background:#166534}.highlight-unsupported{background:#991b1b}.highlight-ambiguous{background:#854d0e}
    .command-legend{display:flex;flex-wrap:wrap;gap:.5rem;font-size:.875rem;margin:.5rem 0}.command-legend span{padding:0 .25rem;border-radius:.2rem;color:#fff}
    .command-fragments button{text-align:start;overflow-wrap:anywhere;max-width:100%;border:1px solid transparent;padding:.25rem}
    .command-fragments button:focus-visible,[data-testid="fragment-correction"]:focus-visible{outline:2px solid #bbf7d0}
    #command-clarification{overflow-wrap:anywhere;border-inline-start:3px solid #eab308;padding:.5rem;margin:.5rem 0}
  `],
})
export class PromptEditorComponent implements OnDestroy {
  readonly document=input.required<PromptDocument>();
  readonly busy=input(false);
  readonly promptLanguage=input<Language>('bg');
  readonly dismiss=output<void>();
  readonly applied=output<void>();
  readonly undone=output<void>();
  readonly change=output<EditorTransaction>();
  readonly previewLanguage=signal<Language>('bg');
  readonly languages:Language[]=['bg','en'];
  readonly source=signal('');
  readonly waiting=signal(false);
  readonly proposal=signal<PromptProposal|null>(null);
  readonly options=signal<EditOptions>({confirmPartial:false,missing:{}});
  readonly missingTargets=signal<string[]>([]);
  readonly message=signal('');
  readonly canUndo=signal(false);
  readonly selectedIndex=signal<number|null>(null);
  readonly correctionChoices=signal<Correction[]>([]);
  readonly scrollTransform=signal('translate(0px,0px)');
  private readonly pendingColors=signal<Record<string,string>>({});
  readonly dictionary=input<CommandDictionary>(fallbackDictionary);
  private dictionaryIndex=new DictionaryIndex(fallbackDictionary);
  private knownDictionary=fallbackDictionary;
  private readonly analyzer=new CommandAnalysisService();
  private knownKey='';
  private previous:PromptDocument|null=null;
  constructor(){effect(()=>{
    const dictionary=this.dictionary();if(dictionary===this.knownDictionary)return;
    this.knownDictionary=dictionary;this.dictionaryIndex=new DictionaryIndex(dictionary);this.analyzer.setDictionary(dictionary);this.invalidate();
  });effect(()=>{
    const key=documentKey(this.document());
    if(key!==this.knownKey){this.knownKey=key;this.previous=null;this.canUndo.set(false);this.invalidate();}
  });}
  t(){return editorLabels.bg;}
  issueLabel(key:string):string{return (this.t() as Record<string,string>)[key]??this.t().ambiguous;}
  statusLabel(key:string){return this.issueLabel(key);}
  targetLabel(id:string){return this.dictionary().entries.find(entry=>entry.id===id)?.bg??id;}
  beginPreview(){this.discard();this.previewLanguage.set(this.promptLanguage());}
  discard(){this.invalidate();this.source.set('');}
  colorTargets(){return Object.keys(this.document().controls.colors);}
  private invalidate(){this.analyzer.cancel();this.proposal.set(null);this.selectedIndex.set(null);this.correctionChoices.set([]);this.waiting.set(false);this.pendingColors.set({});this.missingTargets.set([]);this.options.set({confirmPartial:false,missing:{}});this.message.set('');}
  edit(text:string){
    this.invalidate();this.source.set(text);if(!text.trim()||this.busy())return;
    if(text.length>20000){this.message.set('unsupported');return;}
    this.waiting.set(true);const key=documentKey(this.document());
    this.analyzer.edit(text,()=>{if(key!==documentKey(this.document()))return;this.waiting.set(false);this.recompute();});
  }
  private recompute(){
    const proposal=proposeEdit(this.document(),this.source(),this.options(),this.dictionaryIndex);
    this.proposal.set(proposal);
    this.missingTargets.set([...new Set([...this.missingTargets(),...proposal.issues.filter(issue=>issue.code==='missing').map(issue=>issue.target!)])]);
  }
  confirm(value:boolean){this.options.update(options=>({...options,confirmPartial:value}));this.recompute();}
  chooseMissing(target:string,value:'add'|'skip'|''){this.options.update(options=>({...options,missing:{...options.missing,[target]:value}} as EditOptions));this.recompute();}
  highlightSpans(){return highlights(this.source(),this.proposal()?.analysis??null);}
  selectedFragment(){const index=this.selectedIndex();return index===null?undefined:this.proposal()?.analysis.commands[index];}
  reasons(){const fragment=this.selectedFragment();return fragment?problemReasons(fragment,'bg'):[];}
  selectFragment(index:number){const p=this.proposal(),fragment=p?.analysis.commands[index];if(!p||!fragment||p.source!==this.source())return;this.selectedIndex.set(index);this.correctionChoices.set(corrections(p.analysis,fragment));}
  selectAt(position:number){const index=this.proposal()?.analysis.commands.findIndex(c=>position>=c.startIndex&&position<c.endIndex)??-1;if(index>=0&&index!==this.selectedIndex())this.selectFragment(index);}
  syncScroll(input:HTMLTextAreaElement){this.scrollTransform.set(`translate(${-input.scrollLeft}px,${-input.scrollTop}px)`);}
  correctFragment(choice:Correction,input:HTMLTextAreaElement){
    const p=this.proposal();if(!p||this.busy())return;
    try{
      if(p.base!==documentKey(this.document()))throw Error('stale');
      const next=replaceCorrection(this.source(),p.analysis,choice),top=input.scrollTop,left=input.scrollLeft;
      this.edit(next);input.value=next;input.focus({preventScroll:true});input.setSelectionRange(choice.startIndex+choice.text.length,choice.startIndex+choice.text.length);
      input.scrollTop=top;input.scrollLeft=left;this.syncScroll(input);
    }catch{this.message.set('stale');}
  }
  preview(language:Language){const p=this.proposal();return p?.next?.texts[language]??p?.analysis.commands.filter(command=>command.status==='recognized').map(command=>language==='bg'?command.textBg:command.textEn).join(' ')??'';}
  colorValue(target:string){return this.proposal()?.next?.controls.colors[target]??(this.waiting()?this.pendingColors()[target]:undefined)??this.document().controls.colors[target];}
  stageColor(target:string,hex:string){
    const colors={...this.pendingColors(),[target]:hex.toUpperCase()};
    this.edit(Object.entries(colors).map(([id,value])=>`Make ${id} ${value}`).join('. '));this.pendingColors.set(colors);
  }
  colorInput(target:string,input:HTMLInputElement){this.stageColor(target,input.value);}
  apply(){
    const p=this.proposal();if(!p||this.busy())return;
    try {
      const before=this.document(),next=applyEdit(before,p,this.source(),this.dictionaryIndex);
      if(documentKey(next)===documentKey(before)){this.message.set('unchanged');return;}
      let accepted=false;
      this.change.emit({kind:'apply',base:documentKey(before),next,accept:()=>{
        accepted=true;this.previous=before;this.canUndo.set(true);this.knownKey=documentKey(next);this.invalidate();this.message.set('applied');
      }});
      if(!accepted)this.message.set('stale');else this.applied.emit();
    }catch(error){this.message.set((error as Error).message);}
  }
  undo(){
    if(!this.previous||this.busy())return;
    const next=this.previous;let accepted=false;
    this.change.emit({kind:'undo',base:documentKey(this.document()),next,accept:()=>{
      accepted=true;this.previous=null;this.canUndo.set(false);this.knownKey=documentKey(next);this.invalidate();this.message.set('undone');
    }});
    if(!accepted)this.message.set('stale');else this.undone.emit();
  }
  ngOnDestroy(){this.analyzer.dispose();}
}
