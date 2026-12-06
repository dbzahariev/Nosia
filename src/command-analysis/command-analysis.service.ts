import { analyzeCommands } from './parser';
import { DictionaryIndex, fallbackDictionary } from './dictionary';
import type { AnalysisResult, CommandDictionary, Suggestion } from './models';

export interface Scheduler { set(callback:()=>void,delay:number):unknown; clear(handle:unknown):void }
const scheduler:Scheduler={set:(callback,delay)=>setTimeout(callback,delay),clear:handle=>clearTimeout(handle as ReturnType<typeof setTimeout>)};

// Framework-independent editor integration seam. No generation, album or UI locale state.
export class CommandAnalysisService {
  private index:DictionaryIndex;
  private timer:unknown;
  private revision=0;
  constructor(dictionary:CommandDictionary=fallbackDictionary,private readonly clock:Scheduler=scheduler) { this.index=new DictionaryIndex(dictionary); }
  setDictionary(dictionary:CommandDictionary):void { this.cancel();this.index=new DictionaryIndex(dictionary); }
  analyze(text:string):AnalysisResult { return analyzeCommands(text,this.index); }
  edit(text:string,publish:(result:AnalysisResult)=>void):void {
    this.cancel();const revision=this.revision;
    this.timer=this.clock.set(()=>{this.timer=undefined;if(revision===this.revision)publish(this.analyze(text));},500);
  }
  cancel():void { this.revision++;if(this.timer!==undefined)this.clock.clear(this.timer);this.timer=undefined; }
  dispose():void { this.cancel(); }
  // A proposal, never application to prompt/control state. Partial results require opt-in.
  propose(result:AnalysisResult,confirmedPartial=false):{textBg:string;textEn:string} {
    if(result.requiresConfirmation&&!confirmedPartial)throw new Error('Потвърдете изрично използването само на разпознатите команди.');
    const safe=result.commands.filter(command=>command.status==='recognized'&&!command.conflicts.length);
    return {textBg:safe.map(command=>command.textBg).join(' '),textEn:safe.map(command=>command.textEn).join(' ')};
  }
  // The consumer must explicitly select a candidate. Negations get no special auto-fix path.
  selectSuggestion(result:AnalysisResult,suggestion:Suggestion,candidateIndex:number):string {
    if(!result.commands.some(command=>command.suggestions.includes(suggestion)) ||
      result.originalText.slice(suggestion.startIndex,suggestion.endIndex)!==suggestion.original || !suggestion.candidates[candidateIndex])
      throw new Error('Невалиден избор на правописна корекция.');
    return result.originalText.slice(0,suggestion.startIndex)+suggestion.candidates[candidateIndex].text+result.originalText.slice(suggestion.endIndex);
  }
}
