import type { AnalysisResult } from '../command-analysis/models';
import type { Scheduler } from '../command-analysis/command-analysis.service';
import { normalizeSuggestionTerm } from '../command-analysis/suggestion-privacy.mjs';

const KEY='nosia-dictionary-suggestions-enabled';
const clock:Scheduler={set:(fn,delay)=>setTimeout(fn,delay),clear:handle=>clearTimeout(handle as ReturnType<typeof setTimeout>)};
type StoragePort=Pick<Storage,'getItem'|'setItem'>;
type Transport=(url:string,init:RequestInit)=>Promise<unknown>;

export class DictionarySuggestions {
  enabled=false;
  private storage?:StoragePort;
  private timer:unknown;
  private request?:AbortController;
  private readonly sent=new Set<string>();
  constructor(storage:StoragePort|undefined=undefined,private readonly scheduler:Scheduler=clock,private readonly transport:Transport=(url,init)=>fetch(url,init)) {
    try {
      this.storage=storage??localStorage;
      const saved=this.storage.getItem(KEY);
      this.enabled=saved===null||saved==='true';
    }catch{/* An unreadable saved choice must never implicitly opt the user in. */}
  }
  setEnabled(enabled:boolean){
    this.enabled=enabled;this.cancel();
    try{this.storage?.setItem(KEY,String(enabled));}catch{/* Keep the explicit choice in memory. */}
  }
  begin(){this.cancel();this.sent.clear();}
  cancel(){
    if(this.timer!==undefined)this.scheduler.clear(this.timer);this.timer=undefined;
    this.request?.abort();this.request=undefined;
  }
  schedule(source:string,revision:string,current:()=>{source:string;revision:string;analysis:AnalysisResult}|null,development:boolean){
    this.cancel();if(!this.enabled)return;
    this.timer=this.scheduler.set(()=>{
      this.timer=undefined;
      const result=current();
      if(!this.enabled||!result||result.source!==source||result.revision!==revision)return;
      const terms:string[]=[];
      for(const token of result.analysis.commands.flatMap(command=>command.unknownTokens).sort((a,b)=>a.startIndex-b.startIndex)){
        const normalized=normalizeSuggestionTerm(token.text);
        if(normalized&&!this.sent.has(normalized)&&!terms.includes(normalized))terms.push(normalized);
        if(terms.length===10)break;
      }
      if(!terms.length)return;
      for(const term of terms)this.sent.add(term);
      const controller=new AbortController();this.request=controller;
      const url=development?'/api/nosia/admin/dictionary/suggestions':'https://nosia.dbzahariev.workers.dev/api/nosia/dictionary/suggestions';
      // Mark before sending. Even a lost response must not trigger a retry in this session.
      try{void this.transport(url,{method:'POST',headers:{'Content-Type':'application/json',...(development?{'X-Nosia-Local':'1'}:{})},
        credentials:'omit',body:JSON.stringify({terms}),signal:controller.signal}).catch(()=>{}).finally(()=>{if(this.request===controller)this.request=undefined;});}
      catch{/* Collection never blocks editing or generation. */}
    },3000);
  }
}
