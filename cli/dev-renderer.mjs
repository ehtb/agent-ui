// The renderer of `agent-ui dev`: the render handler (server/ssr-handler.mjs) of one build, in a process of its own. Node keeps an ES module
// once it is imported and cannot be told to forget it, so a renderer inside the dev server would go on answering with the pages and the API
// of the first build. The dev server starts a new renderer after every good build and stops the one before (cli/dev.mjs).
//
// It listens on a free port of this machine and answers only a request that carries the token the dev server gave it (DEV_TOKEN_HEADER): it is
// the dev server's, not a second site. A request that is not the renderer's (a file, a URL that is no page) is answered with an empty 404 that
// says so (DEV_NEXT_HEADER), and the dev server serves it from the build. It tells the dev server { port } when it listens, or { error } when
// it cannot start (an API module that throws), and it ends when the dev server does (the IPC channel closes).
import { createServer } from 'node:http';
import { loadConfig } from '../build/config.mjs';
import { createSsrHandler } from '../server/ssr-handler.mjs';
import { isMain } from './is-main.mjs';

export const DEV_TOKEN_HEADER = 'x-agent-ui-dev-token';
export const DEV_NEXT_HEADER = 'x-agent-ui-dev-next';
export const DEV_RENDERER_ENVIRONMENT = 'AGENT_UI_DEV_RENDERER';

const start = async ({ root, configFile, token }) => {
  const config = await loadConfig({ root, file: configFile, mode: { dev: true }, fresh: true });
  const render = await createSsrHandler({ config, root });
  const server = createServer((request, response) => {
    if (request.headers[DEV_TOKEN_HEADER] !== token) return void response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('forbidden');
    delete request.headers[DEV_TOKEN_HEADER];
    render(request, response, () => response.writeHead(404, { [DEV_NEXT_HEADER]: '1' }).end());
  });
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  return server.address().port;
};

if (isMain(import.meta.url)) {
  process.on('disconnect', () => process.exit(0)); // the dev server stopped, or started the next renderer
  try {
    process.send({ port: await start(JSON.parse(process.env[DEV_RENDERER_ENVIRONMENT])) });
  } catch (error) {
    process.send({ error: error?.message ?? String(error) });
    process.disconnect();
  }
}
