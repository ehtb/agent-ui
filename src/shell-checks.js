// The development checks of defineShell (src/shell.js) and of the plugins of a shell (src/navigation.js, src/prefetch.js,
// src/view-transition.js): every mistake is reported when the shell is defined or its plugins are listed, with the fix. Production builds
// replace this module with a stub whose functions do nothing (build/stubs/shell-checks-omitted.js): a shipped app was checked in
// development, as with src/pages-checks.js.
import { IDENTIFIER, NAMESPACE_KEYS, RESERVED_NAMESPACE } from './namespaces.js';
import { didYouMean, fail } from './messages.js';
import { isPlainObject } from './spec-core.js';

const SHELL_KEYS = ['name', 'namespaces', 'plugins', 'reads', 'debug'];
const READ_KEYS = ['watch', 'action', 'args'];

export const checkShell = (definition, route) => {
  if (!isPlainObject(definition)) fail('defineShell', 'the argument must be an object', "Write defineShell({ name: 'main', namespaces, plugins, reads })");
  for (const key of Object.keys(definition)) {
    if (!SHELL_KEYS.includes(key)) fail('defineShell', `unknown key "${key}"`, `${didYouMean(key, SHELL_KEYS)}Allowed keys: ${SHELL_KEYS.join(', ')}`);
  }
  const { name, namespaces = {}, plugins = [], reads = [] } = definition;
  if (typeof name !== 'string' || !IDENTIFIER.test(name)) fail('defineShell', `name ${JSON.stringify(name)} is not allowed`, "Write letters and digits, starting with a lowercase letter: name: 'main'");
  const where = `shell "${name}"`;
  if (!isPlainObject(namespaces)) fail(where, `"namespaces" must be an object { name: { ${NAMESPACE_KEYS.join(', ')} } }`, 'Write namespaces: { frame: { state: {}, actions: {} } }');
  for (const [namespace, declaration] of Object.entries(namespaces)) {
    if (namespace === RESERVED_NAMESPACE) fail(where, `namespace "${namespace}" is reserved`, `The framework owns "${RESERVED_NAMESPACE}" in a shell (route.path, the path of the page that is showing). Call it something else, for example "frame"`);
    if (!IDENTIFIER.test(namespace)) fail(where, `namespace name ${JSON.stringify(namespace)} is not allowed`, 'Names are letters and digits, starting with a lowercase letter');
    if (!isPlainObject(declaration)) fail(where, `namespace "${namespace}" must be an object { ${NAMESPACE_KEYS.join(', ')} }`, 'Write the namespace as in app()');
  }
  if (!Array.isArray(plugins) || plugins.some((plugin) => typeof plugin !== 'function')) fail(where, '"plugins" must be a list of functions (environment) => plugin', 'Write plugins: [withNavigation] (withNavigation comes from @ehtb/agent-ui/navigation)');
  if (!Array.isArray(reads)) fail(where, '"reads" must be a list of { watch, action, args }', "Write reads: [{ watch: ['cart.count'], action: 'frame.setCartCount', args: { count: 'cart.count' } }]");
  const actions = Object.entries({ route, ...namespaces }).flatMap(([namespace, declaration]) => Object.keys(declaration.actions ?? {}).map((verb) => `${namespace}.${verb}`));
  reads.forEach((read, index) => {
    const here = `${where} reads[${index}]`;
    if (!isPlainObject(read)) fail(here, 'must be an object { watch, action, args }', "Write { watch: ['cart.count'], action: 'frame.setCartCount', args: { count: 'cart.count' } }");
    for (const key of Object.keys(read)) {
      if (!READ_KEYS.includes(key)) fail(here, `unknown key "${key}"`, `${didYouMean(key, READ_KEYS)}Allowed keys: ${READ_KEYS.join(', ')}`);
    }
    if (!actions.includes(read.action)) fail(here, `action ${JSON.stringify(read.action)} is not an action of the shell`, `${didYouMean(String(read.action), actions)}Actions of the shell: ${actions.join(', ')}`);
  });
};

// What a plugin may add to the navigation (api.extendNavigation, src/navigation.js): where a document comes from, and how the swap is run.
const EXTENSION_KEYS = ['document', 'swap'];

export const checkNavigationExtension = (extension) => {
  for (const key of Object.keys(extension ?? {})) {
    if (!EXTENSION_KEYS.includes(key)) fail('extendNavigation', `unknown key "${key}"`, `Allowed keys: ${EXTENSION_KEYS.join(', ')}`);
  }
  for (const key of EXTENSION_KEYS) {
    if (extension[key] !== undefined && typeof extension[key] !== 'function') fail('extendNavigation', `${key} is ${typeof extension[key]}, not a function`, `Give ${key} a function, or leave it out`);
  }
};

// A plugin that extends the navigation (withPrefetch, withViewTransition) is listed after withNavigation.
export const checkExtendsNavigation = (api, pluginName) => {
  if (typeof api.extendNavigation !== 'function') {
    fail(pluginName, 'the shell has no navigation to extend', `List withNavigation before ${pluginName} in the plugins of defineShell: plugins: [withNavigation, ${pluginName}]`);
  }
};

const PREFETCH_OPTIONS = ['pointerdown', 'viewport', 'maxAge'];

// `withPrefetch({ ... })` (src/prefetch.js).
export const checkPrefetchOptions = (options) => {
  if (options === undefined) return;
  if (!isPlainObject(options)) fail('withPrefetch(...)', `the argument must be an object of options, got ${options === null ? 'null' : typeof options}`, `Write withPrefetch({ ${PREFETCH_OPTIONS.join(': true, ')}: ... }), or list withPrefetch without calling it`);
  for (const key of Object.keys(options)) {
    if (!PREFETCH_OPTIONS.includes(key)) fail('withPrefetch(...)', `unknown option "${key}"`, `${didYouMean(key, PREFETCH_OPTIONS)}Allowed options: ${PREFETCH_OPTIONS.join(', ')}`);
  }
  for (const key of ['pointerdown', 'viewport']) {
    if (key in options && typeof options[key] !== 'boolean') fail('withPrefetch(...)', `${key} is ${JSON.stringify(options[key])}, not true or false`, `Write ${key}: true to fetch on ${key === 'viewport' ? 'a link scrolling into view' : 'the press'}, or leave it out`);
  }
  if ('maxAge' in options && (!Number.isInteger(options.maxAge) || options.maxAge < 1000 || options.maxAge > 600000)) {
    fail('withPrefetch(...)', `maxAge is ${JSON.stringify(options.maxAge)}, not a whole number of milliseconds from 1000 to 600000`, 'Write maxAge: 30000 to use a fetched document for thirty seconds (the default is 5000)');
  }
};
