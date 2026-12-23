'use strict';

const fs = require('fs');
const Module = require('module');
const ts = require('typescript');

/** Loads one TypeScript file of the window (without imports of its own) in a test. */
function loadTypeScript(file) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const loaded = new Module(file);
  loaded._compile(outputText, file);
  return loaded.exports;
}

module.exports = { loadTypeScript };
