export type CommandAction = 'add' | 'remove' | 'change' | 'preserve';
export type CommandStatus = 'recognized' | 'ambiguous' | 'unsupported';
export type Category = 'action' | 'accessory' | 'clothing' | 'appearance' | 'color' | 'pose' | 'modifier' | 'negation' | 'grammar' | 'reference';
export interface Lexeme {
  id: string;
  category: Category;
  bg: string;
  en: string;
  aliases: { bg: string[]; en: string[] };
  action?: CommandAction;
  hex?: string;
  parent?: string;
  articleEn?: 'a' | 'an';
  negativeBg?: string;
  negationScope?: 'action' | 'attribute';
  shades?: Record<string, string>;
}
export interface CommandDictionary { schemaVersion: 1; revision: string; entries: Lexeme[] }
export interface Span { startIndex: number; endIndex: number }
export interface Token extends Span { text: string; normalized: string }
export interface Match extends Span { entry: Lexeme; first: number; last: number }
export interface CommandColor {
  hex: string; rgb: string; nameBg: string; nameEn: string;
  descriptionBg: string; descriptionEn: string;
  source: 'hex' | 'dictionary';
  lexemeId?: string;
}
export interface CommandValue {
  color?: CommandColor;
  previousColor?: CommandColor;
  modifiers: string[];
  relatedTarget?: string;
  negated: boolean;
}
export interface Suggestion extends Span { original: string; candidates: { id: string; text: string; distance: number }[] }
export interface CommandConflict { commandIndexes: number[]; messageBg: string }
export interface StructuredCommand extends Span {
  originalText: string; status: CommandStatus;
  action: CommandAction | null; target: string | null; value: CommandValue;
  textBg: string; textEn: string;
  suggestions: Suggestion[]; conflicts: CommandConflict[]; warnings: string[];
  unknownTokens: Token[];
}
export interface AnalysisResult {
  originalText: string; status: CommandStatus; commands: StructuredCommand[];
  conflicts: CommandConflict[]; requiresConfirmation: boolean;
}
export interface ColorControlChange { target: string; hex: string }
// Contracts only: NOS-29 never writes prompt text or color control state.
export interface ColorControlPort { read(target: string): string | undefined; propose(change: ColorControlChange): void }
