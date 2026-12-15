import { module_spec_core, module_errors } from "./agent-ui.e0e85614.js";
const module_resources_checks = (() => {
const checkResources = () => {};
const ownershipOf = () => undefined;
return { checkResources, ownershipOf };
})();
const module_resources = (() => {
const { markPagePlugin } = module_spec_core;
const { codedError } = module_errors;
const { checkResources, ownershipOf } = module_resources_checks;
const REQUEST_KEYS = ['url', 'method', 'headers', 'body'];
const shortJson = (value) => (value === undefined ? 'undefined' : String(JSON.stringify(value)).slice(0, 80));
const checkRequest = (namespace, definition, index, request) => {
const resource = { namespace, resource: index + 1, ...(typeof definition.onStart === 'string' && { onStart: definition.onStart }) };
if (typeof request !== 'object' || Array.isArray(request)) throw codedError('AUI0402', { ...resource, problem: 'not-a-request', got: shortJson(request) });
if (typeof request.url !== 'string' || !request.url) throw codedError('AUI0402', { ...resource, problem: 'no-url', got: shortJson(request.url) });
const unknown = Object.keys(request).find((key) => !REQUEST_KEYS.includes(key));
if (unknown !== undefined) throw codedError('AUI0402', { ...resource, problem: 'unknown-key', key: unknown });
};
const withResources = markPagePlugin(function withResources({ fetchFunction, win, serverRendered = false }) {
return resources(fetchFunction, { win, serverRendered });
});
const resources = (fetchFunction, { win = globalThis, serverRendered = false } = {}) => (api) => {
api.claim('resources');
const qualify = (namespace, name) => (name.includes('.') ? name : `${namespace}.${name}`);
const definitionsByNamespace = Object.entries(api.namespaces()).flatMap(([namespace, declaration]) => (declaration.resources ?? []).map((definition, index) => ({ namespace, definition, index })));
checkResources(api, fetchFunction, definitionsByNamespace);
definitionsByNamespace.forEach(({ namespace, definition, index }) => {
const owns = ownershipOf(namespace, definition, index);
const dispatchLifecycle = (field, args) => api.dispatch(qualify(namespace, definition[field]), args);
let latestRequestId = 0;
let timer = null;
let controller = null;
let active = false;
let replacedInFlight = false;
let firstRun = true;
const load = (request) => {
if (api.replaying) return;
const requestId = ++latestRequestId;
const isCurrent = () => requestId === latestRequestId;
controller?.abort();
replacedInFlight = false;
const ownController = new AbortController();
controller = ownController;
active = true;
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
answer = Promise.reject(error);
}
Promise.resolve(answer)
.then(async (response) => {
if (!response.ok) {
let message = `HTTP ${response.status}`;
try {
const body = await response.json();
if (typeof body?.message === 'string' && body.message) message = body.message;
} catch {
}
throw new Error(message);
}
return response.status === 204 || response.status === 205 ? null : response.json();
})
.then((data) => {
if (isCurrent() && !api.replaying) {
settle();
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
api.onReplay(() => {
latestRequestId++;
if (timer !== null) win.clearTimeout(timer);
timer = null;
replacedInFlight = false;
controller?.abort();
controller = null;
});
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
if (isFirstRun && definition.revalidate === 'never' && serverRendered) {
active = true;
return;
}
const request = definition.request(Object.fromEntries(definition.watch.map((key) => [key, qualifiedValues[qualify(namespace, key)]])));
if (request !== null) checkRequest(namespace, definition, index, request);
const waiting = timer !== null && replacedInFlight;
if (timer !== null) win.clearTimeout(timer);
timer = null;
if (!request) {
latestRequestId++;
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
return { withResources, resources };
})();
export { module_resources };
