// The element events that do not bubble (toggle, close, cancel), in a real browser (headless Chrome over the DevTools protocol,
// test/support/browser.mjs; the test skips itself where there is none). The shim bubbles every event it fires, so only a browser shows
// that the root really receives them: it listens in the capture phase.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './support/browser.mjs';

const sourceDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const browser = await launchBrowser();
const cleanups = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  await browser?.close();
});
const skip = browser ? false : 'no Chrome found (set CHROME_PATH)';

const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>events</title></head>
<body><div id="app"></div>
<script type="module">
  import { app } from '/src/ui.js';
  import { div, details, summary, dialog, form, button, p, state, act, event } from '/src/spec.js';
  const flag = (name) => ({ args: { open: 'boolean' }, run: (store, { open }) => store.set(name, open) });
  window.__ui = app({
    root: document.getElementById('app'),
    dev: true,
    namespaces: {
      panel: {
        state: { open: false, closed: 0, cancelled: 0 },
        actions: {
          setOpen: flag('open'),
          closed: { args: {}, run: (store) => store.set('closed', store.get('closed') + 1) },
          cancelled: { args: {}, run: (store) => store.set('cancelled', store.get('cancelled') + 1) },
        },
      },
    },
    spec: div(null,
      details({ id: 'more', open: state('panel.open'), on: { toggle: act('panel.setOpen', { open: event('target.open') }) } }, summary({ id: 'more-summary' }, 'More'), p(null, 'Inside')),
      dialog({ id: 'box', domId: 'box', on: { close: act('panel.closed', {}), cancel: act('panel.cancelled', {}, { preventDefault: true }) } },
        form({ method: 'dialog' }, button({ id: 'box-close' }, 'Close')))),
  });
</script></body></html>`;

const serve = async () => {
  const server = createServer((request, response) => {
    if (request.url.startsWith('/src/')) {
      response.setHeader('content-type', 'text/javascript');
      response.end(readFileSync(join(sourceDirectory, request.url.slice('/src/'.length))));
    } else {
      response.setHeader('content-type', 'text/html');
      response.end(page);
    }
  });
  await new Promise((resolveListening) => server.listen(0, '127.0.0.1', resolveListening));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${server.address().port}/`;
};

test('in Chrome a details that the visitor opens, a dialog that closes and Escape on a modal dialog reach their actions', { skip }, async () => {
  const { evaluate, report } = await browser.open(await serve());
  const settle = () => evaluate('window.__ui.settle().then(() => window.__ui.state().panel)');
  assert.deepEqual(await settle(), { open: false, closed: 0, cancelled: 0 });

  await evaluate(`document.querySelector('[data-id="more-summary"]').click(); true`);
  await evaluate('new Promise((done) => setTimeout(done, 50))'); // toggle is sent in a task after the change
  assert.equal((await settle()).open, true, 'opening the details wrote the state');
  await evaluate(`window.__ui.dispatch('panel.setOpen', { open: false })`);
  await evaluate('new Promise((done) => setTimeout(done, 50))');
  assert.equal(await evaluate(`document.querySelector('[data-id="more"]').open`), false, 'the state closes it, and the toggle that follows writes the same value');
  assert.equal((await settle()).open, false);

  await evaluate(`document.getElementById('box').showModal(); true`);
  await evaluate(`document.getElementById('box').dispatchEvent(new Event('cancel', { cancelable: true })); true`);
  assert.equal((await settle()).cancelled, 1, 'cancel reached its action');
  assert.equal(await evaluate(`document.getElementById('box').open`), true, 'and preventDefault keeps the dialog open');
  await evaluate(`document.querySelector('[data-id="box-close"]').click(); true`);
  await evaluate('new Promise((done) => setTimeout(done, 50))');
  assert.equal((await settle()).closed, 1, 'closing the dialog through its form reached the close action');
  assert.deepEqual(report.console.filter((line) => /error/i.test(line)), []);
});
