import { module_base_path, module_spec_core, module_ui, module_errors, module_namespaces } from "./agent-ui.e0e85614.js";
const module_hydrate = (() => {
const { withBase } = module_base_path;
const { APP_ELEMENT_ID: appElementId, STATE_ELEMENT_ID, isPlainObject } = module_spec_core;
const APP_ELEMENT_ID = appElementId;
const SHELL_ELEMENT_ID = 'shell';
const readServerState = (doc = document, elementId = STATE_ELEMENT_ID) => {
try {
const element = doc.getElementById(elementId);
const state = element ? JSON.parse(element.textContent) : {};
return isPlainObject(state) ? state : {};
} catch {
return {};
}
};
const browserEnvironment = ({ dev, basePath = '' }) => ({
root: document.getElementById(APP_ELEMENT_ID),
win: window,
fetchFunction: window.fetch && (basePath ? (url, init) => window.fetch(withBase(basePath, url), init) : window.fetch.bind(window)),
basePath,
initialState: readServerState(document),
serverRendered: document.getElementById?.(STATE_ELEMENT_ID) != null,
dev,
isServerRendering: false,
});
return { STATE_ELEMENT_ID, APP_ELEMENT_ID, SHELL_ELEMENT_ID, readServerState, browserEnvironment };
})();
const module_url_pattern_checks = (() => {
const checkUrlPatternText = () => {};
const checkUrlPatternParts = () => {};
return { checkUrlPatternText, checkUrlPatternParts };
})();
const module_url_pattern = (() => {
const { checkUrlPatternParts, checkUrlPatternText } = module_url_pattern_checks;
const SEGMENT_RANK = { literal: 3, param: 2, rest: 1 };
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PARAM_SOURCE = '([^/]+)';
const REST_SOURCE = '([^/]+(?:/[^/]+)*)';
const withoutTrailingSlash = (pathname) => (pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname);
const decodeSegment = (segment) => {
try {
return decodeURIComponent(segment);
} catch {
return null;
}
};
const compileUrlPattern = (pattern) => {
checkUrlPatternText(pattern);
const parts = pattern.split('/').map((part) => {
if (part.startsWith(':')) return { kind: 'param', name: part.slice(1) };
if (part.startsWith('*')) return { kind: 'rest', name: part.slice(1) };
return { kind: 'literal', literal: part };
});
checkUrlPatternParts(pattern, parts);
const source = parts.map((part) => (part.kind === 'literal' ? escapeRegex(part.literal) : part.kind === 'param' ? PARAM_SOURCE : REST_SOURCE)).join('/');
const regex = new RegExp(`^${source}$`);
const parameters = parts.filter((part) => part.kind !== 'literal');
return {
match: (location) => {
const found = typeof location === 'string' ? regex.exec(location) : null;
if (!found) return null;
const params = {};
for (let index = 0; index < parameters.length; index++) {
const { kind, name } = parameters[index];
const decoded = kind === 'rest' ? found[index + 1].split('/').map(decodeSegment) : [decodeSegment(found[index + 1])];
if (decoded.includes(null)) return null;
params[name] = decoded.join('/');
}
return params;
},
build: (params) =>
parts
.map((part) => {
if (part.kind === 'literal') return part.literal;
const value = params[part.name] ?? '';
return part.kind === 'rest' ? String(value).split('/').map(encodeURIComponent).join('/') : encodeURIComponent(value);
})
.join('/'),
paramNames: parameters.map((part) => part.name),
specificity: parts.map((part) => SEGMENT_RANK[part.kind]),
shape: parts.map((part) => (part.kind === 'literal' ? part.literal : part.kind === 'param' ? ':' : '*')).join('/'),
};
};
const sortBySpecificity = (entries, readPattern = (entry) => entry) =>
[...entries].sort((first, second) => {
const left = readPattern(first).specificity;
const right = readPattern(second).specificity;
for (let index = 0; index < Math.min(left.length, right.length); index++) {
if (left[index] !== right[index]) return right[index] - left[index];
}
return left.length - right.length;
});
return { escapeRegex, withoutTrailingSlash, compileUrlPattern, sortBySpecificity };
})();
const module_pages_checks = (() => {
const VIEW_EXPORTS = [];
const checkPage = () => {};
const checkPageExports = () => {};
const checkViewExports = () => {};
const checkPagePlugin = () => {};
const checkInstalledPagePlugin = () => {};
const pagePluginError = (path, index, plugin, error) => error;
return { VIEW_EXPORTS, checkPage, checkPageExports, checkViewExports, checkPagePlugin, checkInstalledPagePlugin, pagePluginError };
})();
const module_hot = (() => {
const exposeHot = () => {};
return { exposeHot };
})();
const module_pages_server = (() => {
const createDocumentDescriber = () => () => undefined;
const createStatusReader = () => () => undefined;
return { createDocumentDescriber, createStatusReader };
})();
const module_pages = (() => {
const { app } = module_ui;
const { browserEnvironment } = module_hydrate;
const { codedError } = module_errors;
const { RESERVED_NAMESPACE, declaredStateKeys, mergeInitialState } = module_namespaces;
const { withoutBase } = module_base_path;
const { compileUrlPattern, withoutTrailingSlash } = module_url_pattern;
const { checkInstalledPagePlugin, checkPage, checkPageExports, checkPagePlugin, checkViewExports, pagePluginError } = module_pages_checks;
const { exposeHot } = module_hot;
const { createDocumentDescriber, createStatusReader } = module_pages_server;
const parseQuery = (search) => Object.fromEntries(new URLSearchParams(search ?? ''));
const omitKey = (object, key) => {
const { [key]: gone, ...rest } = object;
return rest;
};
const keepQueryCurrent = (win) => (api) => {
if (!win?.history?.replaceState || !win?.location) return;
api.watch(['route.query'], () => {
if (api.replaying) return;
const query = api.get('route.query') ?? {};
const params = new URLSearchParams(win.location.search);
for (const key of new Set(params.keys())) {
if (!(key in query)) params.delete(key);
else if (params.getAll(key).at(-1) !== query[key]) params.set(key, query[key]);
}
for (const [key, value] of Object.entries(query)) if (!params.has(key)) params.append(key, value);
const search = params.toString();
const url = `${win.location.pathname}${search ? `?${search}` : ''}${win.location.hash}`;
if (`${win.location.pathname}${win.location.search}${win.location.hash}` !== url) win.history.replaceState(win.history.state, '', url);
});
};
const contentOf = (viewModule, file) => {
checkViewExports(viewModule, file);
return { view: viewModule.view, layout: viewModule.layout, pending: viewModule.pending, shell: viewModule.shell };
};
const pageOf = (pageModule, file) => {
checkPageExports(pageModule, file);
return pageModule.page;
};
const definePage = (page, { path, view, layout, pending, spec, shell: shellContent }) => {
checkPage(page, { path, view, layout, pending, spec, shell: shellContent });
const pattern = compileUrlPattern(path);
const { namespaces: pageNamespaces = {}, plugins: pagePlugins = [] } = page;
const stateKeys = Object.entries(pageNamespaces).flatMap(([namespace, definition]) => declaredStateKeys(definition).map((key) => [namespace, key]));
const readiness = (currentState) => {
if (!page.ready) return undefined;
const answer = page.ready(currentState);
if (typeof answer !== 'boolean') throw codedError('AUI0501', { path, answer });
return answer;
};
const statusOf = createStatusReader({ page, path });
const routeNamespace = {
state: { params: {}, query: {}, hydrated: false, ...page.shell?.route.state },
actions: {
hydrate: { args: {}, run: (store) => store.set('hydrated', true) },
setQuery: { args: { key: 'string', value: 'string' }, run: (store, { key, value }) => store.set('query', { ...store.get('query'), [key]: value }) },
clearQuery: { args: { key: 'string' }, run: (store, { key }) => store.set('query', omitKey(store.get('query'), key)) },
...page.shell?.route.actions,
},
derive: {
ready: (get) => {
const snapshot = { route: Object.fromEntries(Object.keys(routeNamespace.state).map((key) => [key, get(key)])) };
for (const [namespace, key] of stateKeys) (snapshot[namespace] ??= {})[key] = get(`${namespace}.${key}`);
return readiness(snapshot) ?? true;
},
},
};
const namespaces = { [RESERVED_NAMESPACE]: routeNamespace, ...pageNamespaces };
const buildSpec = () => {
const content = pending ? { when: { state: 'route.ready' }, children: view, otherwise: pending } : view;
return layout ? layout(content) : content;
};
const pageSpec = spec !== undefined ? spec : buildSpec();
const describePage = createDocumentDescriber({ page, path });
const keepTitleCurrent = (win) => (api) => {
const writeTitle = (title) => {
if (win?.document && win.document.title !== title) win.document.title = title;
};
if (typeof page.head.title !== 'function') return writeTitle(page.head.title);
api.watch(api.keys(), () => writeTitle(page.head.title(api.state())));
};
const createShell = page.shell ? (environment) => page.shell.createApp(environment, shellContent.view) : undefined;
const installPagePlugin = (plugin, index, environment) => {
checkPagePlugin(path, index, plugin);
let installed;
try {
installed = plugin({ ...environment, page: { path, head: page.head, hasReady: typeof page.ready === 'function' } });
} catch (error) {
throw pagePluginError(path, index, plugin, error);
}
checkInstalledPagePlugin(path, index, plugin, installed);
return installed;
};
let specChecked = false;
const create = (environment) => {
const { root, win, dev, initialState = {}, shell: shellApp, basePath = '' } = environment;
const pathname = win?.location?.pathname === undefined ? path : withoutBase(basePath, win.location.pathname) ?? path;
const params = pattern.match(withoutTrailingSlash(pathname)) ?? {};
const query = parseQuery(win?.location?.search);
const ui = app({
namespaces,
initialState: mergeInitialState(initialState, { [RESERVED_NAMESPACE]: { params, query } }),
spec: pageSpec,
root,
dev,
basePath,
adopt: environment.adopt === true,
debug: environment.debug ?? page.debug,
plugins: [...pagePlugins.map((plugin, index) => installPagePlugin(plugin, index, environment)), keepTitleCurrent(win), keepQueryCurrent(win)],
specChecked: specChecked && !dev && Object.keys(initialState).length === 0,
});
specChecked = true;
if (shellApp && page.shell) {
try {
ui.onDestroy(page.shell.connect(ui, shellApp, win, basePath));
} catch (error) {
ui.destroy();
throw error;
}
}
ui.isReady = () => readiness(ui.state());
ui.getStatus = () => statusOf(ui.state());
return ui;
};
return {
path,
head: page.head,
hasReady: typeof page.ready === 'function',
namespaces,
spec: pageSpec,
create,
mount: (environment) => {
const ui = create(environment);
ui.dispatch('route.hydrate');
return ui;
},
createShell,
shellName: page.shell?.name,
shellContent,
shellNamespaces: page.shell?.namespaces,
describePage,
};
};
const entries = new Map();
let current = null;
const findEntry = (url) => entries.get(url);
const currentPage = () => current;
const startPage = (page, { url, dev, basePath = '', ...options }) => {
const entry = definePage(page, options);
exposeHot({ entries, getCurrent: () => current });
if (url) entries.set(url, entry);
if (current) return entry;
const environment = { ...browserEnvironment({ dev, basePath }) };
environment.adopt = environment.serverRendered;
current = { ...(page.shell ? page.shell.start(entry, environment) : { entry, ui: entry.mount(environment), shellApp: null, slot: environment.root }), dev, basePath };
return entry;
};
return { contentOf, pageOf, definePage, findEntry, currentPage, startPage };
})();
export { module_pages };
