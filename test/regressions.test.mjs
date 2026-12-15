// Regressions found in review: each test failed before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findByTag, fireEvent } from './support/dom-shim.mjs';
import { deferred, mountSpec, sleep } from './support/helpers.mjs';
import { select, option, ul, li, input, div, button, state, each, item, act } from '../src/spec.js';
import { definePage } from '../src/pages.js';
import { withHead } from '../src/head.js';
import { serialize } from '../src/server-dom.js';
import { defineElement, expandComponents } from '../src/components.js';
import { windowEvents } from '../src/window-events.js';
import { validate } from '../src/validate.js';
import { stripJavaScript, maskNonCode } from '../build/strip.mjs';


const filter = {
  state: { kind: '' },
  actions: { set: { args: { kind: 'string' }, run: (store, { kind }) => store.set('kind', kind) } },
};

test('an option with an empty value keeps value="" in the page and in server markup, and is the selected one', async () => {
  const { ui, root } = mountSpec({
    namespaces: { filter },
    spec: select({ 'aria-label': 'Kind', value: state('filter.kind') }, option({ value: '' }, 'All'), option({ value: 'a' }, 'A')),
  });
  await ui.settle();
  assert.equal(findByTag(root, 'option')[0].getAttribute('value'), '');
  assert.match(serialize(root), /<option data-id="0\.0" value selected>All<\/option>/);
});

test('a row that leaves with a transition does not make the rows around it jump', async () => {
  const { ui, root } = mountSpec({
    namespaces: {
      box: {
        state: { items: [{ id: 1 }, { id: 2 }, { id: 3 }] },
        actions: { drop: { args: { id: 'number' }, run: (store, { id }) => store.set('items', store.get('items').filter((entry) => entry.id !== id)) } },
      },
    },
    spec: ul({ id: 'list' }, each('box.items', 'id', { tag: 'li', transition: 30, children: [{ item: 'id' }] })),
  });
  await ui.settle();
  ui.dispatch('box.drop', { id: 2 });
  await ui.settle();
  assert.deepEqual(findByTag(root, 'li').map((element) => element.textContent), ['1', '2', '3'], 'the leaving row stays where it was');
  await sleep(60);
  assert.deepEqual(findByTag(root, 'li').map((element) => element.textContent), ['1', '3']);
});

test('watch is not called again for a write that an action rolled back, also when its callback dispatches an action', async () => {
  const { ui } = mountSpec({
    namespaces: {
      q: {
        state: { query: 'a', other: 0, seen: 0 },
        actions: {
          fail: { args: {}, run: (store) => { store.set('query', 'x'); throw new Error('boom'); } },
          bump: { args: {}, run: (store) => store.set('other', store.get('other') + 1) },
          look: { args: {}, run: (store) => store.set('seen', store.get('other')) }, // reads q.other with a tracked read
        },
      },
    },
    spec: div(null, 'x'),
  });
  const calls = [];
  ui.watch(['q.query'], (values) => { calls.push(values['q.query']); ui.dispatch('q.look'); });
  assert.deepEqual(calls, ['a']);
  ui.dispatch('q.fail');
  await ui.settle();
  assert.deepEqual(calls, ['a'], 'the rolled back write called nothing');
  ui.dispatch('q.bump');
  await ui.settle();
  assert.deepEqual(calls, ['a'], 'a key read by an action that the callback dispatches does not call it again');
});

test('windowEvents ignores events while a replay runs', async () => {
  const listeners = {};
  const target = { addEventListener: (type, listener) => (listeners[type] = listener), removeEventListener() {} };
  const { ui } = mountSpec({ namespaces: { filter }, spec: div(null, 'x'), plugins: [windowEvents(target, { resize: ['filter.set', { kind: 'r' }] })] });
  listeners.resize({});
  assert.equal(ui.state().filter.kind, 'r');
  ui.dispatch('filter.set', { kind: '' });
  Object.defineProperty(ui, 'replaying', { value: true });
  listeners.resize({});
  assert.equal(ui.state().filter.kind, '');
});

test('tree() and outline() report the checked state of radio buttons as they do for checkboxes', async () => {
  const { ui } = mountSpec({
    namespaces: { filter },
    spec: div(null, input({ id: 'pick', type: 'radio', 'aria-label': 'Pick', checked: true, on: { change: act('filter.set', { kind: 'r' }) } })),
  });
  await ui.settle();
  assert.equal(ui.tree().find((entry) => entry.id === 'pick').checked, true);
  assert.match(JSON.stringify(ui.outline()), /"checked":true/);
});

test('stripJavaScript and maskNonCode read a / after ++ or -- as division', () => {
  const code = 'let a = 4; let result = a++ / 2 / 1; let b = a-- / 5 / 1;';
  assert.equal(new Function(`${stripJavaScript(code)}\nreturn result;`)(), 2);
  assert.equal(stripJavaScript('let a = 1; let r = a+++ /["]/.source; // x\n'), 'let a = 1; let r = a+++ /["]/.source;\n', 'three signs end in a binary one: the slash starts a regex');
  assert.equal(maskNonCode(code), code, 'nothing of this code is a comment, string or regular expression');
});

test('components: an undefined param and a child passed as params say what to write', () => {
  const Card = defineElement('Card', { params: { title: { type: 'string' } }, spec: div(null, { param: 'title' }) });
  assert.throws(() => Card(div(null, 'x')), /Card\(\{ title: \.\.\. \}, child\)/);
  const Plain = defineElement('Plain', { params: [], spec: div(null, { slot: 'children' }) });
  assert.throws(() => Plain(div(null, 'x')), /Plain\(null, child\)/);
  const problems = (build) => { try { build(); } catch (error) { return error.message; } return ''; };
  const message = problems(() => expandComponents(div(null, Card({ title: undefined })), { Card }));
  assert.match(message, /param title is undefined/);
  assert.doesNotMatch(message, /must be a string/, 'one problem, said once');
});

test('components: a param named like a node key is a param, not a child element', () => {
  const Slotted = defineElement('Slotted', { params: ['slot'], spec: div(null, { param: 'slot' }) });
  assert.doesNotThrow(() => Slotted({ slot: 'x' }));
});

test('data-* and aria-* attribute names are checked, because the server writes them as markup', () => {
  assert.throws(() => div({ 'data-x" onclick="y': 'v' }, 'x'), /needs something after the prefix and no space, quote/);
  assert.throws(() => div({ 'aria-': 'v' }, 'x'), /needs something after the prefix/);
  assert.doesNotThrow(() => div({ 'data-row-id': '1', 'aria-hidden': 'true', 'data-é': 'ok' }, 'x'));
});

test('data-agent-ui-* names are the framework\'s: the builders and the validator refuse them', () => {
  assert.throws(() => div({ 'data-agent-ui-body': '0' }, 'x'), /"data-agent-ui-body" is reserved for the framework.*Use another data-\* name/);
  const problems = validate({ tag: 'div', props: { 'data-agent-ui-head': '0' }, children: 'x' });
  assert.match(problems.join('\n'), /props\.data-agent-ui-head: "data-agent-ui-head" is reserved for the framework/);
  assert.doesNotThrow(() => div({ 'data-agent-ui': 'ok', 'data-agent': 'ok' }, 'x'));
});

test('a row that is removed right after it was added keeps data-transition="leave" and ignores clicks', async () => {
  const { ui, root } = mountSpec({
    namespaces: {
      box: {
        state: { items: [{ id: 1 }], clicks: 0 },
        actions: {
          add: { args: {}, run: (store) => store.set('items', [...store.get('items'), { id: 2 }]) },
          drop: { args: { id: 'number' }, run: (store, { id }) => store.set('items', store.get('items').filter((entry) => entry.id !== id)) },
          click: { args: {}, run: (store) => store.set('clicks', store.get('clicks') + 1) },
        },
      },
    },
    spec: ul({ id: 'list' }, each('box.items', 'id', { tag: 'li', transition: 200, props: { 'aria-label': 'row' }, on: { click: ['box.click', {}] }, children: [{ item: 'id' }] })),
  });
  await ui.settle();
  ui.dispatch('box.add');
  await ui.settle();
  ui.dispatch('box.drop', { id: 2 });
  await ui.settle();
  const leaving = findByTag(root, 'li')[1];
  assert.equal(leaving.getAttribute('data-transition'), 'leave');
  await sleep(80); // longer than the two frames of the enter marker
  assert.equal(leaving.getAttribute('data-transition'), 'leave', 'the enter marker is not removed from a row that is leaving');
  fireEvent(leaving, 'click');
  assert.equal(ui.state().box.clicks, 0, 'a leaving row ignores clicks');
  await sleep(200);
  assert.equal(findByTag(root, 'li').length, 1);
});

test('plugins that is not a list says so instead of throwing a TypeError', () => {
  const head = { title: 'x', description: () => 'd' };
  assert.throws(() => definePage({ head, plugins: withHead }, { path: '/', view: { tag: 'p', id: 'x', children: 'x' } }), (error) => !(error instanceof TypeError) && /plugins/.test(error.message));
});

test('components: a mix of a param and a node key is an unknown param, not a child element', () => {
  const Card = defineElement('Card', { params: { title: { type: 'string' } }, spec: div(null, { param: 'title' }) });
  assert.throws(() => Card({ title: 'x', tag: 'div' }), /has no param tag/);
});

const counter = {
  state: { count: 1, flag: false },
  derive: { double: (get) => get('count') * 2, quad: (get) => get('double') * 2 },
  actions: {
    set: { args: { count: 'number' }, run: (store, { count }) => store.set('count', count) },
    flip: { args: {}, run: (store) => store.set('flag', !store.get('flag')) },
  },
};

test('a watcher of a state key and a derived value of it sees both updated, once per write, however often the derived value was recomputed', async () => {
  const seen = [];
  const { ui } = mountSpec({
    namespaces: { counter },
    spec: div(null, 'x'),
    plugins: [(api) => api.watch(['counter.count', 'counter.quad'], (values) => seen.push({ ...values }))],
  });
  await ui.settle();
  for (const count of [2, 3, 4]) {
    seen.length = 0;
    ui.dispatch('counter.set', { count });
    await ui.settle();
    assert.deepEqual(seen, [{ 'counter.count': count, 'counter.quad': count * 4 }], `after count = ${count}`);
  }
});

test('a derived value that is read while it waits to be recomputed is recomputed first', async () => {
  const log = [];
  const { ui } = mountSpec({
    namespaces: {
      counter: {
        ...counter,
        derive: { ...counter.derive, readBoth: (get) => (log.push([get('count'), get('double')]), get('count') + get('double')) },
      },
    },
    spec: div(null, 'x'),
  });
  await ui.settle();
  log.length = 0;
  ui.dispatch('counter.set', { count: 5 });
  await ui.settle();
  assert.deepEqual(log.every(([count, double]) => double === count * 2), true, JSON.stringify(log));
  assert.equal(ui.derived().counter.readBoth, 15);
});

test('derived values that start to depend on each other after a state change are reported as a loop, and settle() ends', async () => {
  const { ui } = mountSpec({
    namespaces: {
      loop: {
        state: { flag: false },
        derive: { first: (get) => (get('flag') ? get('second') : 0), second: (get) => (get('flag') ? get('first') : 0) },
        actions: { flip: { args: {}, run: (store) => store.set('flag', true) } },
      },
    },
    spec: div(null, 'x'),
  });
  await ui.settle();
  const original = console.error;
  console.error = () => {};
  try {
    ui.dispatch('loop.flip', {});
    await ui.settle();
  } finally {
    console.error = original;
  }
  assert.match(ui.errors.map((error) => error.message ?? String(error)).join('\n'), /cannot depend on itself: loop\.(first -> loop\.second -> loop\.first|second -> loop\.first -> loop\.second)/);
});

test('two derived values that read each other in separate computations do not send a later read into endless recursion', async () => {
  // a read b while x was true; b read a later, once y became true, while a did not change. Each now lists the other as what it read.
  const { ui } = mountSpec({
    namespaces: {
      loop: {
        state: { x: true, y: false, other: 0 },
        derive: {
          a: (get) => (get('x') ? get('b') : 0),
          b: (get) => (get('y') ? get('a') : 0),
          reader: (get) => get('other') + get('a'),
          later: (get) => get('other') * 2,
        },
        actions: {
          setY: { args: {}, run: (store) => store.set('y', true) },
          bump: { args: {}, run: (store) => store.set('other', store.get('other') + 1) },
        },
      },
    },
    spec: div(null, state('loop.reader'), state('loop.later')),
  });
  await ui.settle();
  ui.dispatch('loop.setY', {});
  await ui.settle();
  ui.dispatch('loop.bump', {});
  await ui.settle();
  assert.deepEqual(ui.errors.map((error) => error.message ?? String(error)), []);
  assert.deepEqual(ui.derived().loop, { a: 0, b: 0, reader: 1, later: 2 });
});

const dropBox = {
  state: { items: [{ id: 1 }, { id: 2 }, { id: 3 }] },
  actions: { drop: { args: { id: 'number' }, run: (store, { id }) => store.set('items', store.get('items').filter((entry) => entry.id !== id)) } },
};
const mountDropList = () => mountSpec({ namespaces: { box: dropBox }, spec: ul({ id: 'list' }, each('box.items', 'id', { tag: 'li', transition: 40, children: [{ item: 'id' }] })) });

test('a row that leaves while the log is replayed is gone at once, and a row on its way out is not in tree() or outline()', async () => {
  const { ui, root } = mountDropList();
  await ui.settle();
  ui.dispatch('box.drop', { id: 2 });
  await ui.settle();
  assert.equal(findByTag(root, 'li').length, 3, 'the row is still there while it leaves');
  assert.deepEqual(ui.outline()[0].children.map((row) => row.key), ['1', '3'], 'but the outline shows what the app shows');
  await sleep(80);
  await ui.replay([['box.drop', { id: 1 }]]);
  assert.deepEqual(findByTag(root, 'li').map((element) => element.textContent), ['2', '3'], 'no leave marker is left behind by a replay');
});

test('an event during a replay is ignored', async () => {
  const { ui, root } = mountSpec({
    namespaces: { counter: { state: { count: 0 }, actions: { bump: { args: {}, run: (store) => store.set('count', store.get('count') + 1) } } } },
    spec: button({ id: 'b', on: { click: act('counter.bump', {}) } }, 'bump'),
  });
  await ui.settle();
  const replaying = ui.replay([['counter.bump', {}], ['counter.bump', {}]]);
  fireEvent(findByTag(root, 'button')[0], 'click');
  await replaying;
  assert.equal(ui.state().counter.count, 2, 'only the two logged bumps');
});

test('derived values that flip each other forever are stopped by the round guard, with the closed chain named', async () => {
  const { ui } = mountSpec({
    namespaces: {
      spin: {
        state: { on: false },
        derive: { a: (get) => (get('on') ? !get('b') : false), b: (get) => get('a') },
        actions: { start: { args: {}, run: (store) => store.set('on', true) } },
      },
    },
    spec: div(null, 'x'),
  });
  await ui.settle();
  const original = console.error;
  console.error = () => {};
  try {
    ui.dispatch('spin.start', {});
    await ui.settle(); // ends: without the guard this never returns
  } finally {
    console.error = original;
  }
  assert.match(ui.errors.map((error) => error.message ?? String(error)).join('\n'), /cannot depend on itself: spin\.(a -> spin\.b -> spin\.a|b -> spin\.a -> spin\.b)/);
});

// ---- review of 2026-12 -------------------------------------------------------------------------------------------------------------

test('an SVG animation may not change a URL attribute: the validator names it and the runtime blocks it, also with dev false', async () => {
  const animated = (attributeName) => ({
    tag: 'svg', props: { role: 'img', 'aria-label': 'Logo', viewBox: '0 0 10 10' },
    children: [{ tag: 'a', props: { href: '/home', 'aria-label': 'Home' }, children: [{ tag: 'set', props: { attributeName, to: 'javascript:alert(1)' } }, { tag: 'circle', props: { r: 4 } }] }],
  });
  for (const name of ['href', 'xlink:href', ' HREF ']) {
    const problems = validate(animated(name), { namespaces: {} });
    assert.ok(problems.some((problem) => problem.includes('an animation may not change')), `${name}: ${problems.join('\n')}`);
  }
  assert.deepEqual(validate(animated('fill'), { namespaces: {} }).filter((problem) => problem.includes('attributeName')), []);
  // A literal is refused by the validator at mount; a bound name reaches the runtime, which blocks it in development and in production.
  const bound = { link: { state: { animated: 'href' }, actions: {} } };
  for (const [dev, spec] of [[true, animated({ state: 'link.animated' })], [false, animated({ state: 'link.animated' })]]) {
    const { ui, root } = mountSpec({ namespaces: bound, spec, dev });
    await ui.settle();
    assert.equal(findByTag(root, 'set')[0].getAttribute('attributeName'), null);
    assert.ok(ui.errors.some((message) => message.includes('blocked unsafe URL in attributeName')), `dev ${dev}: ${ui.errors.join('\n')}`);
  }
});

test('a derived value in a diamond never reads an upstream value that is older than the state it reads', async () => {
  const seen = [];
  const { ui } = mountSpec({
    namespaces: {
      shop: {
        state: { items: ['a', 'b'] },
        derive: {
          // listed before what it reads, so its effect subscribes to items first and runs first after a write
          last: (get) => {
            const items = get('items');
            const index = get('lastIndex');
            seen.push([items.length, index]);
            if (items[index] === undefined) throw new Error(`index ${index} of ${items.length} items`);
            return items[index];
          },
          count: (get) => get('items').length,
          lastIndex: (get) => get('count') - 1,
        },
        actions: { drop: { args: {}, run: (store) => store.set('items', store.get('items').slice(0, -1)) } },
      },
    },
    spec: div({ id: 'last' }, state('shop.last')),
  });
  await ui.settle();
  ui.dispatch('shop.drop', {});
  await ui.settle();
  assert.deepEqual(ui.errors, []);
  assert.equal(ui.derived().shop.last, 'a');
  assert.ok(seen.every(([length, index]) => index === length - 1), JSON.stringify(seen));
});

test("a select's value is written again when the option it names arrives after it (a list loaded later)", async () => {
  const { ui, root } = mountSpec({
    namespaces: {
      form: {
        state: { country: 'nl', countries: [] },
        actions: { load: { args: {}, run: (store) => store.set('countries', [{ code: 'de' }, { code: 'nl' }]) } },
      },
    },
    spec: select({ 'aria-label': 'Country', value: state('form.country') }, each('form.countries', 'code', option({ value: item('code') }, item('code')))),
  });
  await ui.settle();
  // What a browser does: a value no option has is not taken, and the select reads its first option (none here) from then on.
  const element = findByTag(root, 'select')[0];
  const optionValues = () => findByTag(element, 'option').map((one) => one.getAttribute('value'));
  let shown = '';
  Object.defineProperty(element, 'value', { get: () => shown, set: (value) => (shown = optionValues().includes(String(value)) ? String(value) : optionValues()[0] ?? '') });
  ui.dispatch('form.load', {});
  await ui.settle();
  assert.equal(element.value, 'nl');
});

test('keys 1 and "1" are the same row (the page and rowState write keys as text): the second is a duplicate', async () => {
  const { ui, root } = mountSpec({
    namespaces: { list: { state: { items: [{ id: 1, label: 'number' }, { id: '1', label: 'text' }] }, actions: {} } },
    spec: ul({ id: 'rows' }, each('list.items', 'id', li(null, item('label')))),
  });
  await ui.settle();
  assert.deepEqual(findByTag(root, 'li').map((row) => row.textContent), ['number']);
  assert.ok(ui.errors.some((message) => message.startsWith('duplicate key 1 ')), ui.errors.join('\n'));
});

test('moving the last row to the top moves one element, and every order still comes out right', async () => {
  const reorder = { args: { order: 'json' }, run: (store, { order }) => store.set('items', order.map((id) => ({ id }))) };
  const { ui, root } = mountSpec({
    namespaces: { list: { state: { items: [1, 2, 3, 4, 5, 6].map((id) => ({ id })) }, actions: { reorder } } },
    spec: ul({ id: 'rows' }, each('list.items', 'id', li(null, item('id')))),
  });
  await ui.settle();
  const list = findByTag(root, 'ul')[0];
  let moves = 0;
  const insertBefore = list.insertBefore.bind(list);
  list.insertBefore = (node, reference) => (moves++, insertBefore(node, reference));
  ui.dispatch('list.reorder', { order: [6, 1, 2, 3, 4, 5] });
  await ui.settle();
  assert.equal(moves, 1);
  for (const order of [[1, 2, 3, 4, 5, 6], [6, 5, 4, 3, 2, 1], [2, 1, 4, 3, 6, 5], [3, 7, 1, 8, 2], [9], []]) {
    ui.dispatch('list.reorder', { order });
    await ui.settle();
    assert.deepEqual(findByTag(root, 'li').map((row) => row.textContent), order.map(String));
  }
});

test('a row leaving when the app is destroyed tells no observer after destroy, a stopped watch is let go of, and replay after destroy does nothing', async () => {
  const removed = [];
  let api;
  const { ui } = mountSpec({
    namespaces: { list: { state: { items: [{ id: 1 }] }, actions: { clear: { args: {}, run: (store) => store.set('items', []) } } } },
    spec: ul({ id: 'rows' }, each('list.items', 'id', { tag: 'li', transition: 20, children: [{ item: 'id' }] })),
    plugins: [(pluginApi) => (api = pluginApi)],
  });
  await ui.settle();
  const unsubscribe = api.observeElements?.({ added: () => {}, removed: (node) => removed.push(node) });
  const stopWatch = ui.watch(['list.items'], () => {});
  stopWatch();
  ui.dispatch('list.clear', {});
  await ui.settle();
  ui.destroy();
  await sleep(40);
  assert.deepEqual(removed, []);
  assert.deepEqual(await ui.replay([['list.clear', {}]]), ui.state());
  unsubscribe?.();
});

test('readHead finds its regions in the markup, not in the text of a script before them that holds the same marker', async () => {
  const { readHead } = await import('../src/head-reader.js');
  const fake = '<!--agent-ui-head:start--><script data-agent-ui-head="0">alert(1)</script><!--agent-ui-head:end-->';
  const text = `<!doctype html><html><head><script>window.template = ${JSON.stringify(fake)};</script><!--agent-ui-head:start-->\n<script data-agent-ui-head="0" type="application/ld+json">{"name":"A"}</script>\n<!--agent-ui-head:end-->\n</head><body></body></html>`;
  assert.deepEqual(readHead(text).tags, [{ tag: 'script', attributes: { type: 'application/ld+json' }, text: '{"name":"A"}' }]);
});

test('the entry script and the stylesheets of a document are read from its markup, never from the text of a script', async () => {
  const { readModuleScript, readStylesheets } = await import('../src/document-markup-reader.js');
  const text = '<head><script>const x = \'<script type="module" src="https://evil.example/x.js"><link rel="stylesheet" href="https://evil.example/x.css">\';</script><link rel="stylesheet" href="/assets/a.css"></head><body><script type="module" src="/assets/a.js"></script></body>';
  assert.equal(readModuleScript(text), '/assets/a.js');
  assert.deepEqual(readStylesheets(text), ['/assets/a.css']);
});

test("route.ready gives ready() the same snapshot as ui.isReady(): route's query and hydrated too", async () => {
  const seen = [];
  const page = definePage({ head: { title: 'T' }, ready: (snapshot) => (seen.push(snapshot.route), snapshot.route.query.tab === 'a') }, { path: '/', view: div(null, 'x') });
  const ui = page.mount({ root: (await import('./support/dom-shim.mjs')).createRoot(), win: { location: { pathname: '/', search: '?tab=a' } }, dev: true });
  await ui.settle();
  assert.equal(ui.derived().route.ready, true);
  assert.equal(ui.isReady(), true);
  assert.ok(seen.every((route) => 'query' in route && 'hydrated' in route && 'params' in route), JSON.stringify(seen));
});

test('a hot swap does not carry route.destination into the new page, and a page that refuses the state starts afresh, not from the loaded document', async () => {
  const { exposeHot } = await import('../src/hot.js');
  const mounted = [];
  const oldEntry = {};
  const startedUi = { state: () => ({ form: { name: 'Ada' } }), destroy() {} };
  const strict = { mount: (environment) => (mounted.push(environment), startedUi) };
  const refusing = { mount: (environment) => { mounted.push(environment); if (Object.keys(environment.initialState).length) throw new Error('unknown key'); return startedUi; } };
  const running = { entry: oldEntry, dev: true, basePath: '', slot: null, shellApp: null, ui: { state: () => ({ route: { params: {}, destination: { href: '/b', count: 1 } }, form: { name: 'Ada' } }), destroy() {} } };
  const previousWindow = globalThis.window;
  globalThis.window = { location: { pathname: '/', search: '' } };
  const getElementById = document.getElementById;
  document.getElementById = () => null;
  const warn = console.warn;
  console.warn = () => {};
  try {
    exposeHot({ entries: new Map([['/a.js', strict], ['/b.js', refusing]]), getCurrent: () => running });
    window.__agentUiHot.swap('/a.js');
    assert.deepEqual(mounted[0].initialState, { route: { params: {} }, form: { name: 'Ada' } });
    window.__agentUiHot.swap('/b.js');
    assert.deepEqual(mounted.at(-1).initialState, {});
    assert.equal(mounted.at(-1).serverRendered, false);
  } finally {
    globalThis.window = previousWindow;
    document.getElementById = getElementById;
    console.warn = warn;
  }
});

test('a derived value named rowState in a namespace with rowState is refused, naming the clash', () => {
  const problems = validate(div(null, 'x'), { namespaces: { pickers: { state: {}, rowState: { open: false }, derive: { rowState: () => 1 }, actions: {} } } });
  assert.ok(problems.some((problem) => problem.includes('derive pickers.rowState: clashes with rowState')), problems.join('\n'));
});

test('a view transition that a newer one interrupted does not take the page name off the slot while the newer one runs', async () => {
  const { viewTransition } = await import('../src/view-transition.js');
  const slot = { style: { viewTransitionName: '' } };
  const transitions = [];
  const win = {
    history: {},
    ViewTransition: Object.assign(function ViewTransition() {}, { prototype: { types: null } }),
    CSSStyleSheet: class { replaceSync() {} },
    document: {
      adoptedStyleSheets: [],
      getElementById: () => slot,
      startViewTransition: ({ update }) => {
        const finished = deferred();
        transitions.push(finished);
        update();
        return { finished, ready: Promise.resolve(), updateCallbackDone: Promise.resolve() };
      },
    },
  };
  let swap;
  viewTransition({ win })({ extendNavigation: (extension) => (swap = extension.swap) });
  await swap(() => {});
  await swap(() => {});
  transitions[0].resolve(); // the first one ends (skipped) while the second runs
  await sleep(1);
  assert.equal(slot.style.viewTransitionName, 'agent-ui-page');
  transitions[1].resolve();
  await sleep(1);
  assert.equal(slot.style.viewTransitionName, '');
});

test('readHead finds a tag whose nonce a host put before the marker, and a description whose content comes first, as soft navigation needs', async () => {
  const { readHead } = await import('../src/head-reader.js');
  const text = '<!doctype html><html><head><META content="About &quot;A&quot;" name="description"><!--agent-ui-head:start-->\n<script nonce="r4nd0m" data-agent-ui-head="0" type="application/ld+json">{"a":1}</script>\n<!--agent-ui-head:end--></HEAD><body></body></html>';
  const head = readHead(text);
  assert.equal(head.description, 'About "A"');
  assert.deepEqual(head.tags, [{ tag: 'script', attributes: { nonce: 'r4nd0m', type: 'application/ld+json' }, text: '{"a":1}' }]);
});

test('state with a "__proto__" namespace or row is data, a state script that is not an object is no state, and the state script id is refused', async () => {
  const { mergeInitialState } = await import('../src/namespaces.js');
  const { readServerState } = await import('../src/hydrate.js');
  const merged = mergeInitialState(JSON.parse('{"__proto__":{"polluted":true},"a":{"x":1}}'));
  assert.equal(Object.getPrototypeOf(merged), Object.prototype);
  assert.equal(merged.polluted, undefined);
  assert.deepEqual(Object.keys(merged), ['__proto__', 'a']);
  for (const text of ['null', '[1]', '"x"']) assert.deepEqual(readServerState({ getElementById: () => ({ textContent: text }) }), {}, text);
  const problems = validate(div({ domId: 'agent-ui-state' }, 'x'), { namespaces: {} });
  assert.ok(problems.some((problem) => problem.includes('the HTML id "agent-ui-state" is the framework\'s')), problems.join('\n'));
  const { ui } = mountSpec({
    namespaces: { rows: { state: {}, rowState: { open: false }, actions: { read: { args: { id: 'string' }, run: (store, { id }) => store.setRow(id, { open: !store.getRow(id).open }) } } } },
    spec: div(null, 'x'),
  });
  ui.dispatch('rows.read', { id: '__proto__' });
  assert.deepEqual(ui.errors, []);
  assert.equal(JSON.stringify(ui.state().rows.rowState), '{"__proto__":{"open":true}}');
});

test('the moves plugin reads every row position before it changes anything, at both ends of a reorder (no layout per row)', async () => {
  const { moves } = await import('../src/moves.js');
  const log = [];
  let handler;
  moves({ onReorder: (callback) => (handler = callback), replaying: false });
  const row = (name, top) => ({
    __transitionMs: 100,
    getBoundingClientRect: () => (log.push(`read ${name}`), { left: 0, top: (top += 10) }),
    __moveAnimation: { cancel: () => log.push(`cancel ${name}`) },
    animate: () => (log.push(`animate ${name}`), { cancel() {} }),
  });
  const after = handler([row('a', 0), row('b', 50)]);
  after();
  const firstWrite = (from) => log.findIndex((entry, index) => index >= from && !entry.startsWith('read'));
  assert.deepEqual(log.slice(0, 2), ['read a', 'read b']);
  assert.deepEqual(log.slice(2, 4), ['cancel a', 'cancel b']);
  assert.deepEqual(log.slice(4, 6), ['read a', 'read b']);
  assert.equal(firstWrite(4), 6);
});

test('review 2026-12, second pass: an option group keeps the select value, a toggle fires on its own element only, an iframe takes no data: page', async () => {
  const spec = await import('../src/spec.js');
  // Options that arrive later inside an optgroup: the select's value is written again, as for options straight in the select.
  const grouped = mountSpec({
    namespaces: { form: { state: { country: 'nl', countries: [] }, actions: { load: { args: {}, run: (store) => store.set('countries', [{ code: 'de' }, { code: 'nl' }]) } } } },
    spec: select({ 'aria-label': 'Country', value: state('form.country') }, spec.optgroup({ label: 'Europe' }, each('form.countries', 'code', option({ value: item('code') }, item('code'))))),
  });
  await grouped.ui.settle();
  const element = findByTag(grouped.root, 'select')[0];
  const optionValues = () => findByTag(element, 'option').map((one) => one.getAttribute('value'));
  let shown = '';
  Object.defineProperty(element, 'value', { get: () => shown, set: (value) => (shown = optionValues().includes(String(value)) ? String(value) : optionValues()[0] ?? '') });
  grouped.ui.dispatch('form.load', {});
  await grouped.ui.settle();
  assert.equal(element.value, 'nl');

  // toggle does not bubble: an inner details opening does not run the outer one's handler (the shim delivers it upwards like a browser's capture would reach the root).
  const nested = mountSpec({
    namespaces: { panel: { state: { outer: false }, actions: { setOuter: { args: { open: 'boolean' }, run: (store, { open }) => store.set('outer', open) } } } },
    spec: spec.details({ id: 'outer', on: { toggle: act('panel.setOuter', { open: spec.event('target.open') }) } }, spec.summary(null, 'Outer'), spec.details({ id: 'inner' }, spec.summary(null, 'Inner'), 'x')),
  });
  await nested.ui.settle();
  const inner = findByTag(nested.root, 'details').find((one) => one.getAttribute('data-id') === 'inner');
  inner.open = true;
  fireEvent(inner, 'toggle');
  await nested.ui.settle();
  assert.deepEqual(nested.ui.log, [], 'the outer handler did not run for the inner details');

  // A data: page in a frame runs its own script: refused for iframe src, literal and bound; an image may still be data.
  assert.match(validate(spec.div(null, { tag: 'iframe', props: { title: 't', src: 'data:text/html,<script>alert(1)</script>' } }), { namespaces: {} }).join('\n'), /unsafe URL/);
  assert.deepEqual(validate(spec.img({ alt: '', src: 'data:image/png;base64,AAAA' }), { namespaces: {} }), []);
  const bound = mountSpec({ namespaces: { frame: { state: { url: 'data:text/html,<script>alert(1)</script>' }, actions: {} } }, spec: spec.iframe({ title: 'Frame', src: state('frame.url') }), dev: false });
  await bound.ui.settle();
  assert.equal(findByTag(bound.root, 'iframe')[0].getAttribute('src'), null);
  assert.ok(bound.ui.errors.some((message) => /AUI0301|unsafe URL in src/.test(message)), bound.ui.errors.join('\n'));
});
