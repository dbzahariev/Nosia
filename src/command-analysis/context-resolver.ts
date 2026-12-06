import type { Match } from './models';

// One instance per analyze() call; never shared across editor texts or album records.
export class CommandContext {
  private previous: string[] = [];
  resolve(explicit: Match[], hasReference: boolean): { target: string | null; relatedTarget?: string; warning?: string } {
    const ids=[...new Set(explicit.map(match=>match.entry.id))];
    if(ids.length>1)return {target:null,warning:'Посочени са няколко обекта. Уточнете отделните команди.'};
    if(hasReference && this.previous.length!==1)return {target:ids[0]??null,warning:'Неясна препратка. Посочете изрично обекта.'};
    if(ids.length===1)return {target:ids[0],relatedTarget:hasReference?this.previous[0]:undefined};
    if(hasReference)return {target:this.previous[0]};
    return {target:null,warning:'Липсва поддържан обект.'};
  }
  remember(targets: string[], reliable: boolean): void { this.previous = reliable ? [...targets] : []; }
}
