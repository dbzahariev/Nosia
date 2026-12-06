import type { AnalysisResult, StructuredCommand } from '../command-analysis/models';
export type Language='bg'|'en';
export interface TextPair { bg:string; en:string }
export interface EditorControls { colors:Record<string,string>; glassesMode:'auto'|'yes'|'no' }
export interface TemplateCatalog { prompt:TextPair; colorBlock:TextPair; glasses:Record<'auto'|'yes'|'no',TextPair>; baseColor:string }
export type GlassesPresence='present'|'absent'|'unknown';
export interface PromptBinding { id:string; targets:string[]; text:TextPair; kind:'colors'|'glasses'|'command'|'prohibition'; commands:StructuredCommand[]; presence?:GlassesPresence }
export interface PromptDocument { texts:TextPair; controls:EditorControls; bindings:PromptBinding[]; catalog:TemplateCatalog }
export type MissingChoice='add'|'skip';
export interface EditOptions { confirmPartial:boolean; missing:Record<string,MissingChoice> }
export type EditorIssueCode='conflict'|'partial'|'missing'|'ambiguous'|'unsupported'|'stale';
export interface EditorIssue { code:EditorIssueCode; target?:string; detail?:string }
export interface PromptProposal { source:string; base:string; analysis:AnalysisResult; options:EditOptions; issues:EditorIssue[]; next?:PromptDocument }
export interface EditorTransaction { kind:'apply'|'undo'; base:string; next:PromptDocument; accept:()=>void }
