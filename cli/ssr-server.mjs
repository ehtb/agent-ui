// A development and test server for rendered pages: the render handler (server/ssr-handler.mjs) in front of the static server of
// this folder, which serves the built files. For `agent-ui serve` and the end to end tests of the examples. A real deployment mounts
// createSsrHandler in the host's own server and lets the host serve the files.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { createSsrHandler } from '../server/ssr-handler.mjs';
import { createStaticHandler } from './static-handler.mjs';

export const createSsrServer = async (options = {}) => {
  const render = await createSsrHandler(options);
  const { config, root = process.cwd(), outDir = config.outDir ?? 'dist' } = options;
  const outputDirectory = resolve(root, outDir);
  // The page templates are the renderer's: sent as files they would show a page without its state and without its status (a 401, a 404).
  // manifest.json describes the build for the tools, not for visitors.
  // Compared in lower case: on a disk that ignores case (macOS, Windows) /MANIFEST.JSON is the same file.
  const notFiles = new Set(['/manifest.json', ...(config.pages ?? []).map((page) => `/${page.name}.html`)].map((path) => path.toLowerCase()));
  const files = createStaticHandler(outputDirectory, { assetsDir: config.assetsDir ?? 'assets', onError: options.onError, hosts: options.hosts, basePath: config.basePath ?? '', hidden: (urlPath) => notFiles.has(urlPath.toLowerCase()) });
  return createServer((request, response) => render(request, response, () => files(request, response)));
};
