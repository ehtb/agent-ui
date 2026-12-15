// Development server: build (stable names), serve with hot reload, rebuild when sources change. Pages are rendered on the server for the
// URL asked for, the API answers and forms post, as with `agent-ui serve`: a renderer process (cli/dev-renderer.mjs) of the last good build
// answers them, and a new one starts after every build, so an edit is never answered by modules Node imported before it. Files are served
// from the build. When a renderer cannot start (an API module that throws), the error is printed and pages render in the browser until a
// build starts one.
//   agent-ui dev [--config=<file>] [--port=8080] [--host=127.0.0.1]     (project root = current directory)
// The port is --port, otherwise the PORT environment variable, otherwise 8080.
// A failed rebuild prints the error. A build that fails before the output is written leaves the last good one being served; one that fails
// after it (the output directory is rewritten first) leaves the new files, and the page is reloaded by hand.
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { watch } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../build/build.mjs';
import { loadConfig } from '../build/config.mjs';
import { toArray } from '../src/spec-core.js';
import { PAGES_DIRECTORY } from '../build/pages.mjs';
import { createStaticServer } from './static-handler.mjs';
import { hostsFor } from '../server/request.mjs';
import { DEV_NEXT_HEADER, DEV_RENDERER_ENVIRONMENT, DEV_TOKEN_HEADER } from './dev-renderer.mjs';
import { parseOrExit, portOrExit } from './arguments.mjs';
import { createHotReload, versionOutput } from './hot-reload.mjs';
import { isMain } from './is-main.mjs';

const projectRoot = process.cwd();
const frameworkSource = resolve(dirname(fileURLToPath(import.meta.url)), '../src'); // watched too, for framework work
const rendererScript = fileURLToPath(new URL('./dev-renderer.mjs', import.meta.url));

// Starts a renderer of the build that is in the output directory now. Resolves with { port, stop } once it listens, or null when it cannot start
// (it said why, and the reason is printed).
const startRenderer = ({ root, configFile, token }) =>
  new Promise((resolveStarted) => {
    const child = fork(rendererScript, [], { cwd: root, env: { ...process.env, [DEV_RENDERER_ENVIRONMENT]: JSON.stringify({ root, configFile, token }) }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    const stop = () => {
      if (child.connected) child.disconnect();
      child.kill();
    };
    child.once('message', (message) => {
      if (message?.port) return resolveStarted({ port: message.port, stop });
      console.error(`agent-ui dev: pages render in the browser until the next build, because the server renderer did not start: ${message?.error}`);
      stop();
      resolveStarted(null);
    });
    child.once('exit', () => resolveStarted(null)); // ended before it said anything: its error is on stderr already
  });

// Passes a request to the renderer, and its answer to the visitor: true when the renderer answered, false when the request is not the
// renderer's (a file of the build) or there is no renderer. A page the renderer writes gets the hot reload script like a file would.
// Exported for its tests.
export const forwardToRenderer = (renderer, token, request, response, transformHtml) =>
  new Promise((resolveForwarded) => {
    if (!renderer) return resolveForwarded(false);
    let settled = false;
    const settle = (answered) => {
      if (settled) return;
      settled = true;
      resolveForwarded(answered);
    };
    // A renderer that went away (it is being replaced, or it failed) is no answer: before anything was sent, the file or the page rendered
    // in the browser is the next best one; after, the answer cannot be finished and the connection is closed.
    const broken = () => {
      if (!response.headersSent) return settle(false);
      response.destroy();
      settle(true);
    };
    const upstream = httpRequest({ host: '127.0.0.1', port: renderer.port, method: request.method, path: request.url, headers: { ...request.headers, [DEV_TOKEN_HEADER]: token } }, (answer) => {
      answer.on('error', broken);
      answer.on('close', () => !answer.complete && broken());
      if (answer.headers[DEV_NEXT_HEADER]) {
        answer.resume();
        return settle(false);
      }
      const headers = { ...answer.headers };
      const bodyless = request.method === 'HEAD' || answer.statusCode === 204 || answer.statusCode === 304;
      if (bodyless || !/^text\/html\b/i.test(headers['content-type'] ?? '')) {
        response.writeHead(answer.statusCode, headers);
        answer.pipe(response);
        return settle(true);
      }
      const parts = [];
      answer.on('data', (part) => parts.push(part));
      answer.on('end', () => {
        const body = transformHtml(Buffer.concat(parts).toString('utf8'));
        delete headers['transfer-encoding'];
        headers['content-length'] = String(Buffer.byteLength(body));
        response.writeHead(answer.statusCode, headers).end(body);
        settle(true);
      });
    });
    upstream.on('error', broken);
    // A visitor who goes away stops the render they asked for.
    response.on('close', () => !response.writableFinished && upstream.destroy());
    request.pipe(upstream);
  });

// The first folder of the output directory below the project ("./dist" and "dist/site" are both "dist"), as a watcher names a change: the
// build writes there, and a change there must not start another build.
export const outputFolderName = (root, outDir = 'dist') => relative(root, resolve(root, outDir)).split(/[\\/]/)[0];

export const startDev = async ({ root = projectRoot, port = 8080, host = '127.0.0.1', quiet = false, configFile = undefined } = {}) => {
  const config = await loadConfig({ root, file: configFile, mode: { dev: true }, fresh: true });
  const log = (message) => !quiet && console.log(message);
  const hotReload = createHotReload();
  let versioned = null; // what versionOutput says about the last build, to tell the pages what the next one changed
  let server = null; // created after the first build
  let rebuilding = false;
  let again = false;
  let timer = null;
  let pages = config.pages; // the pages of the last good build, most specific URL first: the static handler answers a URL with the shell of its page
  let built = false; // a first build that fails leaves nothing to serve: the dev server stops instead of serving the empty output directory
  let renderer = null; // { port, stop } of the renderer of the last good build, or null
  let stopped = false;
  const token = randomBytes(24).toString('hex'); // what the renderer asks of a request, so it answers this dev server only

  // What is watched: the framework (for work on it), the pages directory of an entries pattern, static files, the
  // configuration, the route folders and the directory of the API module, and, after every build, the directory of every
  // module that build read (so an entries list, an app.js or a routes/ folder anywhere in the project is covered).
  // Changes in the output directory and in node_modules are ignored: the build itself writes there.
  const watchers = new Map(); // directory or file -> watcher
  const recursiveRoots = [];
  const outputName = outputFolderName(root, config.outDir);
  const isIgnored = (filename) => {
    const first = filename ? String(filename).split(/[\\/]/)[0] : '';
    return first === outputName || first === 'node_modules' || first.startsWith('.');
  };
  const onChange = (event, filename) => {
    if (isIgnored(filename)) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 100);
  };
  const watchPath = (path, recursive = false) => {
    const absolute = resolve(root, path);
    if (watchers.has(absolute) || recursiveRoots.some((directory) => absolute.startsWith(`${directory}${sep}`))) return;
    try {
      watchers.set(absolute, watch(absolute, { recursive }, onChange));
      if (recursive) recursiveRoots.push(absolute);
    } catch {
      // the path does not exist (yet): the next build looks again
    }
  };
  const updateWatchers = (currentConfig, manifest) => {
    for (const path of [frameworkSource, PAGES_DIRECTORY, ...toArray(currentConfig.publicDir)].filter(Boolean)) watchPath(path, true);
    watchPath(configFile ?? 'build.config.mjs');
    if (currentConfig.api) watchPath(dirname(currentConfig.api));
    for (const chunk of Object.values(manifest.chunks)) {
      for (const modulePath of chunk.modules) {
        const absolute = resolve(root, modulePath);
        const inside = relative(root, absolute);
        if (!inside.startsWith('..') && !isIgnored(inside)) watchPath(dirname(absolute));
      }
    }
    // Stylesheets are read by the build but are not modules; an imported CSS file can live outside pages/ (ui/, shared/).
    for (const sourceFile of manifest.sources?.files ?? []) {
      if (!sourceFile.endsWith('.css')) continue;
      const absolute = resolve(root, sourceFile);
      const inside = relative(root, absolute);
      if (!inside.startsWith('..') && !isIgnored(inside)) watchPath(dirname(absolute));
    }
  };

  const rebuild = async () => {
    if (stopped) return; // a change that the watchers saw before stop() builds nothing
    if (rebuilding) return void (again = true);
    rebuilding = true;
    try {
      const freshConfig = await loadConfig({ root, file: configFile, mode: { dev: true }, fresh: true });
      // A page folder that cannot be a page stops the rebuild (loadConfig throws); the last good build keeps being served.
      // The browser renders the pages here, from the page shells the build writes.
      const manifest = build({ ...freshConfig, projectRoot: root });
      pages = freshConfig.pages;
      const result = versionOutput({ directory: resolve(root, freshConfig.outDir), manifest, previous: versioned });
      versioned = result.state;
      built = true;
      if (stopped) return;
      updateWatchers(freshConfig, manifest);
      // The renderer of this build, before the pages are told: a page that reloads is rendered from what it reloads for.
      const next = await startRenderer({ root, configFile, token });
      if (stopped) next?.stop();
      else {
        // The renderer before has the modules of the build before: it stops even when this one could not start.
        const previous = renderer;
        renderer = next;
        previous?.stop();
      }
      log(`rebuilt at ${new Date().toLocaleTimeString()}`);
      if (result.message) hotReload.publish(result.message);
    } catch (error) {
      console.error(`rebuild failed: ${error.message}`);
    } finally {
      rebuilding = false;
      if (again && !stopped) {
        again = false;
        rebuild();
      }
    }
  };
  // Ends everything this server started (the watchers, the renderer, the streams and the server), also when it fails to start.
  const stop = () => {
    stopped = true;
    renderer?.stop();
    renderer = null;
    watchers.forEach((watcher) => watcher.close());
    clearTimeout(timer);
    hotReload.close();
    server?.closeAllConnections?.();
    server?.close();
  };
  await rebuild();
  if (!built) {
    stop();
    throw new Error('agent-ui dev: the first build failed, so there is no site to serve. Fix the error above and start it again.');
  }
  // The hot reload stream and script first, then the renderer (pages, the API, forms), then the files of the build; with no renderer, a page
  // URL is answered with the page's shell, which renders in the browser.
  const intercept = async (request, response, pathname) =>
    (await hotReload.intercept(request, response, pathname)) || (await forwardToRenderer(renderer, token, request, response, hotReload.transformHtml));
  try {
    server = createStaticServer(resolve(root, config.outDir), { intercept, transformHtml: hotReload.transformHtml, assetsDir: null, rewrites: () => pages.map((page) => ({ pattern: page.path, page: `${page.name}.html` })), hosts: hostsFor(host), basePath: config.basePath ?? '' });
  } catch (error) {
    stop();
    throw error;
  }
  // A port that is taken (EADDRINUSE) is an error event, not a rejection: without a listener the process dies with a stack and the
  // watchers stay open. The caller gets the cause, and stop() ends everything this server started.
  try {
    await new Promise((resolveListening, rejectListening) => {
      server.once('error', rejectListening);
      server.listen(port, host, () => {
        server.off('error', rejectListening);
        resolveListening();
      });
    });
  } catch (error) {
    stop();
    throw new Error(`agent-ui dev: cannot listen on ${host}:${port}: ${String(error.message).replace(/^listen \w+: /, '')}. Choose another port with --port=<number>`, { cause: error });
  }
  log(`dev server at http://${host}:${server.address().port}${config.basePath ?? ''}/ (hot reload on)`);
  return { server, rebuild, stop };
};

if (isMain(import.meta.url)) {
  const options = parseOrExit(process.argv.slice(2), { config: 'text', port: 'number', host: 'text' }, { command: 'agent-ui dev' });
  try {
    await startDev({ port: portOrExit(options, { command: 'agent-ui dev' }), host: options.host ?? '127.0.0.1', configFile: options.config });
  } catch (error) {
    console.error(error?.message ?? error);
    process.exit(1);
  }
}
