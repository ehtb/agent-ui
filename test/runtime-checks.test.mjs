// The development checks of the runtime (src/runtime-checks.js) are replaced by a stub in production builds, but the real module can also be
// in a production build (`--validator=include`), and an app can be made with `dev: false` while it is. These tests run the same scenarios both
// ways, and keep the stub and the module in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findElements } from './support/dom-shim.mjs';
import { mountSpec } from './support/helpers.mjs';
import * as checks from '../src/runtime-checks.js';
import * as stub from '../build/stubs/runtime-checks-omitted.js';

const { div, ul, li, state, each, when } = await import('../src/spec.js');

const quietly = async (run) => {
  const original = console.error;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = original;
  }
};
const rowCount = (root) => findElements(root, (element) => element.localName === 'li').length;
const sections = (ids) => ids.map((id) => ({ id }));
const page = (ids) => ({
  page: {
    state: { open: false, sections: sections(ids) },
    actions: {
      show: { args: {}, run: (store) => store.set('open', true) },
      setSections: { args: { ids: 'json' }, run: (store, { ids: next }) => store.set('sections', sections(next)) },
    },
  },
});
const shown = ul(null, each('page.sections', 'id', li(null, 'row')));

for (const dev of [true, false]) {
  test(`dev: ${dev}: a list with unique keys renders, in view and in a branch that opens later`, async () => {
    await quietly(async () => {
      const { ui, root } = mountSpec({ namespaces: page(['a', 'b']), spec: div(null, shown, when(state('page.open'), ul(null, each('page.sections', 'id', li(null, 'again'))))), dev });
      await ui.settle();
      assert.equal(rowCount(root), 2);
      ui.dispatch('page.show');
      await ui.settle();
      assert.equal(rowCount(root), 4);
      assert.deepEqual(ui.errors, []);
    });
  });

  test(`dev: ${dev}: a duplicate key keeps the first item, skips the later one and is reported once the list renders`, async () => {
    await quietly(async () => {
      const { ui, root } = mountSpec({ namespaces: page(['a', 'a', 'b']), spec: div(null, shown), dev });
      await ui.settle();
      assert.equal(rowCount(root), 2);
      assert.equal(ui.errors.length, 1);
      assert.match(ui.errors[0], /^duplicate key a in 0\.0\.0 /);
    });
  });

  test(`dev: ${dev}: a duplicate in a branch is reported when the branch opens${dev ? ', and already found at mount' : ''}, never twice`, async () => {
    await quietly(async () => {
      const { ui } = mountSpec({ namespaces: page(['a', 'a']), spec: div(null, when(state('page.open'), shown)), dev });
      await ui.settle();
      assert.equal(ui.errors.length, dev ? 1 : 0);
      ui.dispatch('page.show');
      await ui.settle();
      assert.equal(ui.errors.length, 1);
      ui.dispatch('page.setSections', { ids: ['a', 'b'] });
      ui.dispatch('page.setSections', { ids: ['c', 'c'] });
      await ui.settle();
      assert.equal(ui.errors.length, 2);
    });
  });
}

for (const dev of [true, false]) {
  test(`dev: ${dev}: a page that takes over server markup reports a difference once, and the markup that matches is taken over without a word`, async () => {
    const { parseHtml, createRoot, mutations } = await import('./support/dom-shim.mjs');
    const { createServerDocument, serialize } = await import('../src/server-dom.js');
    const { app } = await import('../src/ui.js');
    const specification = div(null, when(state('page.open'), ul(null, li(null, 'open')), ul(null, li(null, 'closed'))));
    const markupFor = async (open) => {
      const serverRoot = createServerDocument().createElement('div');
      const server = app({ namespaces: page([]), spec: specification, initialState: { page: { open } }, root: serverRoot, dev });
      await server.settle();
      const html = serialize(serverRoot);
      server.destroy();
      return html;
    };
    await quietly(async () => {
      const root = parseHtml(await markupFor(true), createRoot());
      const same = app({ namespaces: page([]), spec: specification, initialState: { page: { open: true } }, root, dev, adopt: true });
      await same.settle();
      assert.deepEqual(same.errors, [], 'the markup the server wrote is taken over without a word');
      same.destroy();

      const differing = parseHtml(await markupFor(true), createRoot());
      const reports = [];
      const writes = mutations.count;
      const ui = app({ namespaces: page([]), spec: specification, initialState: { page: { open: false } }, root: differing, dev, adopt: true, plugins: [(api) => api.onError((report) => reports.push(report))] });
      await ui.settle();
      assert.ok(mutations.count > writes, 'the nodes that differ were made again');
      assert.equal(findElements(differing, (element) => element.localName === 'li')[0].textContent, 'closed');
      assert.equal(reports.length, 1);
      assert.equal(reports[0].code, 'AUI0305');
      assert.deepEqual(Object.keys(reports[0].details).sort(), ['created', 'first', 'insideId', 'kind', 'removed']);
      assert.equal(reports[0].details.kind, 'element');
      assert.equal(reports[0].details.insideId, '0', 'the element the first difference is inside, kept in production too');
      // The real module words the difference in both modes (a production build swaps it for the stub, which answers null: the next test).
      assert.match(reports[0].message, /^the first render differs from the markup the server wrote: \d+ nodes? made again, \d+ removed\. First difference: expected <ul data-id="0\.0\.otherwise\.0"> in <div data-id="0">, found <ul data-id="0\.0\.when\.0">\./);
    });
  });
}

// The checks moved out of the runtime and its plugins (app options, plugins, freezing, resources, shell plugins, page plugins, URL patterns):
// the real module checks in both modes, and what follows a check works the same with the stub.
const resourceNamespaces = (resource = {}) => ({
  box: {
    state: { query: 'a', data: null, status: 'idle', error: '' },
    actions: {
      setQuery: { args: { query: 'string' }, run: (store, { query }) => store.set('query', query) },
      loading: { args: {}, run: (store) => store.set('status', 'loading') },
      loaded: { args: { data: 'json' }, run: (store, { data }) => (store.set('data', data), store.set('status', 'done')) },
      failed: { args: { message: 'string' }, run: (store, { message }) => store.set('error', message) },
      tamper: { args: {}, run: (store) => store.set('data', 'written by hand') },
    },
    resources: [{ watch: ['query'], request: ({ query }) => ({ url: `/items?q=${query}` }), onStart: 'loading', onSuccess: 'loaded', onError: 'failed', owns: ['data', 'status'], ...resource }],
  },
});

for (const dev of [true, false]) {
  test(`dev: ${dev}: app() refuses an unknown option and a plugin that is not a function, and freezes state only in development`, async () => {
    const { app } = await import('../src/ui.js');
    const { createRoot } = await import('./support/dom-shim.mjs');
    assert.throws(() => app({ spec: div(null, 'x'), root: createRoot(), dev, plugin: [] }), /^Error: app: unknown option "plugin"\. Did you mean "plugins"\?/);
    assert.throws(() => app({ spec: div(null, 'x'), root: createRoot(), dev, plugins: ['follow'] }), /^Error: app: plugins\[0\] is string, not a function/);
    const ui = app({ namespaces: { box: { state: { items: [{ id: 1 }] }, actions: {} } }, spec: div(null, 'x'), root: createRoot(), dev });
    assert.equal(Object.isFrozen(ui.state().box.items[0]), dev);
    ui.destroy();
  });

  test(`dev: ${dev}: resources refuses a mistake at install, loads a correct resource, and only development refuses a write to an owned key`, async () => {
    const { resources } = await import('../src/resources.js');
    const { createFakeFetch, flushAsync } = await import('./support/helpers.mjs');
    const fetchFunction = createFakeFetch((url) => ({ url }));
    assert.throws(() => mountSpec({ namespaces: resourceNamespaces({ watsh: [] }), spec: div(null, 'x'), plugins: [resources(fetchFunction)], dev }), /namespace "box" resource #1 \(box\.loading\): unknown key "watsh"\. Did you mean "watch"\?/);
    await quietly(async () => {
      const { ui } = mountSpec({ namespaces: resourceNamespaces(), spec: div(null, 'x'), plugins: [resources(fetchFunction)], dev });
      await flushAsync(ui);
      assert.deepEqual(ui.state().box.data, { url: '/items?q=a' });
      const refused = ui.dispatch('box.tamper');
      if (dev) assert.match(refused, /state key "data" is owned by namespace "box" resource #1 \(box\.loading\)/);
      else assert.equal(refused, undefined);
      assert.deepEqual(ui.state().box.data, dev ? { url: '/items?q=a' } : 'written by hand');
    });
  });

  test(`dev: ${dev}: a resource whose request answers something that is not a request is refused with the resource`, async () => {
    const { resources } = await import('../src/resources.js');
    const { createFakeFetch } = await import('./support/helpers.mjs');
    const namespaces = resourceNamespaces({ request: () => ({ url: '/items', query: 'a' }) });
    assert.throws(() => mountSpec({ namespaces, spec: div(null, 'x'), plugins: [resources(createFakeFetch(() => ({})))], dev }), /^Error: namespace "box" resource #1 \(box\.loading\): request\(\) returned the unknown key "query"\. Did you mean "url"\?/);
  });
}

for (const dev of [true, false]) {
  test(`dev: ${dev}: a request() that answers undefined after a state change is AUI0402 with the resource, not a load that silently never happens`, async () => {
    const { resources } = await import('../src/resources.js');
    const { createFakeFetch, flushAsync } = await import('./support/helpers.mjs');
    const fetchFunction = createFakeFetch((url) => ({ url }));
    const reports = [];
    await quietly(async () => {
      const namespaces = resourceNamespaces({ request: ({ query }) => (query === 'forgot' ? undefined : { url: `/items?q=${query}` }) });
      const { ui } = mountSpec({ namespaces, spec: div(null, 'x'), plugins: [resources(fetchFunction), (api) => api.onError((report) => reports.push(report))], dev });
      await flushAsync(ui);
      ui.dispatch('box.setQuery', { query: 'forgot' });
      await flushAsync(ui);
    });
    const report = reports.find(({ code }) => code === 'AUI0402');
    assert.ok(report, `AUI0402 is reported, got ${JSON.stringify(reports.map(({ code }) => code))}`);
    assert.deepEqual(report.details, { namespace: 'box', resource: 1, onStart: 'loading', problem: 'not-a-request', got: 'undefined' });
    assert.match(report.message, /^namespace "box" resource #1 \(box\.loading\): request\(\) returned undefined\. Return \{ url, method\?, headers\?, body\? \}, or null/);
    assert.equal(fetchFunction.calls.length, 1, 'only the first, correct request was fetched');
  });
}

test('a production build keeps the check of what request() answers (AUI0402) and leaves out the install checks of resources; its message decodes to the sentence', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { build } = await import('../build/build.mjs');
  const { loadConfig } = await import('../build/config.mjs');
  const { copyFixture } = await import('./copy-fixture.mjs');
  const project = copyFixture('shell-site');
  try {
    const { chunks } = build({ ...(await loadConfig({ root: project.root })), projectRoot: project.root, outDir: 'dist' });
    const [name, chunk] = Object.entries(chunks).find(([, entry]) => entry.modules.some((module) => module.endsWith('src/resources.js')));
    const text = readFileSync(join(project.root, 'dist', chunk.javascript), 'utf8');
    assert.match(text, /AUI0402/, `${name} checks what request() answers`);
    assert.doesNotMatch(text, /is not a state key or derived value/, `${name} holds no install check of resources`);
  } finally {
    project.cleanup();
  }
  const { decodeError } = await import('../src/error-messages.js');
  assert.match(decodeError('AUI0402 {"namespace":"box","resource":2,"problem":"no-url","got":"undefined"}').text, /^namespace "box" resource #2: request\(\) returned no "url" \(got undefined\)\. Return \{ url: "\/api\/items" \}/);
  assert.match(decodeError('AUI0402 {"namespace":"box","resource":1,"onStart":"loading","problem":"unknown-key","key":"bodu"}').text, /^namespace "box" resource #1 \(box\.loading\): request\(\) returned the unknown key "bodu"\. Did you mean "body"\? Allowed keys: url, method, headers, body/);
});

test('the checks of shell plugins, page plugins and URL patterns throw from the real module; their stubs do nothing, and a page plugin error is given back as thrown', async () => {
  const shellChecks = await import('../src/shell-checks.js');
  const shellStub = await import('../build/stubs/shell-checks-omitted.js');
  assert.throws(() => shellChecks.checkPrefetchOptions({ maxAge: 10 }), /^Error: withPrefetch\(\.\.\.\): maxAge is 10, not a whole number of milliseconds from 1000 to 600000/);
  assert.throws(() => shellChecks.checkExtendsNavigation({}, 'withViewTransition'), /List withNavigation before withViewTransition in the plugins of defineShell: plugins: \[withNavigation, withViewTransition\]/);
  assert.throws(() => shellChecks.checkNavigationExtension({ swap: 1 }), /^Error: extendNavigation: swap is number, not a function/);
  assert.equal(shellStub.checkPrefetchOptions({ maxAge: 10 }), undefined);

  const pageChecks = await import('../src/pages-checks.js');
  const pageStub = await import('../build/stubs/pages-checks-omitted.js');
  const thrown = new Error('boom');
  const wrapped = pageChecks.pagePluginError('/', 0, function withThing() {}, thrown);
  assert.match(wrapped.message, /^page "\/": plugins\[0\] \("withThing"\) threw boom\. A page lists plugin factories/);
  assert.equal(wrapped.cause, thrown);
  assert.equal(pageStub.pagePluginError('/', 0, null, thrown), thrown);

  const { compileUrlPattern } = await import('../src/url-pattern.js');
  assert.throws(() => compileUrlPattern('/docs/*rest/more'), /"\*rest" must be the last segment/);
  const patternStub = await import('../build/stubs/url-pattern-checks-omitted.js');
  assert.equal(patternStub.checkUrlPatternParts('/docs/*rest/more', [{ kind: 'rest', name: 'rest' }, { kind: 'literal', literal: 'more' }]), undefined);

  const resourceStub = await import('../build/stubs/resources-checks-omitted.js');
  assert.equal(resourceStub.ownershipOf('box', { owns: ['data'] }, 0), undefined, 'production keeps no record of owned keys: only development refuses a write to them');
  const runtimeStub = await import('../build/stubs/runtime-checks-omitted.js');
  const value = { items: [] };
  assert.equal(runtimeStub.freezeDeep(value), value);
  assert.equal(Object.isFrozen(value), false);
});

test('a production build reports the counts and the place of the first difference as a code with details, and decodeError turns them back into the sentence', async () => {
  const { decodeError } = await import('../src/error-messages.js');
  const production = 'AUI0305 {"created":4,"removed":2,"first":null,"kind":"element","insideId":"0.3"}';
  assert.match(decodeError(production).text, /^the first render differs from the markup the server wrote: 4 nodes made again, 2 removed\. First difference: an element the server did not write, inside the element with data-id "0\.3"\. The page works, but those nodes were not taken over: the browser renders from the state the document carries/);
  assert.match(decodeError('AUI0305 {"created":0,"removed":1,"first":null,"kind":"extra","insideId":null}').text, /1 removed\. First difference: a node the server wrote that the render does not make, at the root\./);
  assert.match(decodeError(production).text, /`agent-ui check` reports the last three, but it renders without data and without a visitor.*`renderFirstPass` of its `browserState`/);
  assert.match(decodeError('AUI0305 {"created":1,"removed":0,"first":null}').text, /: 1 node made again, 0 removed\. The page works/);
  assert.match(decodeError('AUI0305 {"created":0,"removed":0,"first":"boom","restarted":true}').text, /could not be taken over \(boom\), so the page was rendered again from nothing/);
});

test('the stub that production builds use exports exactly what the module does, and does nothing', () => {
  assert.deepEqual(Object.keys(stub).sort(), Object.keys(checks).sort());
  assert.equal(stub.consumeCheckedListProblem(new Map([['0|AUI0303|a|0|1', 1]]), 'AUI0303', { path: '0', value: 'a', first: 0, second: 1 }), false);
  assert.equal(stub.checkEachKeys(), undefined);
});

test('the module can be given nothing for the record of a list that dev: false does not keep', () => {
  assert.equal(checks.consumeCheckedListProblem(null, 'AUI0303', { path: '0', value: 'a', first: 0, second: 1 }), false);
  assert.equal(checks.forgetCheckedListProblems(null, '0'), undefined);
  assert.equal(checks.checkEachKeys({}, () => [], new Set(), null, () => assert.fail('nothing is reported')), undefined);
});

// Rule 13: every stub of build/stubs/ exports the names of the module it replaces, or an import that works in development breaks in a production build.
const STUBS = {
  'error-messages': 'error-messages-omitted',
  hot: 'hot-omitted',
  'pages-checks': 'pages-checks-omitted',
  'pages-server': 'pages-server-omitted',
  performance: 'performance-omitted',
  'resources-checks': 'resources-checks-omitted',
  'runtime-checks': 'runtime-checks-omitted',
  'shell-checks': 'shell-checks-omitted',
  'spec-checks': 'spec-checks-omitted',
  'sync-apps-checks': 'sync-apps-checks-omitted',
  'url-pattern-checks': 'url-pattern-checks-omitted',
  validate: 'validate-omitted',
  'window-events-checks': 'window-events-checks-omitted',
};
for (const [source, replacement] of Object.entries(STUBS)) {
  test(`build/stubs/${replacement}.js exports exactly the names of src/${source}.js`, async () => {
    const real = await import(`../src/${source}.js`);
    const stubbed = await import(`../build/stubs/${replacement}.js`);
    assert.deepEqual(Object.keys(stubbed).sort(), Object.keys(real).sort());
  });
}

test('every file in build/stubs/ is listed above, so a new stub is held to the same rule', async () => {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../build/stubs/', import.meta.url)).map((file) => file.replace(/\.js$/, ''));
  assert.deepEqual(files.sort(), Object.values(STUBS).sort());
});

test('decodeError refuses an error that is not one of ours, and reads the code and details of a production error; the production stub decodes nothing', async () => {
  const real = await import('../src/error-messages.js');
  const stubbed = await import('../build/stubs/error-messages-omitted.js');
  const notOurs = Object.assign(new Error('no such file'), { code: 'ENOENT' });
  assert.equal(real.decodeError(notOurs), null);
  const decoded = real.decodeError('AUI0103 {"operation":"get","key":"a.b"}');
  assert.equal(decoded.code, 'AUI0103');
  assert.deepEqual(decoded.details, { operation: 'get', key: 'a.b' });
  assert.equal(stubbed.decodeError('AUI0103 {"key":"a"}'), null, 'a production build carries no prose: decode with the real module');
});
