import { Component, OnDestroy, effect, input, output, signal } from '@angular/core';
import { CommandAnalysisService } from '../command-analysis/command-analysis.service';
import type { CommandDictionary, StructuredCommand } from '../command-analysis/models';
import { DictionaryIndex, fallbackDictionary } from '../command-analysis/dictionary';
import { applyEdit, documentKey, proposeEdit } from './editor';
import { editorLabels } from './labels';
import { corrections, highlights, problemReasons, replaceCorrection, type Correction } from './analysis-view';
import type { EditOptions, EditorTransaction, Language, PromptDocument, PromptProposal } from './models';
import { DictionarySuggestions } from './dictionary-suggestions';

@Component({
  selector:'nosia-prompt-editor',
  template:`<section class="prompt-edit-content" data-testid="local-editor">
    <svg class="status-symbols" aria-hidden="true" focusable="false"><defs>
      <symbol id="editor-status-recognized" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/></symbol>
      <symbol id="editor-status-unsupported" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></symbol>
      <symbol id="editor-status-ambiguous" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.01"/></symbol>
    </defs></svg>
    <header class="editor-heading"><h2 id="local-editor-title">{{t().title}}</h2><button type="button" data-testid="close-prompt-editor" aria-label="Затвори редактора без прилагане" (click)="close()">×</button></header>
    <label class="command-label" for="local-command-input">{{t().instructions}}</label>
    <p id="command-analysis-help" class="editor-sr-only">{{t().analysisHelp}}</p>
    <div class="command-field">
      <div aria-hidden="true" class="command-highlights"><div [style.transform]="scrollTransform()">@for(span of highlightSpans();track $index){<span [attr.data-highlight-status]="span.status" [class]="span.status?'highlight-'+span.status:''">{{span.text}}</span>}<span>{{'\n'}}</span></div></div>
      <textarea #commandInput id="local-command-input" autofocus rows="3" maxlength="20000" aria-describedby="command-analysis-help command-legend" [disabled]="busy()" [value]="source()" (input)="edit(commandInput.value)" (scroll)="syncScroll(commandInput)" (click)="selectAt(commandInput.selectionStart)" (keyup)="selectAt(commandInput.selectionStart)"></textarea>
    </div>
    <p id="command-legend" class="command-legend"><span class="highlight-recognized">{{t().recognized}}</span><span class="highlight-unsupported">{{t().unsupported}}</span><span class="highlight-ambiguous">{{t().ambiguous}}</span></p>
    <div class="dictionary-suggestions"><p>{{t().suggestionsNotice}}</p><label><input type="checkbox" data-testid="dictionary-suggestions-enabled" [checked]="suggestionsEnabled()" (change)="setSuggestionsEnabled($any($event.target).checked)"> {{t().suggestionsEnabled}}</label></div>
    @if(waiting()){<p role="status" data-testid="analysis-waiting">{{t().waiting}}</p>}
    @if(proposal();as p){
      <p role="status" aria-live="polite" class="editor-sr-only" data-testid="analysis-summary" [attr.data-analysis-source]="p.source">{{t().analysisReady}} {{p.analysis.commands.length}}</p>
      @if(!p.analysis.commands.length&&source().trim()){<p role="alert">{{t().unsupported}}. {{t().noCorrection}}</p>}
      <ul class="command-fragments">@for(command of p.analysis.commands;track $index){<li><button type="button" [attr.data-fragment-index]="$index" [attr.data-command-status]="command.status" [attr.aria-expanded]="requiresClarification(command)?selectedIndex()===$index:null" [attr.aria-controls]="selectedIndex()===$index?'command-clarification':null" [disabled]="busy()" (click)="selectFragment($index)"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" [class]="'status-icon status-'+command.status"><use [attr.href]="'#editor-status-'+command.status"/></svg><span class="status-label">{{statusLabel(command.status)}}:</span> {{command.originalText}}</button></li>}</ul>
      @if(selectedFragment();as fragment){<section id="command-clarification" role="region" [attr.aria-label]="t().clarification">
        <h4>{{t().clarification}}: {{fragment.originalText}}</h4><p>{{statusLabel(fragment.status)}}</p>
        <ul>@for(reason of reasons();track $index){<li>{{reason}}</li>}</ul>
        @for(choice of correctionChoices();track $index){<button type="button" data-testid="fragment-correction" class="border rounded p-2 mr-2" [disabled]="busy()" (click)="correctFragment(choice,commandInput)">{{t().replace}} «{{choice.original}}» → «{{choice.text}}»</button>}
        @if(fragment.status!=='recognized'&&!correctionChoices().length){<p data-testid="no-reliable-correction">{{t().noCorrection}}</p>}
      </section>}
      @for(issue of p.issues;track $index){@if(issue.code!=='partial'){<p role="alert">{{issueLabel(issue.code)}} {{issue.target?targetLabel(issue.target):''}}</p>}}
      @if(canConfirmPartial()){<label class="block mt-2"><input data-testid="partial-confirm" type="checkbox" [checked]="options().confirmPartial" [disabled]="busy()" (change)="confirm($any($event.target).checked)"> {{t().partial}}</label>}
      @for(target of missingTargets();track target){<label class="block">{{targetLabel(target)}} <select [attr.data-missing-target]="target" [disabled]="busy()" [value]="options().missing[target]||''" (change)="chooseMissing(target,$any($event.target).value)" class="bg-green-950 border rounded"><option value="">{{t().choose}}</option><option value="add">{{t().add}}</option><option value="skip">{{t().skip}}</option></select></label>}
    }
    <fieldset class="color-proposals"><legend>Цветове</legend><p id="color-proposal-help" class="editor-sr-only">{{t().staged}}</p><div class="color-grid">@for(target of colorTargets();track target){<label class="color-card"><strong>{{targetLabel(target)}}</strong><span class="color-values">@if(colorValue(target)!==document().controls.colors[target]){<span class="color-swatch" [style.background-color]="document().controls.colors[target]" aria-hidden="true"></span><span [attr.data-current-color]="target">{{document().controls.colors[target]}}</span><span aria-label="към">→</span>}<input type="color" [attr.data-color-target]="target" [attr.aria-label]="targetLabel(target)" aria-describedby="color-proposal-help" [value]="colorValue(target)" [disabled]="busy()" (input)="colorInput(target,$any($event.target))"><span [attr.data-color-hex]="target">{{colorValue(target)}}</span></span></label>}</div></fieldset>
    <div class="editor-actions"><button data-testid="apply-local-edit" type="button" class="apply-button" [disabled]="busy()||waiting()||!proposal()?.next" (click)="apply()"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>{{t().apply}}</button><button data-testid="cancel-prompt-editor" type="button" (click)="close()">Отказ</button></div>
    @if(message()){<p role="status">{{issueLabel(message())}}</p>}
  </section>`,
  styles:[`
    .dictionary-suggestions{font-size:.8rem;color:#c3d6c9;margin:.5rem 0}.dictionary-suggestions label{display:flex;align-items:center;gap:.4rem}
    .apply-button{display:inline-flex;align-items:center;justify-content:center;gap:.45rem}.apply-button>svg{width:1.25rem;height:1.25rem;flex-shrink:0;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
    :host{display:block;color:#dceddf}.prompt-edit-content{padding:1.5rem}h2{font-size:1.65rem;font-weight:750;line-height:1.25}legend{font-size:1.25rem;font-weight:700}.editor-heading{display:flex;align-items:center;justify-content:space-between;gap:.75rem}.editor-heading>button{font-size:1.5rem;line-height:1;border:0;padding:.1rem .25rem}.command-label{display:block;margin:1rem 0 .5rem}.color-proposals{margin-top:1rem;padding-top:1rem;border-top:1px solid #356e49;display:flow-root}.color-proposals legend{float:left;width:100%;margin-bottom:.6rem}.color-grid{clear:both;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.color-card{border:1px solid #356e49;border-radius:.45rem;padding:.5rem .7rem;min-width:0}.color-values{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;margin-top:.4rem;font-size:.875rem}.color-swatch,input[type=color]{width:1.3rem;height:1.3rem;border:0;border-radius:50%;flex-shrink:0}input[type=color]{padding:0;background:transparent}input[type=color]::-webkit-color-swatch-wrapper{padding:0}input[type=color]::-webkit-color-swatch{border:0;border-radius:50%}input[type=color]::-moz-color-swatch{border:0;border-radius:50%}.editor-actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.2rem}button{border:1px solid #548869;border-radius:.5rem;padding:.45rem .7rem}button:disabled{opacity:.45;cursor:not-allowed}.apply-button{background:#198344;border-color:#198344;font-size:1.05rem;font-weight:750}.editor-actions>button:last-child{min-width:6rem;text-align:left}.status-symbols{position:absolute;width:0;height:0;overflow:hidden}.status-icon{display:inline-block;width:1.25rem;height:1.25rem;vertical-align:middle;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;margin-right:.55rem}.status-recognized{color:#62ce83}.status-unsupported{color:#ef6464}.status-ambiguous{color:#e8bd65}.editor-sr-only,.status-label{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}button:focus-visible,textarea:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #bbf7d0;outline-offset:2px}@media(max-width:520px){.prompt-edit-content{padding:1rem}.color-grid{grid-template-columns:1fr;gap:.6rem}h2{font-size:1.3rem}}
    .command-field{position:relative;margin-top:.25rem;background:#082e1c;border:1px solid #548869;border-radius:.4rem;overflow:hidden;color-scheme:dark}
    .command-field textarea,.command-highlights{font:inherit;font-size:1.2rem;line-height:1.6;letter-spacing:normal;tab-size:8;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;padding:.6rem .75rem;box-sizing:border-box}
    .command-field textarea{position:relative;display:block;width:100%;margin:0;border:0;border-radius:0;background:transparent;color:inherit;caret-color:white;resize:vertical;min-height:6.25rem;overflow-x:hidden;overflow-y:scroll;color:#a6e2b9;scrollbar-color:#356e49 #082e1c;scrollbar-width:thin}
    .command-field textarea:focus-visible{outline:2px solid #bbf7d0;outline-offset:-2px}
    .command-highlights{position:absolute;inset:0;pointer-events:none;color:transparent;overflow-x:hidden;overflow-y:scroll;scrollbar-color:transparent transparent}
    .command-highlights>div{will-change:transform}
    .highlight-recognized{background:#166534}.highlight-unsupported{background:#991b1b}.highlight-ambiguous{background:#854d0e}
    .command-legend{display:flex;flex-wrap:wrap;gap:.5rem 2rem;font-size:.875rem;margin:.75rem 0}.command-legend span{background:transparent}.command-legend .highlight-recognized{color:#87d8a6}.command-legend .highlight-unsupported{color:#f48787}.command-legend .highlight-ambiguous{color:#edce60}
    .command-fragments button{text-align:start;overflow-wrap:anywhere;max-width:100%;border:0;padding:.25rem 0}.command-field textarea::-webkit-scrollbar{width:8px}.command-field textarea::-webkit-scrollbar-track{background:#082e1c}.command-field textarea::-webkit-scrollbar-thumb{background:#356e49;border-radius:5px}
    .command-fragments button:focus-visible,[data-testid="fragment-correction"]:focus-visible{outline:2px solid #bbf7d0}
    #command-clarification{overflow-wrap:anywhere;border-inline-start:3px solid #eab308;padding:.5rem;margin:.5rem 0}
  `],
})
export class PromptEditorComponent implements OnDestroy {
  readonly document=input.required<PromptDocument>();
  readonly busy=input(false);
  readonly promptLanguage=input<Language>('bg');
  readonly development=input(false);
  private readonly suggestions=new DictionarySuggestions();
  readonly suggestionsEnabled=signal(this.suggestions.enabled);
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
  beginPreview(){this.discard();this.suggestions.begin();this.previewLanguage.set(this.promptLanguage());}
  close(){this.discard();this.dismiss.emit();}
  setSuggestionsEnabled(value:boolean){this.suggestions.setEnabled(value);this.suggestionsEnabled.set(value);}
  discard(){this.invalidate();this.source.set('');}
  colorTargets(){return Object.keys(this.document().controls.colors);}
  private invalidate(){this.suggestions.cancel();this.analyzer.cancel();this.proposal.set(null);this.selectedIndex.set(null);this.correctionChoices.set([]);this.waiting.set(false);this.pendingColors.set({});this.missingTargets.set([]);this.options.set({confirmPartial:false,missing:{}});this.message.set('');}
  edit(text:string){
    this.invalidate();this.source.set(text);if(!text.trim()||this.busy())return;
    if(text.length>20000){this.message.set('unsupported');return;}
    this.waiting.set(true);const key=documentKey(this.document());
    this.analyzer.edit(text,()=>{if(key!==documentKey(this.document()))return;this.waiting.set(false);this.recompute();});
    const revision=this.dictionary().revision;
    this.suggestions.schedule(text,revision,()=>{
      const proposal=this.proposal();
      return !this.busy()&&key===documentKey(this.document())&&proposal?.source===this.source()?
        {source:proposal.source,revision:this.dictionary().revision,analysis:proposal.analysis}:null;
    },this.development());
  }
  private recompute(){
    const proposal=proposeEdit(this.document(),this.source(),this.options(),this.dictionaryIndex);
    this.proposal.set(proposal);
    this.missingTargets.set([...new Set([...this.missingTargets(),...proposal.issues.filter(issue=>issue.code==='missing').map(issue=>issue.target!)])]);
  }
  confirm(value:boolean){this.options.update(options=>({...options,confirmPartial:value}));this.recompute();}
  canConfirmPartial(){const p=this.proposal();return !!p&&p.analysis.requiresConfirmation&&p.analysis.commands.some(command=>command.status==='recognized')&&!p.analysis.conflicts.length&&p.issues.every(issue=>issue.code==='partial');}
  chooseMissing(target:string,value:'add'|'skip'|''){this.options.update(options=>({...options,missing:{...options.missing,[target]:value}} as EditOptions));this.recompute();}
  highlightSpans(){return highlights(this.source(),this.proposal()?.analysis??null);}
  selectedFragment(){const index=this.selectedIndex();return index===null?undefined:this.proposal()?.analysis.commands[index];}
  requiresClarification(fragment:StructuredCommand){return fragment.status!=='recognized'||fragment.conflicts.length>0||fragment.warnings.length>0;}
  reasons(){const fragment=this.selectedFragment();return fragment?problemReasons(fragment,'bg'):[];}
  selectFragment(index:number){const p=this.proposal(),fragment=p?.analysis.commands[index];if(!p||!fragment||p.source!==this.source())return;if(!this.requiresClarification(fragment)){this.selectedIndex.set(null);this.correctionChoices.set([]);return;}this.selectedIndex.set(index);this.correctionChoices.set(corrections(p.analysis,fragment));}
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
    this.suggestions.cancel();
  }
  colorInput(target:string,input:HTMLInputElement){this.stageColor(target,input.value);}
  apply(){
    this.suggestions.cancel();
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
  ngOnDestroy(){this.suggestions.cancel();this.analyzer.dispose();}
}
