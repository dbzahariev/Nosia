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
  template:`<section class="border border-green-700 rounded p-3 mt-4" data-testid="local-editor">
    <h3 class="font-bold">{{t().title}}</h3>
    <label class="block mt-2">{{t().uiLanguage}} <select data-testid="editor-ui-language" [value]="uiLanguage()" (change)="uiLanguage.set($any($event.target).value)" class="bg-green-950 border rounded"><option value="bg">Български</option><option value="en">English</option></select></label>
    <label class="block mt-2">{{t().contentLanguage}} <select data-testid="editor-prompt-language" [value]="promptLanguage()" (change)="languageChange.emit($any($event.target).value)" class="bg-green-950 border rounded"><option value="bg">БГ</option><option value="en">EN</option></select></label>
    <p class="text-xs mt-2">{{t().hint}}</p>
    <label class="block mt-3" for="local-command-input">{{t().instructions}}</label>
    <p id="command-analysis-help" class="text-xs mt-2">{{t().analysisHelp}}</p>
    <div class="command-field">
      <div aria-hidden="true" class="command-highlights"><div [style.transform]="scrollTransform()">@for(span of highlightSpans();track $index){<span [attr.data-highlight-status]="span.status" [class]="span.status?'highlight-'+span.status:''">{{span.text}}</span>}<span>{{'\n'}}</span></div></div>
      <textarea #commandInput id="local-command-input" rows="3" maxlength="20000" aria-describedby="command-analysis-help command-legend" [disabled]="busy()" [value]="source()" (input)="edit(commandInput.value)" (scroll)="syncScroll(commandInput)" (click)="selectAt(commandInput.selectionStart)" (keyup)="selectAt(commandInput.selectionStart)"></textarea>
    </div>
    <p id="command-legend" class="command-legend"><span class="highlight-recognized">{{t().recognized}}</span><span class="highlight-unsupported">{{t().unsupported}}</span><span class="highlight-ambiguous">{{t().ambiguous}}</span></p>
    @if(waiting()){<p role="status" data-testid="analysis-waiting">{{t().waiting}}</p>}
    @if(proposal();as p){
      <p role="status" aria-live="polite" data-testid="analysis-summary" [attr.data-analysis-source]="p.source">{{t().analysisReady}} {{p.analysis.commands.length}}</p>
      @if(!p.analysis.commands.length&&source().trim()){<p role="alert">{{t().unsupported}}. {{t().noCorrection}}</p>}
      <ul class="command-fragments">@for(command of p.analysis.commands;track $index){<li><button type="button" [attr.data-fragment-index]="$index" [attr.aria-expanded]="selectedIndex()===$index" [attr.aria-controls]="selectedIndex()===$index?'command-clarification':null" [disabled]="busy()" (click)="selectFragment($index)">{{statusLabel(command.status)}}: {{command.originalText}}</button></li>}</ul>
      @if(selectedFragment();as fragment){<section id="command-clarification" role="region" [attr.aria-label]="t().clarification">
        <h4>{{t().clarification}}: {{fragment.originalText}}</h4><p>{{statusLabel(fragment.status)}}</p>
        <ul>@for(reason of reasons();track $index){<li>{{reason}}</li>}</ul>
        @for(choice of correctionChoices();track $index){<button type="button" data-testid="fragment-correction" class="border rounded p-2 mr-2" [disabled]="busy()" (click)="correctFragment(choice,commandInput)">{{t().replace}} «{{choice.original}}» → «{{choice.text}}»</button>}
        @if(fragment.status!=='recognized'&&!correctionChoices().length){<p data-testid="no-reliable-correction">{{t().noCorrection}}</p>}
      </section>}
      @for(issue of p.issues;track $index){<p role="alert">{{issueLabel(issue.code)}} {{issue.target?targetLabel(issue.target):''}}</p>}
      @if(p.analysis.requiresConfirmation&&!p.analysis.conflicts.length){<label class="block mt-2"><input data-testid="partial-confirm" type="checkbox" [checked]="options().confirmPartial" [disabled]="busy()" (change)="confirm($any($event.target).checked)"> {{t().partial}}</label>}
      @for(target of missingTargets();track target){<label class="block">{{targetLabel(target)}} <select [attr.data-missing-target]="target" [disabled]="busy()" [value]="options().missing[target]||''" (change)="chooseMissing(target,$any($event.target).value)" class="bg-green-950 border rounded"><option value="">{{t().choose}}</option><option value="add">{{t().add}}</option><option value="skip">{{t().skip}}</option></select></label>}
      <div class="grid md:grid-cols-2 gap-2 mt-3"><label>BG<textarea data-testid="proposal-bg" rows="5" readonly [value]="preview('bg')" class="w-full bg-green-950 border rounded p-2"></textarea></label><label>EN<textarea data-testid="proposal-en" rows="5" readonly [value]="preview('en')" class="w-full bg-green-950 border rounded p-2"></textarea></label></div>
    }
    <fieldset class="mt-3"><legend>{{t().colors}}</legend><p id="color-proposal-help" class="text-xs">{{t().staged}}</p>@for(target of colorTargets();track target){<label class="inline-flex flex-wrap gap-2 mr-4">{{targetLabel(target)}}<input type="color" [attr.data-color-target]="target" [attr.aria-label]="targetLabel(target)" aria-describedby="color-proposal-help" [value]="colorValue(target)" [disabled]="busy()" (input)="colorInput(target,$any($event.target))"><span [attr.data-color-hex]="target">{{colorValue(target)}}</span>@if(colorValue(target)!==document().controls.colors[target]){<small [attr.data-current-color]="target">{{t().current}}: {{document().controls.colors[target]}}</small>}</label>}</fieldset>
    <div class="flex flex-wrap gap-3 mt-3"><button data-testid="apply-local-edit" type="button" class="border rounded p-2 disabled:opacity-40" [disabled]="busy()||waiting()||!proposal()?.next" (click)="apply()">{{t().apply}}</button><button data-testid="undo-local-edit" type="button" class="border rounded p-2 disabled:opacity-40" [disabled]="busy()||!canUndo()" (click)="undo()">{{t().undo}}</button></div>
    @if(message()){<p role="status">{{issueLabel(message())}}</p>}
  </section>`,
  styles:[`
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
  readonly languageChange=output<Language>();
  readonly change=output<EditorTransaction>();
  readonly uiLanguage=signal<Language>('bg');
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
  t(){return editorLabels[this.uiLanguage()];}
  issueLabel(key:string):string{return (this.t() as Record<string,string>)[key]??this.t().ambiguous;}
  statusLabel(key:string){return this.issueLabel(key);}
  targetLabel(id:string){return this.dictionary().entries.find(entry=>entry.id===id)?.[this.uiLanguage()]??id;}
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
  reasons(){const fragment=this.selectedFragment();return fragment?problemReasons(fragment,this.uiLanguage()):[];}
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
      if(!accepted)this.message.set('stale');
    }catch(error){this.message.set((error as Error).message);}
  }
  undo(){
    if(!this.previous||this.busy())return;
    const next=this.previous;let accepted=false;
    this.change.emit({kind:'undo',base:documentKey(this.document()),next,accept:()=>{
      accepted=true;this.previous=null;this.canUndo.set(false);this.knownKey=documentKey(next);this.invalidate();this.message.set('undone');
    }});
    if(!accepted)this.message.set('stale');
  }
  ngOnDestroy(){this.analyzer.dispose();}
}
