// Declared async resources: network requests described as data, whose lifecycle goes through logged actions.
//
// A resource belongs to the namespace that declares it (`resources: [...]` next to `state`, `derive` and `actions`), and the
// plugin `resources(fetchFunction, { win })` runs every namespace's resources. Inside a resource, keys and actions of its own
// namespace are written without the prefix and keys of other namespaces with it, exactly as in an action:
//
//   namespaces: { items: { state: { query: '', list: [], status: 'idle', error: '' }, actions: { loading, loaded, failed }, resources: [{
//     watch: ['query', 'filters.category'],      keys the request depends on: own keys plain, other namespaces' keys as "namespace.key"
//     request: (values) => ({ url, method?, headers?, body? }) | null     values has the keys as written: values.query, values['filters.category']; null = nothing to load right now
//     onStart: 'loading',                        action of this namespace with args {}
//     onSuccess: 'loaded',                       action of this namespace with args {data: 'json'}
//     onError: 'failed',                         action of this namespace with args {message: 'string'}
//     onCancel?: 'cancelled',                    optional action with args {}, run when `request` returns null while a request is in flight
//     onIdle?: 'idle',                           optional action with args {}, run when `request` returns null after a request started or settled (after onCancel when one was in flight)
//     owns?: ['list', 'status', 'error'],        optional state keys of this namespace that only the lifecycle actions may write
//     response?: (data) => void,                 optional check of the JSON the request answers, written with the library you like (zod: `Items.parse`): it throws when the data does not fit, and then onError runs with the message instead of onSuccess
//     delayMs?: 200,                             debounce, for search-as-you-type
//     revalidate?: 'never',                      optional: the server already ran this resource and its result is in the state the
//                                                document carries; do not run it again on mount in the browser. A later change to a
//                                                watched key still loads. Requires `owns` (so the server's output is known).
//   }] } }
//
// Why this shape: the network is the only non-deterministic part of an app, and here it is reduced to logged actions
// with plain data. The action log therefore contains the responses, so `replay()` reproduces the exact state without
// touching the network (resources stay quiet while api.replaying is true), and tests drive an app with a fake fetch.
// A failed response with a JSON body {message} reports that message; otherwise "HTTP <status>".
// Only the latest request counts: a slower, older response never overwrites a newer one. Every request gets an
// AbortSignal (`init.signal`), aborted when a newer request replaces it or `request` returns null, so the network work
// stops too; the aborted request's rejection is never reported. A fetchFunction that ignores `signal` still works.

import { markPagePlugin } from './spec-core.js';
import { codedError } from './errors.js';
import { checkResources, ownershipOf } from './resources-checks.js';

// What `request` answered, checked when it answers, in production too: the answer depends on the state, so development may never see the
// case that breaks, and a production build reports it as AUI0402 with small details instead of loading nothing or fetching "undefined".
// The allowed keys are named again in the sentence of AUI0402 (src/error-messages.js), which a production build does not carry.
const REQUEST_KEYS = ['url', 'method', 'headers', 'body'];
const shortJson = (value) => (value === undefined ? 'undefined' : String(JSON.stringify(value)).slice(0, 80));
const checkRequest = (namespace, definition, index, request) => {
  const resource = { namespace, resource: index + 1, ...(typeof definition.onStart === 'string' && { onStart: definition.onStart }) };
  if (typeof request !== 'object' || Array.isArray(request)) throw codedError('AUI0402', { ...resource, problem: 'not-a-request', got: shortJson(request) });
  if (typeof request.url !== 'string' || !request.url) throw codedError('AUI0402', { ...resource, problem: 'no-url', got: shortJson(request.url) });
  const unknown = Object.keys(request).find((key) => !REQUEST_KEYS.includes(key));
  if (unknown !== undefined) throw codedError('AUI0402', { ...resource, problem: 'unknown-key', key: unknown });
};

// The plugin as a page lists it (`plugins: [withResources]`, src/pages.js): a page that imports it is the page that gets the
// resources code, and a page without resources downloads none of it.
export const withResources = markPagePlugin(function withResources({ fetchFunction, win, serverRendered = false }) {
  return resources(fetchFunction, { win, serverRendered });
});

// `serverRendered` is true when the app started from state a server wrote into the document (src/hydrate.js): a resource with
// `revalidate: 'never'` then trusts that state instead of loading it a second time on mount.
export const resources = (fetchFunction, { win = globalThis, serverRendered = false } = {}) => (api) => {
  api.claim('resources');
  const qualify = (namespace, name) => (name.includes('.') ? name : `${namespace}.${name}`);
  const definitionsByNamespace = Object.entries(api.namespaces()).flatMap(([namespace, declaration]) => (declaration.resources ?? []).map((definition, index) => ({ namespace, definition, index })));
  // Every mistake in a declaration is found at install, not at the first request (src/resources-checks.js, left out of production builds).
  checkResources(api, fetchFunction, definitionsByNamespace);

  definitionsByNamespace.forEach(({ namespace, definition, index }) => {
    // The keys only its lifecycle actions may write, which development refuses from any other action (src/ui.js); none in production.
    const owns = ownershipOf(namespace, definition, index);
    const dispatchLifecycle = (field, args) => api.dispatch(qualify(namespace, definition[field]), args);

    let latestRequestId = 0;
    let timer = null;
    let controller = null; // of the request in flight; null when nothing is in flight
    let active = false; // true once a request has started and until a null request resets it
    let replacedInFlight = false; // a request in flight was cancelled for the debounced one that waits (delayMs); onCancel is owed if it never starts
    let firstRun = true; // the watch calls once at install: that is the load a server render may already have done

    const load = (request) => {
      if (api.replaying) return; // a timer that ends during a replay asks for nothing: the log already holds the responses
      const requestId = ++latestRequestId;
      const isCurrent = () => requestId === latestRequestId;
      controller?.abort(); // a newer request replaces the one in flight
      replacedInFlight = false;
      const ownController = new AbortController();
      controller = ownController;
      active = true;
      // A settled request is no longer in flight: a later null has nothing to cancel, only to reset via onIdle.
      const settle = () => {
        if (controller === ownController) controller = null;
      };
      dispatchLifecycle('onStart', {});
      const hasBody = request.body !== undefined;
      let answer;
      try {
        answer = fetchFunction(request.url, {
          method: request.method ?? 'GET',
          headers: hasBody ? { 'content-type': 'application/json', ...request.headers } : request.headers,
          body: hasBody ? JSON.stringify(request.body) : undefined,
          signal: ownController.signal,
        });
      } catch (error) {
        answer = Promise.reject(error); // a fetchFunction that throws before it returns a promise is a failed request, like one that rejects
      }
      Promise.resolve(answer)
        .then(async (response) => {
          if (!response.ok) {
            // Servers often explain a refusal ({"message": "..."}); use it, else the bare status.
            let message = `HTTP ${response.status}`;
            try {
              const body = await response.json();
              if (typeof body?.message === 'string' && body.message) message = body.message;
            } catch {
              // no JSON body: keep the status message
            }
            throw new Error(message);
          }
          // 204 and 205 carry no body by definition: the data is null, not a JSON error.
          return response.status === 204 || response.status === 205 ? null : response.json();
        })
        .then((data) => {
          // A response that arrives while the app replays its log is not part of that log: it would be dispatched twice.
          if (isCurrent() && !api.replaying) {
            settle();
            // A response that does not fit goes to onError, so the page shows a failure instead of data it cannot use.
            let misfit = null;
            try {
              definition.response?.(data);
            } catch (error) {
              misfit = `the response from ${request.url} does not fit: ${String(error?.message ?? error)}`;
            }
            if (misfit) dispatchLifecycle('onError', { message: misfit });
            else dispatchLifecycle('onSuccess', { data });
          }
        })
        .catch((error) => {
          if (isCurrent() && !api.replaying) {
            settle();
            dispatchLifecycle('onError', { message: String(error?.message ?? error) });
          }
        });
    };

    // A replay starts: what is in flight or waiting must not arrive on top of the replayed state, whether or not a watched key changes.
    api.onReplay(() => {
      latestRequestId++;
      if (timer !== null) win.clearTimeout(timer);
      timer = null;
      replacedInFlight = false; // the debounce that owed an onCancel is gone with its timer
      controller?.abort();
      controller = null;
    });

    // A destroyed app (a page that was replaced) lets go of its timer and its request in flight: nothing it asked for may arrive late.
    api.onDestroy(() => {
      latestRequestId++;
      if (timer !== null) win.clearTimeout(timer);
      timer = null;
      replacedInFlight = false;
      controller?.abort();
      controller = null;
    });

    api.watch(
      definition.watch.map((key) => qualify(namespace, key)),
      (qualifiedValues) => {
        const isFirstRun = firstRun;
        firstRun = false;
        if (api.replaying) return;
        // The server already ran this resource and wrote its output into the state the document carries. Trust it on mount;
        // a later change to a watched key is a real request and loads as usual.
        if (isFirstRun && definition.revalidate === 'never' && serverRendered) {
          active = true; // its output is in the state: a later null request makes it idle (onIdle), as one the browser loaded would be
          return;
        }
        // The request reads its values under the names it wrote in `watch`.
        const request = definition.request(Object.fromEntries(definition.watch.map((key) => [key, qualifiedValues[qualify(namespace, key)]])));
        if (request !== null) checkRequest(namespace, definition, index, request); // null is "nothing to load"; 0, '', false and undefined are mistakes
        // A debounced request (delayMs) that has not started yet, and took the place of one that was in flight: that one was cancelled.
        const waiting = timer !== null && replacedInFlight;
        if (timer !== null) win.clearTimeout(timer);
        timer = null;
        if (!request) {
          latestRequestId++; // cancels whatever is in flight
          if (controller || waiting) {
            controller?.abort();
            controller = null;
            if (definition.onCancel) dispatchLifecycle('onCancel', {});
            if (definition.onIdle) dispatchLifecycle('onIdle', {});
          } else if (active && definition.onIdle) {
            dispatchLifecycle('onIdle', {});
          }
          active = false;
          replacedInFlight = false;
          return;
        }
        if (definition.delayMs) {
          // The answer to an older request must not show while the newer one waits for its debounce.
          latestRequestId++;
          replacedInFlight = replacedInFlight || controller !== null;
          controller?.abort();
          controller = null;
          timer = win.setTimeout(() => load(request), definition.delayMs);
        } else load(request);
      },
      { owns },
    );
  });
};
