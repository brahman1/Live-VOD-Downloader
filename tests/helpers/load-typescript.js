'use strict';

const fs = require('fs');
const Module = require('module');
const ts = require('typescript');

/** Loads one TypeScript file of the window in a test. Its imports must be files Node loads as they are. */
function loadTypeScript(file) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const loaded = new Module(file);
  loaded.filename = file;
  loaded._compile(outputText, file);
  return loaded.exports;
}

module.exports = { loadTypeScript };
