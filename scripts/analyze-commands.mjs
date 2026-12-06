// Offline NOS-29 diagnostic entry point. Does not apply or send prompt text.
// Usage: node scripts/analyze-commands.mjs "Добави зелени очила" [--confirm-partial]
import { fileURLToPath } from 'node:url';
import { loadTypeScript } from './load-typescript.mjs';
const { CommandAnalysisService }=loadTypeScript(fileURLToPath(new URL('../src/command-analysis/command-analysis.service.ts',import.meta.url)));
const text=process.argv[2];
if(!text || text==='--confirm-partial')throw Error('Посочете текст за локален анализ като първи аргумент.');
const service=new CommandAnalysisService(),result=service.analyze(text);
console.log(JSON.stringify(result,null,2));
if(result.status==='recognized'||process.argv.includes('--confirm-partial'))console.log(JSON.stringify({proposal:service.propose(result,process.argv.includes('--confirm-partial'))},null,2));
