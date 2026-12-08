// Shared browser/Worker validation. No storage, network or credentials.
const tokenize = text => [...text.matchAll(/#[\p{L}\p{N}]+|[\p{L}\p{M}\p{N}]+(?:[-'\u2019][\p{L}\p{M}\p{N}]+)*/gu)].map(match => ({normalized:match[0].normalize('NFC').toLocaleLowerCase('bg').replace('\u2019', "'")}));
const categories = ['action','accessory','clothing','appearance','color','pose','modifier','negation','grammar','reference'];
export function validateDictionary(input) {
  if (!input || typeof input !== 'object') throw new Error('Невалиден речник.');
  const data = input;
  if (data.schemaVersion !== 1 || typeof data.revision !== 'string' || !data.revision.trim() ||
      !Array.isArray(data.entries) || !data.entries.length || data.entries.length > 10000)
    throw new Error('Неподдържана структура на речника.');
  const ids = new Set(), aliases = new Map();
  for (const entry of data.entries) {
    if (!entry || typeof entry.id !== 'string' || entry.id.length > 80 || !/^[a-z][a-zA-Z0-9]*$/.test(entry.id) || ids.has(entry.id) || !categories.includes(entry.category) ||
        typeof entry.bg !== 'string' || typeof entry.en !== 'string' || !entry.aliases)
      throw new Error('Невалиден речников запис.');
    if (entry.bg.length > 500 || entry.en.length > 500 ||
        (entry.category !== 'grammar' && (!entry.bg.trim() || !entry.en.trim()))) throw new Error('Липсва или е твърде дълъг BG/EN текст.');
    ids.add(entry.id);
    if(entry.articleEn!==undefined && !['a','an'].includes(entry.articleEn))throw new Error('Невалиден английски член.');
    if(entry.negativeBg!==undefined && (typeof entry.negativeBg!=='string' || !entry.negativeBg.trim()))throw new Error('Невалидно отрицание.');
    if(entry.category==='negation' && !['action','attribute'].includes(entry.negationScope))throw new Error('Липсва обхват на отрицанието.');
    if(entry.parent!==undefined && typeof entry.parent!=='string')throw new Error('Невалиден родител.');
    if(entry.shades!==undefined) {
      if(entry.category!=='color'||!entry.shades||typeof entry.shades!=='object'||Array.isArray(entry.shades)||
        Object.values(entry.shades).some(hex=>typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex)))throw new Error('Невалидна речникова стойност за нюанс.');
    }
    if (entry.category === 'action' && !['add','remove','change','preserve'].includes(entry.action)) throw new Error('Невалидно действие.');
    if (entry.category === 'color' && !/^#[0-9a-f]{6}$/i.test(entry.hex)) throw new Error('Невалиден речников HEX.');
    for (const language of ['bg','en']) {
      const words = entry.aliases[language];
      if (!Array.isArray(words) || !words.length) throw new Error('Липсва езиков вариант.');
      for (const word of words) {
        if (typeof word !== 'string' || !word.trim() || word.length > 160 || !tokenize(word).length) throw new Error('Невалиден синоним.');
        const key = tokenize(word).map(token => token.normalized).join(' ');
        if (aliases.has(key) && aliases.get(key) !== entry.id) throw new Error('Двусмислен речников синоним.');
        aliases.set(key, entry.id);
      }
    }
  }
  for (const entry of data.entries) if (entry.parent && (!ids.has(entry.parent) || entry.parent === entry.id)) throw new Error('Невалиден родител.');
  const entries=new Map(data.entries.map(entry=>[entry.id,entry]));
  const completed=new Set();
  for(const entry of data.entries) {
    const chain=new Set();let current=entry;
    // Iterative traversal also handles a valid deep hierarchy without stack overflow.
    while(current&&!completed.has(current.id)) {
      if(chain.has(current.id))throw new Error('Циклична родителска зависимост в речника.');
      chain.add(current.id);current=current.parent?entries.get(current.parent):undefined;
    }
    for(const id of chain)completed.add(id);
    for(const modifier of Object.keys(entry.shades??{}))if(entries.get(modifier)?.category!=='modifier')throw new Error('Невалиден модификатор на нюанс.');
  }
  // Isolate consumers from remote/cached objects and subsequent mutation.
  const clone = JSON.parse(JSON.stringify(data));
  for (const entry of clone.entries) {
    if(entry.shades)Object.freeze(entry.shades);
    Object.freeze(entry.aliases.bg); Object.freeze(entry.aliases.en); Object.freeze(entry.aliases); Object.freeze(entry);
  }
  Object.freeze(clone.entries);
  return Object.freeze(clone);
}
