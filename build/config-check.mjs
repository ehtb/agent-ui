// Checks the object that build.config.mjs exports, before anything is built, so that a misspelt or misplaced option is an
// error with the fix in it instead of a setting that is silently ignored.
//
//   const problems = checkConfig(config);     // [] or a list of sentences: where, what is wrong, what to write
//
// Used by loadConfig (so every command reads a checked config) and by tests. The keys are the ones docs/BUILD.md lists.
// Which pages exist is not configured: it follows from the folders below pages/ (build/pages.mjs).
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { didYouMean } from '../src/messages.js';
import { BASE_PATH_ADVICE, isBasePath } from '../src/base-path-checks.js';
import { checkProjectChecks } from './project-checks.mjs';

const KEYS = ['outDir', 'assetsDir', 'publicDir', 'hash', 'minify', 'sourceMaps', 'transform', 'treeShake', 'manualChunks', 'minSharedChunkBytes', 'replaceModules', 'api', 'fetchFunction', 'renderTimeoutMs', 'stateForBrowser', 'basePath', 'budgets', 'checks'];
// What `budgets` may limit: the build measures the first two, `agent-ui check` the others (docs/BUILD.md, "Budgets").
export const BUDGET_KEYS = ['pageGzipBytes', 'stylesheetsGzipBytes', 'stateBytes', 'elements', 'listRows'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isPlainName = (value) => /^[A-Za-z0-9_-]+$/.test(value);
// A path written relative to the project root that stays inside it (the project root is the current directory, build/config.mjs).
const isInsideProject = (path) => {
  const inside = relative('/project', resolve('/project', path));
  return inside !== '' && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
};

export const checkConfig = (config) => {
  if (!isObject(config)) return [`build config: the file must export an object, or a function that returns one (got ${config === null ? 'null' : typeof config}). Write: export default ({ dev }) => ({ outDir: 'dist' })`];
  const problems = [];
  const add = (where, problem, fix) => problems.push(`build config ${where}: ${problem}. ${fix}`);

  for (const key of Object.keys(config)) {
    if (!KEYS.includes(key)) add(`key "${key}"`, 'unknown option', `${didYouMean(key, KEYS)}Allowed options: ${KEYS.join(', ')}`);
  }

  for (const key of ['outDir', 'assetsDir', 'api']) {
    if (config[key] !== undefined && !isText(config[key])) add(`"${key}"`, 'must be a non-empty string', `Write ${key}: '${key === 'outDir' ? 'dist' : key === 'assetsDir' ? 'assets' : 'api.js'}'`);
  }
  for (const key of ['hash', 'minify', 'sourceMaps']) {
    if (config[key] !== undefined && typeof config[key] !== 'boolean') add(`"${key}"`, 'must be true or false', `Write ${key}: true`);
  }
  if (config.publicDir !== undefined && config.publicDir !== null && !isText(config.publicDir) && !(Array.isArray(config.publicDir) && config.publicDir.every(isText))) {
    add('"publicDir"', 'must be a directory name or a list of them', "Write publicDir: 'public'");
  } else {
    // Its files are published as they are: a folder outside the project could publish anything on the machine.
    for (const directory of [config.publicDir ?? []].flat()) {
      if (isText(directory) && !isInsideProject(directory)) add('"publicDir"', `"${directory}" is outside the project`, 'Name a folder inside the project, such as "public"');
    }
  }
  // assetsDir and the names of manualChunks become file and folder names in the output and text in the generated code: a plain name only.
  if (isText(config.assetsDir) && !isPlainName(config.assetsDir)) add('"assetsDir"', `"${config.assetsDir}" is not a folder name`, "Write a name of letters, digits, '-' and '_', such as 'assets'");
  for (const key of ['transform', 'treeShake', 'fetchFunction', 'stateForBrowser']) {
    if (config[key] !== undefined && config[key] !== null && typeof config[key] !== 'function') add(`"${key}"`, 'must be a function', key === 'treeShake' ? 'Write treeShake: esbuildTreeShake(esbuild), with import { esbuildTreeShake } from \'@ehtb/agent-ui/build/tree-shake.mjs\' (docs/BUILD.md, "Tree shaking")' : `Write ${key}: (…) => …`);
  }
  if (config.renderTimeoutMs !== undefined && (!Number.isInteger(config.renderTimeoutMs) || config.renderTimeoutMs < 1)) {
    add('"renderTimeoutMs"', 'must be a whole number of milliseconds, 1 or more', 'Write renderTimeoutMs: 2000 (the default), or a larger budget for a page whose data is slow');
  }
  if (config.basePath !== undefined && !isBasePath(config.basePath)) add('"basePath"', `${JSON.stringify(config.basePath)} is not a base path`, BASE_PATH_ADVICE);
  if (config.budgets !== undefined) {
    if (!isObject(config.budgets)) add('"budgets"', 'must be an object of limits', 'Write budgets: { pageGzipBytes: 30000, stateBytes: 50000, elements: 2000, listRows: 200 } (any of them)');
    else {
      for (const [key, value] of Object.entries(config.budgets)) {
        if (!BUDGET_KEYS.includes(key)) add(`budgets key "${key}"`, 'unknown limit', `${didYouMean(key, BUDGET_KEYS)}Allowed limits: ${BUDGET_KEYS.join(', ')}`);
        else if (!Number.isInteger(value) || value < 1) add(`"budgets.${key}"`, 'must be a whole number, 1 or more', `Write budgets: { ${key}: ${key === 'listRows' ? 200 : key === 'elements' ? 2000 : key === 'stylesheetsGzipBytes' ? 15000 : 50000} }`);
      }
    }
  }
  if (config.checks !== undefined) for (const problem of checkProjectChecks(config.checks)) problems.push(`build config ${problem}`);
  if (config.manualChunks !== undefined) {
    if (!isObject(config.manualChunks) || !Object.values(config.manualChunks).every((files) => Array.isArray(files) && files.every(isText))) add('"manualChunks"', 'must map a chunk name to a list of module paths', "Write manualChunks: { vendor: ['lib/a.js', 'lib/b.js'] }");
    else for (const name of Object.keys(config.manualChunks)) if (!isPlainName(name)) add(`manualChunks key "${name}"`, 'is not a chunk name', "Write a name of letters, digits, '-' and '_', such as vendor");
  }
  if (config.minSharedChunkBytes !== undefined && (!Number.isInteger(config.minSharedChunkBytes) || config.minSharedChunkBytes < 0)) {
    add('"minSharedChunkBytes"', 'must be a whole number of bytes, 0 or more', 'Write minSharedChunkBytes: 4096 (the default), or 0 to keep every shared chunk as it is');
  }
  if (config.replaceModules !== undefined) {
    if (!isObject(config.replaceModules) || !Object.values(config.replaceModules).every(isText)) add('"replaceModules"', 'must map a module path to the path that replaces it', "Write replaceModules: { 'lib/original.js': 'lib/stub.js' }");
  }
  return problems;
};
