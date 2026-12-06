import type { CommandConflict, StructuredCommand } from './models';

export function detectConflicts(commands: StructuredCommand[]): CommandConflict[] {
  const conflicts:CommandConflict[]=[];
  for(let i=0;i<commands.length;i++)if(commands[i].value.modifiers.includes('shorter')&&commands[i].value.modifiers.includes('longer')) {
    const conflict={commandIndexes:[i],messageBg:'Противоречиви модификатори в една команда.'};
    conflicts.push(conflict);commands[i].conflicts.push(conflict);
  }
  for(let i=0;i<commands.length;i++)for(let j=i+1;j<commands.length;j++) {
    const a=commands[i],b=commands[j];
    if(a.status!=='recognized'||b.status!=='recognized'||a.target!==b.target||a.value.relatedTarget!==b.value.relatedTarget)continue;
    const opposite=a.action===b.action && a.value.negated!==b.value.negated;
    const incompatibleActions=!a.value.negated&&!b.value.negated && (
      a.action==='remove' && b.action!=='remove' || b.action==='remove' && a.action!=='remove' ||
      a.action==='preserve' && b.action==='change' || b.action==='preserve' && a.action==='change');
    const differentColors=!a.value.negated&&!b.value.negated && a.value.color && b.value.color && a.value.color.hex!==b.value.color.hex;
    const differentSize=a.value.modifiers.includes('shorter')&&b.value.modifiers.includes('longer')||a.value.modifiers.includes('longer')&&b.value.modifiers.includes('shorter');
    if(opposite||incompatibleActions||differentColors||differentSize) {
      const conflict={commandIndexes:[i,j],messageBg:'Противоречиви инструкции за един и същ обект. Уточнете желания резултат.'};
      conflicts.push(conflict);a.conflicts.push(conflict);b.conflicts.push(conflict);
    }
  }
  // Do not change statuses while finding pairs: every conflicting pair must be reported.
  for(const command of commands)if(command.conflicts.length){command.status='ambiguous';command.textBg='';command.textEn='';}
  return conflicts;
}
