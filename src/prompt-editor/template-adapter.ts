import { describeColor } from '../color-description';
import type { Language, PromptDocument, TextPair } from './models';

// Operates only inside an exactly identified current/legacy template color block.
export function renderGarmentColors(document:PromptDocument):TextPair {
  const shirt=describeColor(document.controls.colors.shirt),trousers=describeColor(document.controls.colors.trousers);
  const result={} as TextPair;
  for(const lang of ['bg','en'] as Language[]) {
    const [intro,rules]=document.catalog.colorBlock[lang].split('\n\n');
    if(!intro||!rules)throw Error('ambiguous');
    const lines=rules.split('\n');
    if(!lines.some(line=>line.startsWith(lang==='en'?'- Shirt:':'- Риза:')))throw Error('ambiguous');
    result[lang]=(lang==='en'
      ? `Use ${shirt.en} (${shirt.hex}, ${shirt.rgb}) for the entire shirt base fabric. Use ${trousers.en} (${trousers.hex}, ${trousers.rgb}) as the trousers base hue, in a slightly darker shade. Preserve these independently specified colors.`
      : `Използвай ${shirt.bg} (${shirt.hex}, ${shirt.rgb}) за целия основен плат на ризата. Използвай ${trousers.bg} (${trousers.hex}, ${trousers.rgb}) като основен цвят на панталона, в малко по-тъмен нюанс. Запази тези независимо избрани цветове.`)+'\n\n'+lines.map(line=>{
      if(lang==='en') {
        if(line==='Apply the selected color according to these rules:')return 'Apply the respective garment colors according to these rules:';
        if(line.startsWith('- Shirt:'))return line.replaceAll('selected HEX/RGB color',`shirt color ${shirt.hex} (${shirt.rgb})`).replaceAll('selected color',`shirt color ${shirt.hex} (${shirt.rgb})`).replaceAll('selected base color',`shirt base color ${shirt.hex} (${shirt.rgb})`);
        if(line.startsWith('- Trousers:'))return `- Trousers: use ${trousers.en} (${trousers.hex}, ${trousers.rgb}) in a slightly darker shade.`;
        if(line.startsWith('- Maintain a clearly visible tonal difference'))return '- Maintain a clearly visible tonal difference between shirt and trousers without changing their independently specified colors.';
      } else {
        if(line==='Приложи избрания цвят според следните правила:')return 'Приложи съответните цветове на дрехите според следните правила:';
        if(line.startsWith('- Риза:'))return line.replaceAll('избраният HEX/RGB цвят',`цветът на ризата ${shirt.hex} (${shirt.rgb})`).replaceAll('избрания HEX/RGB цвят',`цвета на ризата ${shirt.hex} (${shirt.rgb})`).replaceAll('избрания основен цвят',`основния цвят на ризата ${shirt.hex} (${shirt.rgb})`).replaceAll('избрания цвят',`цвета на ризата ${shirt.hex} (${shirt.rgb})`).replaceAll('избраният цвят',`цветът на ризата ${shirt.hex} (${shirt.rgb})`);
        if(line.startsWith('- Панталон:'))return `- Панталон: използвай ${trousers.bg} (${trousers.hex}, ${trousers.rgb}) в малко по-тъмен нюанс.`;
        if(line.startsWith('- Поддържай ясно видима тонална разлика'))return '- Поддържай ясно видима тонална разлика между ризата и панталона, без да променяш независимо избраните им цветове.';
      }
      return line;
    }).join('\n');
  }
  return result;
}
