import { Component, OnInit, signal, output } from '@angular/core';
import type { Category } from '../command-analysis/models';
import { categoryLabels, updateRow, type DictionaryRow, type DictionarySnapshot, type PublicationPreview } from './model';

const ROOT='/api/nosia/admin/dictionary';
@Component({
  selector:'nosia-dictionary-admin',
  template:`<section class="mt-6 border-t border-amber-700 pt-4" aria-label="Речник DEV">
    <h2 class="font-bold text-xl">Речник · DEV</h2>
    <p>Редакциите остават в DEV до изрично публикуване. Нова дума използва само поддържаните граматически правила.</p>
    <div class="flex flex-wrap gap-3 my-3">
      <button type="button" (click)="load()" [disabled]="busy()">Обнови речника</button>
      <button type="button" (click)="edit(null)" [disabled]="busy()||!snapshot()">Добави запис</button>
      <button type="button" (click)="preparePublication()" [disabled]="busy()||!snapshot()">Публикувай в PROD</button>
    </div>
    <div class="dictionary-filters">
    <label>Търсене <input [value]="query()" (input)="query.set($any($event.target).value)"></label>
    <label>Категория <select [value]="category()" (change)="category.set($any($event.target).value)"><option value="">Всички</option>@for(c of categories;track c){<option [value]="c">{{labels[c]}}</option>}</select></label>
    <label>Статус <select [value]="status()" (change)="status.set($any($event.target).value)"><option value="">Всички</option><option value="active">Активни</option><option value="inactive">Неактивни</option><option value="approved">Одобрени</option><option value="draft">Неодобрени</option></select></label>
    </div>
    @if(snapshot();as data){<p>Ревизия DEV: {{data.revision}} · Записи: {{data.rows.length}}</p>}
    <div class="dictionary-table" role="region" aria-label="Записи в речника" tabindex="0"><table class="w-full text-left"><thead><tr><th>BG</th><th>EN</th><th>Категория</th><th>Синоними BG / EN</th><th>Статус</th><th>Действия</th></tr></thead><tbody>
      @for(row of filtered();track row.lexeme.id){<tr><td>{{row.lexeme.bg}}</td><td>{{row.lexeme.en}}</td><td>{{labels[row.lexeme.category]}}</td><td>{{row.lexeme.aliases.bg.join(', ')}} / {{row.lexeme.aliases.en.join(', ')}}</td><td>{{row.active?'Активен':'Неактивен'}} · {{row.approved?'Одобрен':'Чернова'}}</td><td><button type="button" (click)="edit(row)" [disabled]="busy()">Редактирай</button> <button type="button" (click)="toggle(row)" [disabled]="busy()">{{row.active?'Деактивирай':'Възстанови'}}</button></td></tr>}
    </tbody></table></div>
    <p role="status">{{message()}}</p>@if(error()){<p role="alert" class="text-red-300">{{error()}}</p>}
    @if(draft();as row){<div class="dialog-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="dictionary-dialog-title" class="dialog-panel">
      <h3 id="dictionary-dialog-title">{{originalId===null?'Добавяне на запис':'Редактиране на запис'}} · DEV</h3>
      <fieldset [disabled]="busy()">
      <label>Идентификатор <input maxlength="80" [disabled]="originalId!==null||busy()" [value]="row.lexeme.id" (input)="field('id',$any($event.target).value)"></label>
      <label>Български текст <input maxlength="500" [value]="row.lexeme.bg" (input)="field('bg',$any($event.target).value)"></label>
      <label>Английски текст <input maxlength="500" [value]="row.lexeme.en" (input)="field('en',$any($event.target).value)"></label>
      <label>Категория <select [value]="row.lexeme.category" (change)="field('category',$any($event.target).value)">@for(c of categories;track c){<option [value]="c">{{labels[c]}}</option>}</select></label>
      <label>Синоними BG, разделени с нов ред<textarea rows="3" [value]="aliasText(row,'bg')" (input)="aliases('bg',$any($event.target).value)"></textarea></label>
      <label>Синоними EN, разделени с нов ред<textarea rows="3" [value]="aliasText(row,'en')" (input)="aliases('en',$any($event.target).value)"></textarea></label>
      <label>Родител (идентификатор) <input [value]="row.lexeme.parent??''" (input)="optional('parent',$any($event.target).value)"></label>
      <label>Английски член <select [value]="row.lexeme.articleEn??''" (change)="optional('articleEn',$any($event.target).value)"><option value="">Без член</option><option value="a">a</option><option value="an">an</option></select></label>
      @if(row.lexeme.category==='action'){<label>Действие <select [value]="row.lexeme.action??''" (change)="optional('action',$any($event.target).value)"><option value="">Избери</option><option value="add">Добавяне</option><option value="remove">Премахване</option><option value="change">Промяна</option><option value="preserve">Запазване</option></select></label><label>Отрицателна форма BG <input [value]="row.lexeme.negativeBg??''" (input)="optional('negativeBg',$any($event.target).value)"></label>}
      @if(row.lexeme.category==='color'){<label>HEX цвят <input [value]="row.lexeme.hex??''" (input)="optional('hex',$any($event.target).value)"></label><label>Нюанси (JSON: поддържан модификатор → HEX)<textarea [value]="shades()" (input)="editShades($any($event.target).value)"></textarea></label>}
      @if(row.lexeme.category==='negation'){<label>Обхват <select [value]="row.lexeme.negationScope??''" (change)="optional('negationScope',$any($event.target).value)"><option value="">Избери</option><option value="action">Действие</option><option value="attribute">Характеристика</option></select></label>}
      @if(row.lexeme.category==='modifier'){<p>Поддържани идентификатори: bright, shorter, longer, flagBearer. Не се добавят нови граматически правила.</p>}
      <label><input type="checkbox" [checked]="row.active" (change)="flag('active',$any($event.target).checked)"> Активен</label>
      <label><input type="checkbox" [checked]="row.approved" (change)="flag('approved',$any($event.target).checked)"> Одобрен за публикуване в PROD</label>
      @if(error()){<p role="alert">{{error()}}</p>}
      <button type="button" (click)="saveDraft()" [disabled]="busy()">Запази в DEV</button> <button type="button" (click)="draft.set(null)" [disabled]="busy()">Отказ</button>
      </fieldset>
    </section></div>}
    @if(preview();as plan){<div class="dialog-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="dictionary-publish-title" class="dialog-panel">
      <h3 id="dictionary-publish-title">Потвърждение за публикуване в PROD</h3><p>DEV {{plan.devRevision}} → PROD {{plan.prodRevision}}. Прехвърлят се само одобрени записи, включително одобрени деактивации.</p>
      @for(change of plan.changes;track change.id){<article class="my-3 border p-2"><h4>{{change.id}}</h4><p>Преди: {{describe(change.before)}}</p><p>След: {{describe(change.after)}}</p></article>}
      @if(!plan.changes.length){<p>Няма одобрени промени за публикуване.</p>}
      @if(error()){<p role="alert">{{error()}}</p>}
      <button type="button" (click)="publish()" [disabled]="busy()||!plan.changes.length">Потвърди публикуването в PROD</button> <button type="button" (click)="preview.set(null)" [disabled]="busy()">Отказ</button>
    </section></div>}
  </section>`,
  styles:[`button{border:1px solid #6b8c76;border-radius:.3rem;padding:.3rem .6rem}button:disabled{opacity:.5}input,select,textarea{background:#052e16;border:1px solid #6b8c76;padding:.2rem;max-width:100%}label{display:block;margin:.5rem 0}td,th{padding:.5rem;border-bottom:1px solid #6b8c76}.dialog-backdrop{position:fixed;inset:0;background:#000b;z-index:60;display:grid;place-items:center;padding:1rem}.dialog-panel{background:#052e16;border:1px solid #c9a65b;padding:1rem;max-width:50rem;width:100%;max-height:90vh;overflow:auto;overflow-wrap:anywhere}.dialog-panel input:not([type=checkbox]),textarea{width:100%}
    .dictionary-filters{display:flex;flex-wrap:wrap;align-items:end;column-gap:1rem}.dictionary-filters label{min-width:0;max-width:100%}.dictionary-filters input,.dictionary-filters select{display:block}
    .dictionary-table{max-height:60vh;max-height:min(32rem,60dvh);overflow:auto;scrollbar-color:#356e49 #052e16;scrollbar-width:thin}.dictionary-table th{position:sticky;top:0;z-index:1;background:#052e16}.dictionary-table::-webkit-scrollbar{width:8px;height:8px}.dictionary-table::-webkit-scrollbar-track,.dictionary-table::-webkit-scrollbar-corner{background:#052e16}.dictionary-table::-webkit-scrollbar-thumb{background:#356e49;border-radius:5px}`]
})
export class DictionaryAdminComponent implements OnInit {
  readonly changed=output<void>();
  readonly labels=categoryLabels;
  readonly categories=Object.keys(categoryLabels) as Category[];
  readonly snapshot=signal<DictionarySnapshot|null>(null);
  readonly draft=signal<DictionaryRow|null>(null);
  readonly preview=signal<PublicationPreview|null>(null);
  readonly query=signal('');readonly category=signal('');readonly status=signal('');
  readonly busy=signal(false);readonly error=signal('');readonly message=signal('');readonly shades=signal('');
  originalId:string|null=null;
  private readonly local=typeof location!=='undefined'&&['localhost','127.0.0.1'].includes(location.hostname);
  ngOnInit(){if(this.local)void this.load();}
  filtered(){const q=this.query().trim().toLocaleLowerCase('bg');return (this.snapshot()?.rows??[]).filter(row=>(!q||JSON.stringify(row.lexeme).toLocaleLowerCase('bg').includes(q))&&(!this.category()||row.lexeme.category===this.category())&&(!this.status()||(this.status()==='active'?row.active:this.status()==='inactive'?!row.active:this.status()==='approved'?row.approved:!row.approved)));}
  describe(row:DictionaryRow|null){return row?JSON.stringify({BG:row.lexeme.bg,EN:row.lexeme.en,категория:this.labels[row.lexeme.category],активен:row.active,синоними:row.lexeme.aliases,характеристики:row.lexeme}):'Нов запис';}
  aliasText(row:DictionaryRow,lang:'bg'|'en'){return row.lexeme.aliases[lang].join('\n');}
  private async request(path:string,method='GET',body?:unknown):Promise<any>{
    if(!this.local)throw Error('Речникът се управлява само от localhost.');
    let r:Response,data:any;
    try{
      r=await fetch(ROOT+path,{method,headers:{'X-Nosia-Local':'1','Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});
      data=await r.json();
    }catch{throw Error('Няма връзка с речника или отговорът е невалиден. Обнови преди нов опит.');}
    if(!r.ok)throw Error(r.status===409?'Конфликт: промените са остарели. Затвори диалога и обнови речника преди нов запис.':data.error||'Речникът не е достъпен.');
    return data;
  }
  private async run(task:()=>Promise<void>){if(this.busy())return;this.busy.set(true);this.error.set('');this.message.set('');try{await task();}catch(e){this.error.set(e instanceof Error?e.message:'Неуспешна връзка с речника.');}finally{this.busy.set(false);}}
  async load(){await this.run(async()=>{this.snapshot.set(await this.request(''));this.draft.set(null);this.preview.set(null);});}
  edit(row:DictionaryRow|null){if(this.busy())return;this.error.set('');this.message.set('');this.originalId=row?.lexeme.id??null;this.draft.set(row?structuredClone(row):{lexeme:{id:'',bg:'',en:'',category:'accessory',aliases:{bg:[],en:[]}},active:true,approved:false});this.shades.set(row?.lexeme.shades?JSON.stringify(row.lexeme.shades):'');}
  field(key:'id'|'bg'|'en'|'category',value:string){this.draft.update(row=>{if(!row)return row;const lexeme={...row.lexeme,[key]:value};if(key==='category'){delete lexeme.action;delete lexeme.negativeBg;delete lexeme.hex;delete lexeme.shades;delete lexeme.negationScope;this.shades.set('');}return {...row,approved:false,lexeme};});}
  optional(key:'parent'|'articleEn'|'action'|'negativeBg'|'hex'|'negationScope',value:string){this.draft.update(row=>{if(!row)return row;const lexeme={...row.lexeme};if(value.trim())Object.assign(lexeme,{[key]:value.trim()});else delete lexeme[key];return {...row,approved:false,lexeme};});}
  editShades(value:string){this.shades.set(value);this.flag('approved',false);}
  aliases(lang:'bg'|'en',text:string){this.draft.update(row=>row?{...row,approved:false,lexeme:{...row.lexeme,aliases:{...row.lexeme.aliases,[lang]:text.split('\n').map(s=>s.trim()).filter(Boolean)}}}:null);}
  flag(key:'active'|'approved',value:boolean){this.draft.update(row=>row?{...row,...(key==='active'?{approved:false}:{}),[key]:value}:null);}
  async saveDraft(){await this.run(async()=>{const snapshot=this.snapshot(),draft=this.draft();if(!snapshot||!draft)throw Error('Обнови речника.');const row=structuredClone(draft);if(row.lexeme.category==='color'){if(this.shades().trim()){try{row.lexeme.shades=JSON.parse(this.shades());}catch{throw Error('Невалиден JSON за нюансите.');}}else delete row.lexeme.shades;}const rows=updateRow(snapshot,row,this.originalId);this.snapshot.set(await this.request('','PUT',{revision:snapshot.revision,rows}));this.draft.set(null);this.preview.set(null);this.message.set('Записано в DEV. PROD е непроменен.');this.changed.emit();});}
  async toggle(row:DictionaryRow){this.edit(row);this.flag('active',!row.active);}
  async preparePublication(){await this.run(async()=>{this.preview.set(await this.request('/preview'));});}
  async publish(){await this.run(async()=>{const plan=this.preview();if(!plan?.changes.length)throw Error('Няма промени за публикуване.');const result=await this.request('/publish','POST',{devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:true});this.preview.set(null);this.message.set('Публикувани в PROD записи: '+result.published+'. Ревизия: '+result.revision+'.');});}
}
