import { Component, OnDestroy, effect, input, output, signal } from '@angular/core';
import { CommandAnalysisService } from '../command-analysis/command-analysis.service';
import { fallbackDictionary } from '../command-analysis/dictionary';
import type { Suggestion } from '../command-analysis/models';
import { applyEdit, documentKey, proposeEdit } from './editor';
import { editorLabels } from './labels';
import type { EditOptions, EditorTransaction, Language, PromptDocument, PromptProposal } from './models';

@Component({
  selector:'nosia-prompt-editor',
  template:`<section class="border border-green-700 rounded p-3 mt-4" data-testid="local-editor">
    <h3 class="font-bold">{{t().title}}</h3>
    <label class="block mt-2">{{t().uiLanguage}} <select data-testid="editor-ui-language" [value]="uiLanguage()" (change)="uiLanguage.set($any($event.target).value)" class="bg-green-950 border rounded"><option value="bg">Български</option><option value="en">English</option></select></label>
    <label class="block mt-2">{{t().contentLanguage}} <select data-testid="editor-prompt-language" [value]="promptLanguage()" (change)="languageChange.emit($any($event.target).value)" class="bg-green-950 border rounded"><option value="bg">БГ</option><option value="en">EN</option></select></label>
    <p class="text-xs mt-2">{{t().hint}}</p>
    <label class="block mt-3" for="local-command-input">{{t().instructions}}</label>
    <textarea id="local-command-input" rows="3" maxlength="20000" [disabled]="busy()" [value]="source()" (input)="edit($any($event.target).value)" class="w-full bg-green-950 border rounded p-2"></textarea>
    @if(waiting()){<p role="status">{{t().waiting}}</p>}
    @if(proposal();as p){
      <ul>@for(command of p.analysis.commands;track $index){<li>{{statusLabel(command.status)}}: {{command.originalText}}
        @for(suggestion of command.suggestions;track suggestion.startIndex){<span>{{t().suggestion}}:</span>@for(candidate of suggestion.candidates;track $index){<button type="button" class="underline mx-2" [disabled]="busy()" (click)="correct(suggestion,$index)">{{candidate.text}}</button>}}
      </li>}</ul>
      @for(issue of p.issues;track $index){<p role="alert">{{issueLabel(issue.code)}} {{issue.target?targetLabel(issue.target):''}}</p>}
      @if(p.analysis.requiresConfirmation&&!p.analysis.conflicts.length){<label class="block mt-2"><input data-testid="partial-confirm" type="checkbox" [checked]="options().confirmPartial" [disabled]="busy()" (change)="confirm($any($event.target).checked)"> {{t().partial}}</label>}
      @for(target of missingTargets();track target){<label class="block">{{targetLabel(target)}} <select [attr.data-missing-target]="target" [disabled]="busy()" [value]="options().missing[target]||''" (change)="chooseMissing(target,$any($event.target).value)" class="bg-green-950 border rounded"><option value="">{{t().choose}}</option><option value="add">{{t().add}}</option><option value="skip">{{t().skip}}</option></select></label>}
      <div class="grid md:grid-cols-2 gap-2 mt-3"><label>BG<textarea data-testid="proposal-bg" rows="5" readonly [value]="preview('bg')" class="w-full bg-green-950 border rounded p-2"></textarea></label><label>EN<textarea data-testid="proposal-en" rows="5" readonly [value]="preview('en')" class="w-full bg-green-950 border rounded p-2"></textarea></label></div>
    }
    <fieldset class="mt-3"><legend>{{t().colors}}</legend><p id="color-proposal-help" class="text-xs">{{t().staged}}</p>@for(target of colorTargets();track target){<label class="inline-flex flex-wrap gap-2 mr-4">{{targetLabel(target)}}<input type="color" [attr.data-color-target]="target" [attr.aria-label]="targetLabel(target)" aria-describedby="color-proposal-help" [value]="colorValue(target)" [disabled]="busy()" (input)="colorInput(target,$any($event.target))"><span [attr.data-color-hex]="target">{{colorValue(target)}}</span>@if(colorValue(target)!==document().controls.colors[target]){<small [attr.data-current-color]="target">{{t().current}}: {{document().controls.colors[target]}}</small>}</label>}</fieldset>
    <div class="flex flex-wrap gap-3 mt-3"><button data-testid="apply-local-edit" type="button" class="border rounded p-2 disabled:opacity-40" [disabled]="busy()||waiting()||!proposal()?.next" (click)="apply()">{{t().apply}}</button><button data-testid="undo-local-edit" type="button" class="border rounded p-2 disabled:opacity-40" [disabled]="busy()||!canUndo()" (click)="undo()">{{t().undo}}</button></div>
    @if(message()){<p role="status">{{issueLabel(message())}}</p>}
  </section>`,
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
  private readonly pendingColors=signal<Record<string,string>>({});
  private readonly analyzer=new CommandAnalysisService();
  private knownKey='';
  private previous:PromptDocument|null=null;
  constructor(){effect(()=>{
    const key=documentKey(this.document());
    if(key!==this.knownKey){this.knownKey=key;this.previous=null;this.canUndo.set(false);this.invalidate();}
  });}
  t(){return editorLabels[this.uiLanguage()];}
  issueLabel(key:string):string{return (this.t() as Record<string,string>)[key]??this.t().ambiguous;}
  statusLabel(key:string){return this.issueLabel(key);}
  targetLabel(id:string){return fallbackDictionary.entries.find(entry=>entry.id===id)?.[this.uiLanguage()]??id;}
  colorTargets(){return Object.keys(this.document().controls.colors);}
  private invalidate(){this.analyzer.cancel();this.proposal.set(null);this.waiting.set(false);this.pendingColors.set({});this.missingTargets.set([]);this.options.set({confirmPartial:false,missing:{}});this.message.set('');}
  edit(text:string){
    this.invalidate();this.source.set(text);if(!text.trim()||this.busy())return;
    if(text.length>20000){this.message.set('unsupported');return;}
    this.waiting.set(true);const key=documentKey(this.document());
    this.analyzer.edit(text,()=>{if(key!==documentKey(this.document()))return;this.waiting.set(false);this.recompute();});
  }
  private recompute(){
    const proposal=proposeEdit(this.document(),this.source(),this.options());
    this.proposal.set(proposal);
    this.missingTargets.set([...new Set([...this.missingTargets(),...proposal.issues.filter(issue=>issue.code==='missing').map(issue=>issue.target!)])]);
  }
  confirm(value:boolean){this.options.update(options=>({...options,confirmPartial:value}));this.recompute();}
  chooseMissing(target:string,value:'add'|'skip'|''){this.options.update(options=>({...options,missing:{...options.missing,[target]:value}} as EditOptions));this.recompute();}
  correct(suggestion:Suggestion,candidate:number){const p=this.proposal();if(p)this.edit(this.analyzer.selectSuggestion(p.analysis,suggestion,candidate));}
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
      const before=this.document(),next=applyEdit(before,p,this.source());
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
