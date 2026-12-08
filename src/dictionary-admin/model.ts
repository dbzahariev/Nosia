import type { Category, Lexeme } from '../command-analysis/models';
export interface DictionaryRow { lexeme:Lexeme; active:boolean; approved:boolean }
export interface DictionarySnapshot { revision:number; rows:DictionaryRow[] }
export interface DictionaryChange { id:string; before:DictionaryRow|null; after:DictionaryRow }
export interface PublicationPreview { devRevision:number; prodRevision:number; changes:DictionaryChange[] }
export const categoryLabels:Record<Category,string>={action:'Действие',accessory:'Аксесоар / обект',clothing:'Облекло',appearance:'Външен вид',color:'Цвят',pose:'Поза',modifier:'Модификатор',negation:'Отрицание',grammar:'Граматика',reference:'Местоимение'};
export function updateRow(snapshot:DictionarySnapshot, row:DictionaryRow, originalId:string|null):DictionaryRow[] {
  if(originalId===null && snapshot.rows.some(item=>item.lexeme.id===row.lexeme.id))throw Error('Вече има запис с този идентификатор.');
  if(originalId!==null && row.lexeme.id!==originalId)throw Error('Идентификаторът на съществуващ запис не може да се променя.');
  return originalId===null?[...snapshot.rows,row]:snapshot.rows.map(item=>item.lexeme.id===originalId?row:item);
}
