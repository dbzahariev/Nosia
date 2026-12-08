// Local test/diagnostic loader. No network, bundling or application bootstrap.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
export function loadTypeScript(file, cache = new Map()) {
  file = path.resolve(file);
  if(cache.has(file))return cache.get(file);
  if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const module={exports:{}};cache.set(file,module.exports);
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,resolveJsonModule:true,
  }}).outputText;
  const require=specifier=>{
    if(!specifier.startsWith('.'))throw Error('Only local TS dependencies are allowed: '+specifier);
    const target=path.resolve(path.dirname(file),specifier);
    return loadTypeScript(/\.(json|mjs)$/.test(target)?target:target+'.ts',cache);
  };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`,{filename:file})(require,module,module.exports);
  cache.set(file,module.exports);return module.exports;
}
