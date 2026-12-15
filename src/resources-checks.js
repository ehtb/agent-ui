// The development checks of the resources plugin (src/resources.js): every mistake in a resource is reported when the plugin is
// installed, with the namespace, the resource and the fix. (A wrong answer of `request` depends on the state, so src/resources.js checks it
// itself, in production too: AUI0402.) Production builds replace
// this module with a stub (build/stubs/resources-checks-omitted.js): a shipped app was checked in development, as with src/pages-checks.js.
// The record of the keys a resource owns is made here too: only development refuses a write to them (src/ui.js), so production needs none.
import { didYouMean, fail, failOwnedTwice } from './messages.js';

const RESOURCE_KEYS = ['watch', 'request', 'onStart', 'onSuccess', 'onError', 'onCancel', 'onIdle', 'owns', 'response', 'delayMs', 'revalidate'];
const REVALIDATE_VALUES = ['never'];

const describeArgs = (args) => JSON.stringify(args || {});
const qualify = (namespace, name) => (name.includes('.') ? name : `${namespace}.${name}`);
const lifecycleOf = (definition) => [definition.onStart, definition.onSuccess, definition.onError, definition.onCancel, definition.onIdle].filter(Boolean);
// Every mistake names the namespace and the resource (by position and, when it has one, its onStart action) and says what to write.
const describe = (namespace, definition, index) => `namespace "${namespace}" resource #${index + 1}${typeof definition?.onStart === 'string' ? ` (${namespace}.${definition.onStart})` : ''}`;

// `definitions` is [{ namespace, definition, index }] for every resource of every namespace.
export const checkResources = (api, fetchFunction, definitions) => {
  // The page form (withResources) passes the environment's fetch; `resources` itself takes the function to call, not an environment.
  // A page that lists `resources` instead of `withResources` reaches this with the environment object, and is told the fix. A null
  // or other missing function is named below, with the resource it belongs to.
  if (fetchFunction !== null && typeof fetchFunction === 'object') fail('resources', 'fetchFunction is an object, not a function', "In a page.js write `plugins: [withResources]`, which passes the environment's fetchFunction; in app() write resources(fetchFunction), the function itself");
  // Found at install, not at the first request: a page that lists resources needs something to fetch with.
  if (definitions.length && typeof fetchFunction !== 'function') {
    const [{ namespace, definition, index }] = definitions;
    fail(describe(namespace, definition, index), `there is no fetch function (got ${fetchFunction === null ? 'null' : typeof fetchFunction})`, 'Pass one: resources(fetch) for a plain app, or give the page environment a fetchFunction (src/pages.js, server/render-page.js); tests pass createFakeFetch(...)');
  }
  const declared = api.actions();
  const stateKeys = Object.entries(api.state()).flatMap(([namespace, values]) => Object.keys(values).map((key) => `${namespace}.${key}`));
  const knownKeys = api.keys();
  const ownerByKey = new Map();

  const checkDefinition = (where, namespace, definition) => {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) fail(where, 'a resource must be a plain object', "Write { watch: ['key'], request: (values) => ({ url }), onStart, onSuccess, onError }");
    for (const key of Object.keys(definition)) {
      if (!RESOURCE_KEYS.includes(key)) fail(where, `unknown key "${key}"`, `${didYouMean(key, RESOURCE_KEYS)}Allowed keys: ${RESOURCE_KEYS.join(', ')}`);
    }
    for (const key of ['watch', 'request', 'onStart', 'onSuccess', 'onError']) {
      if (definition[key] === undefined) fail(where, `"${key}" is missing`, `Add "${key}" (required: watch, request, onStart, onSuccess, onError)`);
    }
    if (!Array.isArray(definition.watch)) fail(where, '"watch" must be a list of state or derived keys', "Write watch: ['query']; use [] to run once at mount");
    for (const key of definition.watch) {
      if (typeof key === 'string' && key.startsWith(`${namespace}.`)) fail(where, `watch key "${key}" is in this namespace`, `Write "${key.slice(namespace.length + 1)}" without the namespace; only other namespaces are written with it`);
      const qualified = typeof key === 'string' ? qualify(namespace, key) : key;
      // The namespace's own keys are written plain, so they are suggested and listed plain.
      const writtenKeys = knownKeys.map((known) => (known.startsWith(`${namespace}.`) ? known.slice(namespace.length + 1) : known));
      if (!knownKeys.includes(qualified)) fail(where, `watch key "${key}" is not a state key or derived value`, `${didYouMean(key, writtenKeys)}Known keys: ${writtenKeys.join(', ')}`);
    }
    if (typeof definition.request !== 'function') fail(where, '"request" must be a function', 'Write request: (values) => ({ url }) or null for "nothing to load"');
    if (definition.response !== undefined && typeof definition.response !== 'function') fail(where, `"response" is ${JSON.stringify(definition.response)}`, 'Write a function that throws when the data does not fit, for example response: Items.parse (zod), or leave it out');
    if (definition.delayMs !== undefined && !(Number.isFinite(definition.delayMs) && definition.delayMs >= 0)) fail(where, `"delayMs" is ${JSON.stringify(definition.delayMs)}`, 'Write a number of milliseconds, 0 or more (the debounce of search-as-you-type; 0 loads at once), or leave it out');
    if (definition.revalidate !== undefined && !REVALIDATE_VALUES.includes(definition.revalidate)) {
      fail(where, `"revalidate" is ${JSON.stringify(definition.revalidate)}`, `Write revalidate: 'never' to trust the state a server render embedded, or leave it out (the resource runs on mount as usual). Allowed values: ${REVALIDATE_VALUES.join(', ')}`);
    }
    if (definition.revalidate === 'never' && !definition.owns?.length) {
      fail(where, '"revalidate: \'never\'" needs "owns"', "List the state keys the server render wrote, for example owns: ['items', 'status']; without them a later state change cannot be told apart from the first server-rendered one");
    }
  };
  const requireAction = (where, namespace, definition, field, expectedArgs) => {
    const actionName = definition[field];
    if (typeof actionName !== 'string' || actionName.includes('.')) fail(where, `${field} must be the verb of an action of "${namespace}", got ${JSON.stringify(actionName)}`, `Write the action's name without the namespace, for example ${field}: 'loading'; a resource drives actions of its own namespace`);
    const qualified = qualify(namespace, actionName);
    if (!(qualified in declared)) {
      const verbs = Object.keys(declared).filter((name) => name.startsWith(`${namespace}.`)).map((name) => name.slice(namespace.length + 1));
      fail(where, `${field} action "${actionName}" does not exist in "${namespace}"`, `${didYouMean(actionName, verbs)}Declare it in the actions of "${namespace}": ${actionName}: { args: ${describeArgs(expectedArgs)}, run: (store${Object.keys(expectedArgs).length ? ', args' : ''}) => ... }`);
    }
    if (describeArgs(declared[qualified]) !== describeArgs(expectedArgs)) {
      fail(where, `action ${qualified} must declare args ${describeArgs(expectedArgs)} (found ${describeArgs(declared[qualified])})`, `Change the args of '${qualified}' to ${describeArgs(expectedArgs)}`);
    }
  };

  definitions.forEach(({ namespace, definition, index }) => {
    const where = describe(namespace, definition, index);
    checkDefinition(where, namespace, definition);
    requireAction(where, namespace, definition, 'onStart', {});
    requireAction(where, namespace, definition, 'onSuccess', { data: 'json' });
    requireAction(where, namespace, definition, 'onError', { message: 'string' });
    if (definition.onCancel !== undefined) requireAction(where, namespace, definition, 'onCancel', {});
    if (definition.onIdle !== undefined) requireAction(where, namespace, definition, 'onIdle', {});
    if (definition.owns !== undefined) {
      if (!Array.isArray(definition.owns)) fail(where, '"owns" must be a list of state keys', "Write owns: ['list', 'status']");
      const ownKeys = stateKeys.filter((key) => key.startsWith(`${namespace}.`)).map((key) => key.slice(namespace.length + 1));
      for (const key of definition.owns) {
        if (typeof key === 'string' && key.includes('.')) fail(where, `owns key "${key}" is written with a namespace`, `A resource owns state of its own namespace only; write "${key.slice(key.indexOf('.') + 1)}" without it, or move the resource to the namespace that holds "${key}"`);
        if (key in api.derived()[namespace]) fail(where, `owns key "${key}" is a derived value, not a state key`, 'List only state keys in "owns"');
        if (!ownKeys.includes(key)) fail(where, `owns key "${key}" is not a state key of "${namespace}"`, `${didYouMean(key, ownKeys)}State keys of "${namespace}": ${ownKeys.join(', ')}`);
        if (definition.watch.includes(key)) fail(where, `key "${key}" is in both "watch" and "owns"`, `"watch" is the input and "owns" is the output; remove "${key}" from one of them`);
        if (ownerByKey.has(`${namespace}.${key}`)) failOwnedTwice(where, key, ownerByKey.get(`${namespace}.${key}`));
        ownerByKey.set(`${namespace}.${key}`, where);
      }
    }
  });
};

// The keys a resource owns, for api.watch(keys, callback, { owns }): development refuses a write to them from any action that is not
// one of the resource's lifecycle actions, with this message. Undefined for a resource that owns nothing.
export const ownershipOf = (namespace, definition, index) => {
  if (!definition.owns?.length) return undefined;
  const where = describe(namespace, definition, index);
  const lifecycleActions = lifecycleOf(definition).map((name) => qualify(namespace, name));
  return {
    where,
    keys: definition.owns.map((key) => qualify(namespace, key)),
    allowedActions: lifecycleActions,
    message: (key) =>
      `store.set("${key}"): state key "${key}" is owned by ${where} and can only be written by its lifecycle actions (${lifecycleActions.join(', ')}). To change what ${where} loads, write one of its watched keys (${definition.watch.join(', ') || 'none'}) from the action; the resource then loads again and its lifecycle actions update the owned keys`,
  };
};
