// Stage 1a: parse one source module into a record the bundler can transform.
//
// The bundler understands a deliberately small dialect of ES modules, so that it needs no JavaScript parser and
// every limitation is a clear error instead of a silent miscompile:
//   import './file.js';                          side-effect import
//   import './file.css';                         stylesheet (extracted into a .css file per chunk)
//   import { a, b as c } from './file.js';       named imports (may span lines)
//   import * as namespace from './file.js';      namespace import
//   import('./file.js')                          dynamic import with a string literal (becomes a lazy chunk)
//   export const|function|class name ...         export declarations
//   export { a, b as c };                        export list
//   export { a, b as c } from './file.js';       named re-export: a name of another module, exported under its name or another. An importer that
//                                                imports it by name gets it from the module that defines it, so the re-exporting module is not in
//                                                the page unless the page imports something of its own from it (`resolveDefining`, module-graph.mjs)
// Only in files of a package (reached by a package import or from a file of one, module-graph.mjs; the project's own files keep the one form above):
//   import name from './file.js';                default import (also `import name, { a } from`, `import name, * as ns from`)
//   export default expression;                   default export (a named function or class declaration keeps its name)
// Not supported (reported with the file name): default imports/exports in the project's own files, `export * from` (list the names),
// `export let/var` (imports are bound once, so exported bindings must not be reassigned), destructuring
// exports (also after a comma: `export const a = 1, { b } = c`), import() of a stylesheet, the bundler's own marker text, bare specifiers that cannot be resolved to a package file (see resolve-package.mjs), and import cycles.
// Statements must start at the beginning of a line.
// Comments, strings, template literals and regular expressions are skipped when statements are looked for.

import { maskNonCode } from './strip.mjs';

export class BuildError extends Error {}

const IMPORT_STATEMENT = /^import\s*(?:(\*\s*as\s+([\w$]+)|\{([^}]*)\})\s*from\s*)?(['"])([^'"\n]+)\4[ \t]*;?[ \t]*$/gm;
const DEFAULT_IMPORT = /^import\s+[\w$]+\s*(?:,|\bfrom\b)/m;
// `import name from 'x'`, `import name, { a } from 'x'`, `import name, * as ns from 'x'`: groups 1 name, 2 namespace, 3 list, 4 quote, 5 specifier.
const DEFAULT_IMPORT_STATEMENT = /^import\s+([\w$]+)\s*(?:,\s*(?:\*\s*as\s+([\w$]+)|\{([^}]*)\})\s*)?from\s*(['"])([^'"\n]+)\4[ \t]*;?[ \t]*$/gm;
const DEFAULT_EXPORT = /^export\s+default\b/m;
const UNSUPPORTED_EXPORT = /^export\s*\*/m;
// `export { a, b as c } from './x.js'`: groups 1 list, 2 quote, 3 specifier.
const REEXPORT_STATEMENT = /^export\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2[ \t]*;?[ \t]*$/gm;
// `export default ` and what follows it: a declaration with a name keeps it, anything else becomes the value of DEFAULT_LOCAL.
const EXPORT_DEFAULT = /^export\s+default\s+/gm;
const DEFAULT_DECLARATION = /^(?:async\s+function\*?|function\*?|class)(?![\w$])\s*([\w$]*)/;
const DEFAULT_LOCAL = 'moduleDefault';
// The local that holds an unnamed default export: the first of moduleDefault, moduleDefault2, ... the file does not mention.
const freeDefaultLocal = (maskedSource) => {
  let name = DEFAULT_LOCAL;
  for (let suffix = 2; new RegExp(`\\b${name}\\b`).test(maskedSource); suffix++) name = `${DEFAULT_LOCAL}${suffix}`;
  return name;
};
const EXPORT_LIST = /^export\s*\{([^}]*)\}[ \t]*;?[ \t]*$/gm;
const EXPORT_DECLARATION = /^export\s+(async\s+function\*?|function\*?|class|const|let|var)\s*([\w$]*)/gm;
// All of these run on the masked copy (see maskNonCode), where comments and the text of strings are blanked to spaces.
const DYNAMIC_IMPORT = /(?<![.$\w])import\(\s*(['"])[ ]*\1\s*\)/g;

// Markers are replaced during code generation, when the chunk layout (and so every variable name) is known.
// The names that the declaration starting at `from` in `masked` (strings, comments and regular expressions blanked) declares after its first
// one: `export const a = 1, b = 2` declares b too. The declaration ends at a semicolon at its own level, or at a line break there that no
// comma or operator joins to the next line. `{ index, name }` per name; name is null for a destructuring one (`, { c } = d`).
const moreDeclaredNames = (masked, from) => {
  const names = [];
  let depth = 0;
  for (let index = from; index < masked.length; index++) {
    const character = masked[index];
    if (character === '(' || character === '[' || character === '{') depth++;
    else if (character === ')' || character === ']' || character === '}') {
      if (--depth < 0) break;
    } else if (depth === 0) {
      if (character === ',') names.push({ index, name: /^\s*([A-Za-z_$][\w$]*)\s*(?==|,|;|$)/m.exec(masked.slice(index + 1, index + 300))?.[1] ?? null });
      else if (character === ';') break;
      else if (character === '\n' && endsAtLineBreak(masked, from, index)) break;
    }
  }
  return names;
};

// Whether the line break at `index` ends the declaration, as automatic semicolon insertion decides: a next line that starts a statement
// ends it, one that starts with an operator that continues the expression (`+ 2`, `.map(...)`, `, b = 3`) does not; then a line that ends
// with an operator or a comma goes on, and one that ends with a value does not. A regular expression literal (masked to `/   /flags`) and a
// postfix `++` or `--` end with characters that are operators elsewhere, and are values here.
const STATEMENT_START = /^(?:const|let|var|function|class|export|import|if|for|while|do|return|switch|try|throw)\b/;
const endsAtLineBreak = (masked, from, index) => {
  const next = masked.slice(index + 1, index + 200).trimStart();
  if (STATEMENT_START.test(next) || next.startsWith('++') || next.startsWith('--')) return true;
  if (/^(?:[,.?:+\-*/%&|^<>=]|in\b|instanceof\b)/.test(next)) return false;
  const before = masked.slice(Math.max(from, index - 200), index).trimEnd();
  if (/(?:\+\+|--)$/.test(before) || /\/ *\/[a-z]*$/.test(before)) return true;
  return !/[=,(\[{?:+\-*/%&|^<>!~]$/.test(before);
};

export const moduleMarker = (modulePath) => `⟦module:${modulePath}⟧`;
export const dynamicImportMarker = (modulePath) => `⟦dynamic:${modulePath}⟧`;
// A value written into a generated module as data (a page's finished spec, a shell's content): JSON, with the marker's bracket escaped, so
// a text that quotes the marker (a page about the bundler) is kept as written and not read as an import.
export const moduleData = (value) => JSON.stringify(value).replaceAll('⟦', '\\u27e6');

const countLines = (text) => text.split('\n').length - 1;

// The first line of `code` (a module body, which has no import or export statement left) that still looks like one: { line, text }
// with the line counted from 1, or null. The tree shaking checks what a tool returned with the same rule (tree-shake.mjs).
export const findModuleSyntax = (code) => {
  const index = maskNonCode(code).split('\n').findIndex((line) => /(?:^|[;{}])\s*(?:import|export)\b(?!\s*(?:[(.:=;,}]|$))/.test(line));
  return index < 0 ? null : { line: index + 1, text: code.split('\n')[index].trim() };
};
// The line (counting from 1) where a match starts, for the messages.
export const lineOf = (text, index) => countLines(text.slice(0, index)) + 1;

const parseNamedBindings = (text) =>
  text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [imported, local = imported] = entry.split(/\s+as\s+/);
      return { imported, local };
    });

// `resolveImport(specifier)` returns the project-relative path of the imported file (or throws a BuildError).
//
// Every pattern runs on a masked copy of the source (maskNonCode: same offsets, with comments, strings, template text
// and regular expression literals blanked), so a line in a comment or a template literal that looks like
// `import x from` or `export default` is not mistaken for a statement. The text of an import specifier is blanked in the
// masked copy too, so it is read back from the original at the same offsets. All the changes are collected as edits on
// the original source and applied together at the end.
//
// `inPackage` is true for a file of a package (the module graph knows: it came from a package import, linked or not, or
// from a file of one): only there default imports and default exports are accepted, because that code is not ours to
// change. The project's own files keep one form.
//
// `resolveDefining(importedPath, name)` (optional) says where an imported name is defined when the module it is imported from only
// re-exports it: `{ path, name }` of the module that defines it, or null. A named import of a re-exported name is then written against
// that module, and the module it was imported from is a dependency only if something else is imported from it.
export const parseModule = ({ path, sourceText: rawSourceText, resolveImport, resolveDefining = () => null, inPackage = false }) => {
  // The bundler writes ⟦module:path⟧ and ⟦dynamic:path⟧ where an import was, and replaces them in the finished chunk: the same text in the
  // module's own source would be replaced too. (Write the bracket as \u27e6 in a string that needs it.)
  const markerAt = rawSourceText.search(/⟦(?:module|dynamic):/);
  if (markerAt >= 0) throw new BuildError(`${path}:${lineOf(rawSourceText, markerAt)}: the text "⟦module:" or "⟦dynamic:" is the bundler's own marker for an import. Write the bracket as \\u27e6 in that string`);
  // A byte order mark is not code: left in front of `import`, the first statement would not be found.
  const sourceText = rawSourceText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'); // the statement patterns end at a newline: a file saved with CRLF reads as LF (same lines)
  const masked = maskNonCode(sourceText);
  if (!inPackage) {
    const defaultImport = DEFAULT_IMPORT.exec(masked);
    if (defaultImport) {
      throw new BuildError(`${path}:${lineOf(sourceText, defaultImport.index)}: default imports are not supported in the project's own files (only files of a package may use them). Use a named import: import { name } from '...'`);
    }
    const defaultExport = DEFAULT_EXPORT.exec(masked);
    if (defaultExport) {
      throw new BuildError(`${path}:${lineOf(sourceText, defaultExport.index)}: default exports are not supported in the project's own files (only files of a package may use them). Export a named value: export const name = ...`);
    }
  }
  const unsupportedExport = UNSUPPORTED_EXPORT.exec(masked);
  if (unsupportedExport) {
    throw new BuildError(`${path}:${lineOf(sourceText, unsupportedExport.index)}: "export *" is not supported. List the names: export { a, b } from './x.js'. If a package you import is written with it, give the browser bundle a one-file build of it (docs/BUILD.md, "Vendor files")`);
  }

  // The bundler's messages about a bad import name the line.
  const resolveImportAt = (specifier, line) => {
    try {
      return resolveImport(specifier);
    } catch (error) {
      if (!(error instanceof BuildError) || !error.message.startsWith(`${path}: `)) throw error;
      throw new BuildError(`${path}:${line}: ${error.message.slice(path.length + 2)}`);
    }
  };
  const staticDependencies = [];
  const stylesheets = [];
  const dynamicDependencies = [];
  const importStatements = [];
  const exportedBindings = new Map(); // exported name -> local name
  const reexports = new Map(); // exported name -> { path, name }: what `export { name } from './path.js'` re-exports
  const edits = []; // { from, to, text }: a part of the original source that is replaced

  // A statement that is taken out leaves its lines behind, empty, so every line of the body is the line of the source it came from
  // (source maps, docs/BUILD.md). The same goes for the `export` keyword.
  const emptied = (statement) => '\n'.repeat(countLines(statement));
  const removeStatement = (from, to) => edits.push({ from, to, text: emptied(sourceText.slice(from, to)) });

  // Both import patterns put the quote in group 4 and the specifier in group 5.
  const addImport = (found, { defaultName, namespaceName, namedList }) => {
    const [statement, , , , quote, maskedSpecifier] = found;
    const line = lineOf(sourceText, found.index);
    const specifierStart = found.index + statement.indexOf(quote) + 1; // no quote comes before the opening one
    const specifier = sourceText.slice(specifierStart, specifierStart + maskedSpecifier.length);
    const importedPath = resolveImportAt(specifier, line);
    removeStatement(found.index, found.index + statement.length);
    const hasBindings = Boolean(defaultName || namespaceName || namedList !== undefined);
    if (importedPath.endsWith('.css')) {
      if (hasBindings) throw new BuildError(`${path}:${line}: a stylesheet import cannot have bindings (${specifier}). Write import '${specifier}';`);
      if (!stylesheets.includes(importedPath)) stylesheets.push(importedPath);
      return;
    }
    // A name the module only re-exports is imported from the module that defines it: the page gets that module and not the others the
    // re-exporting one lists (an `index.js` of components would otherwise put every component in every page).
    const named = namedList === undefined ? [] : parseNamedBindings(namedList);
    const kept = [];
    const redirected = new Map(); // defining module -> its bindings
    for (const binding of named) {
      const defined = namespaceName || defaultName ? null : resolveDefining(importedPath, binding.imported);
      if (!defined || defined.path === importedPath) kept.push(binding);
      else redirected.set(defined.path, [...(redirected.get(defined.path) ?? []), { imported: defined.name, local: binding.local }]);
    }
    const bindingText = (list) => list.map(({ imported, local }) => (imported === local ? imported : `${imported}: ${local}`));
    // The module itself is a dependency unless every name was found elsewhere (a side-effect import, a namespace and a default keep it).
    if (kept.length || !redirected.size) {
      if (!staticDependencies.includes(importedPath)) staticDependencies.push(importedPath);
      const marker = moduleMarker(importedPath);
      // The module's value is an object of its exports, so the default export is the key `default`.
      const bindings = bindingText(kept);
      if (namespaceName) {
        if (defaultName) importStatements.push(`const ${defaultName} = ${marker}.default;`);
        importStatements.push(`const ${namespaceName} = ${marker};`);
      } else {
        if (defaultName) bindings.unshift(`default: ${defaultName}`);
        if (bindings.length) importStatements.push(`const { ${bindings.join(', ')} } = ${marker};`);
      }
    }
    for (const [definingPath, list] of redirected) {
      if (!staticDependencies.includes(definingPath)) staticDependencies.push(definingPath);
      importStatements.push(`const { ${bindingText(list).join(', ')} } = ${moduleMarker(definingPath)};`);
    }
  };
  for (const found of masked.matchAll(IMPORT_STATEMENT)) addImport(found, { namespaceName: found[2], namedList: found[3] });
  if (inPackage) {
    for (const found of masked.matchAll(DEFAULT_IMPORT_STATEMENT)) addImport(found, { defaultName: found[1], namespaceName: found[2], namedList: found[3] });
  }

  for (const found of masked.matchAll(EXPORT_LIST)) {
    for (const { imported: localName, local: exportedName } of parseNamedBindings(found[1])) {
      if (exportedBindings.has(exportedName)) throw new BuildError(`${path}:${lineOf(sourceText, found.index)}: duplicate export ${exportedName}. Export each name once`);
      exportedBindings.set(exportedName, localName);
    }
    removeStatement(found.index, found.index + found[0].length);
  }

  // `export { b as c } from './x.js'` is `import { b as <alias> } from './x.js'` and `export { <alias> as c }`: a module that is in the
  // page has every name it re-exports, as in a browser. An importer that asks for the name by name is sent to './x.js' instead (above).
  for (const found of masked.matchAll(REEXPORT_STATEMENT)) {
    const [statement, , quote, maskedSpecifier] = found;
    const line = lineOf(sourceText, found.index);
    const specifierStart = found.index + statement.indexOf(quote) + 1;
    const specifier = sourceText.slice(specifierStart, specifierStart + maskedSpecifier.length);
    const importedPath = resolveImportAt(specifier, line);
    if (importedPath.endsWith('.css')) throw new BuildError(`${path}:${line}: a stylesheet cannot be re-exported (${specifier}). Write import '${specifier}'; to include it`);
    if (!staticDependencies.includes(importedPath)) staticDependencies.push(importedPath);
    const bindings = [];
    for (const { imported, local: exportedName } of parseNamedBindings(found[1])) {
      if (exportedName === 'default' && !inPackage) throw new BuildError(`${path}:${line}: default exports are not supported in the project's own files (only files of a package may use them). Re-export it by a name: export { name } from '${specifier}'`);
      if (exportedBindings.has(exportedName)) throw new BuildError(`${path}:${line}: duplicate export ${exportedName}. Export each name once`);
      const alias = `reexport$${exportedName}`;
      exportedBindings.set(exportedName, alias);
      reexports.set(exportedName, { path: importedPath, name: imported });
      bindings.push(`${imported}: ${alias}`);
    }
    if (bindings.length) importStatements.push(`const { ${bindings.join(', ')} } = ${moduleMarker(importedPath)};`);
    removeStatement(found.index, found.index + statement.length);
  }

  for (const found of masked.matchAll(EXPORT_DECLARATION)) {
    const [statement, kind, name] = found;
    const line = lineOf(sourceText, found.index);
    if (!name) throw new BuildError(`${path}:${line}: destructuring exports are not supported. Export each name on its own: export const a = ...; export const b = ...`);
    if (kind === 'let' || kind === 'var') {
      throw new BuildError(`${path}:${line}: "export ${kind} ${name}" is not supported; export a const or function: export const name = ...`);
    }
    if (exportedBindings.has(name)) throw new BuildError(`${path}:${line}: duplicate export ${name}. Export each name once`);
    exportedBindings.set(name, name);
    // `export const a = 1, b = 2` exports b too.
    for (const more of kind === 'const' ? moreDeclaredNames(masked, found.index + statement.length) : []) {
      const moreLine = lineOf(sourceText, more.index);
      if (!more.name) throw new BuildError(`${path}:${moreLine}: destructuring exports are not supported. Export each name on its own: export const a = ...; export const b = ...`);
      if (exportedBindings.has(more.name)) throw new BuildError(`${path}:${moreLine}: duplicate export ${more.name}. Export each name once`);
      exportedBindings.set(more.name, more.name);
    }
    const keyword = statement.match(/^export\s+/)[0];
    edits.push({ from: found.index, to: found.index + keyword.length, text: emptied(keyword) });
  }

  if (inPackage) {
    for (const found of masked.matchAll(EXPORT_DEFAULT)) {
      const line = lineOf(sourceText, found.index);
      if (exportedBindings.has('default')) throw new BuildError(`${path}:${line}: duplicate export default. Export each name once`);
      const keyword = found[0];
      const declaration = DEFAULT_DECLARATION.exec(masked.slice(found.index + keyword.length));
      // `class extends Base {}` is anonymous: `extends` is not its name.
      const declaredName = declaration && declaration[1] !== 'extends' ? declaration[1] : '';
      if (declaredName) {
        exportedBindings.set('default', declaredName);
        edits.push({ from: found.index, to: found.index + keyword.length, text: emptied(keyword) });
      } else {
        const local = freeDefaultLocal(masked);
        exportedBindings.set('default', local);
        edits.push({ from: found.index, to: found.index + keyword.length, text: `const ${local} = ${emptied(keyword)}` });
      }
    }
  }

  for (const found of masked.matchAll(DYNAMIC_IMPORT)) {
    const specifierStart = found.index + found[0].indexOf(found[1]) + 1;
    const specifier = sourceText.slice(specifierStart, found.index + found[0].lastIndexOf(found[1]));
    if (/[\n]/.test(specifier) || specifier.length === 0) continue;
    const importedPath = resolveImportAt(specifier, lineOf(sourceText, found.index));
    if (importedPath.endsWith('.css')) throw new BuildError(`${path}:${lineOf(sourceText, found.index)}: a stylesheet cannot be loaded with import() (${specifier}). Write import '${specifier}'; at the top of the module, or link it from page.css`);
    if (!dynamicDependencies.includes(importedPath)) dynamicDependencies.push(importedPath);
    edits.push({ from: found.index, to: found.index + found[0].length, text: `${dynamicImportMarker(importedPath)}${emptied(found[0])}` }); // the lines the call spanned stay, so a source map stays true
  }

  let body = '';
  let copiedUntil = 0;
  for (const edit of edits.sort((first, second) => first.from - second.from)) {
    body += sourceText.slice(copiedUntil, edit.from) + edit.text;
    copiedUntil = edit.to;
  }
  body += sourceText.slice(copiedUntil);

  // Anything that still looks like an import or export statement was not understood by the patterns above. Emitting it
  // would produce a chunk that fails in the browser, so stop here with the file and line.
  const leftover = findModuleSyntax(body);
  if (leftover) throw new BuildError(`${path}:${leftover.line}: unsupported import/export syntax: ${leftover.text}. Use import { a } from './x.js' and export const a = ...`);

  return {
    path,
    sourceText,
    importStatements,
    body: body.trim(),
    // The line of the source file (from 1) where `body` starts: what `trim` took off the front was empty lines.
    firstLine: 1 + countLines(body.slice(0, body.length - body.trimStart().length)),
    staticDependencies,
    stylesheets,
    dynamicDependencies,
    exportedBindings,
    reexports,
  };
};
