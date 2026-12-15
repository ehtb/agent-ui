// Everything a page says about the document around its app: the title and description, the attributes of <html> and
// <body>, the elements of <head>, and the elements at the end of <body>. A page declares it in `head` (src/pages.js,
// docs/API.md section 13); this module resolves it for a state, and keeps a browser document in step with it.
//
//   head: {
//     title: (state) => state.item.name,                        // string | (state) => string, required
//     description: 'About the item',                            // string | (state) => string
//     html: { lang: 'en', class: (state) => state.theme.name }, // attributes of <html>
//     body: { 'data-page': 'item' },                            // attributes of <body>
//     tags: [                                                   // elements of <head>: meta, link, base, script, style
//       { tag: 'meta', props: { property: 'og:title', content: (state) => state.item.name } },
//       { tag: 'link', props: { rel: 'canonical', href: (state) => `https://example.com/item/${state.item.id}` } },
//       { tag: 'script', props: { type: 'application/ld+json' }, children: (state) => ({ '@type': 'Product', name: state.item.name }) },
//     ],
//     bodyTags: [{ tag: 'script', props: { src: '/analytics.js', defer: true } }],   // elements at the end of <body>
//   }
//
// The grammar is the spec's: an element is { tag, props, children }. Any value of an attribute, and the children of a data
// script, may be a function of the state snapshot (the same `state` as in ready and status). The server writes the result into
// the document while it renders (server/document.mjs, injectHead); the browser keeps the attributes, meta and link elements
// and the title current as the state changes (applyHead, through the plugin `withHead`). Elements that run or style the page (script, style, base) are
// written when the document is written (the server's render, or a soft navigation that copies it), so withHead leaves them alone, the text of a data script built
// from the state included: it is the state at that moment, so a page reached by a soft link keeps the JSON-LD the server wrote for it.
// withHead re-resolves the whole head on every change of any key (a head function may read any of the state, and there is no cheap
// way to know which); applyHead writes only what differs, so an unrelated write costs the head functions, not the document.
//
// This module is what a browser bundle holds for `withHead`. Writing a description into a browser document is src/head-apply.js, which a
// soft navigation uses too (src/navigation.js) without resolving a head itself. The server's half (the text of scripts and styles, the
// names the checks use) is src/head-document.js, reached through src/pages-server.js and src/pages-checks.js, which production browser
// bundles replace by stubs.
import { URL_PROPS, isUnsafeUrl, markPagePlugin, valueForState } from './spec-core.js';
import { codedError } from './errors.js';
import { BASE_PATH_ATTRIBUTES, withBaseInAttribute } from './base-path.js';
import { applyHead } from './head-apply.js';

// { name: value } with every value read for the state. A value of false, null or undefined leaves the attribute out, true
// writes it bare (`defer`), anything else is its text. An unsafe URL stops the render with the attribute named; a root-absolute
// URL of the site is written below the base path (src/base-path.js).
const attributesOf = (props, state, where, tag = null, basePath = '') => {
  const attributes = {};
  for (const [name, raw] of Object.entries(props ?? {})) {
    const value = valueForState(raw, state);
    if (value === undefined || value === null || value === false) continue;
    if (value !== true && typeof value !== 'string' && typeof value !== 'number') {
      throw codedError('AUI0502', { where, name, value });
    }
    const text = value === true ? true : String(value);
    // Names are case-insensitive in HTML (HREF is href). The src of a script runs code, so a data: URL is as unsafe there as in an href.
    const urlName = name.toLowerCase();
    const isUrl = text !== true && URL_PROPS.includes(urlName);
    if (isUrl && isUnsafeUrl(tag === 'script' ? 'href' : urlName, text)) throw codedError('AUI0503', { where, name, value: text });
    attributes[name] = text !== true && BASE_PATH_ATTRIBUTES.includes(urlName) ? withBaseInAttribute(basePath, urlName, text) : text;
  }
  return attributes;
};

// The elements of a list with their attributes read for the state. Their text is the server's business (src/head-document.js); a description made here has none (`text` is undefined).
const resolveTags = (nodes, state, where, basePath) => (nodes ?? []).map((node, index) => ({ tag: node.tag, attributes: attributesOf(node.props, state, `${where}[${index}]`, node.tag, basePath) }));

const resolveText = (value, state) => valueForState(value, state) ?? '';

// The description of the document for one state, without the text of scripts and styles: what a browser needs to keep the
// document current.
export const resolveHead = (head, state, where = 'head', basePath = '') => ({
  title: resolveText(head.title, state),
  description: resolveText(head.description, state),
  html: attributesOf(head.html, state, `${where}.html`),
  body: attributesOf(head.body, state, `${where}.body`),
  tags: resolveTags(head.tags, state, `${where}.tags`, basePath),
  bodyTags: resolveTags(head.bodyTags, state, `${where}.bodyTags`, basePath),
});

// The plugin a page lists to keep its document current as its state changes: `plugins: [withHead]` (import it from `@ehtb/agent-ui/head`).
// The server writes `head` into every document it renders, and a soft navigation copies it from the document it fetched
// (src/head-reader.js), so the plugin is only for a head that is a function of the state; the page checks say so (src/pages-checks.js).
export const withHead = markPagePlugin(function withHead(environment) {
  return (api) => {
    const { win, page, basePath = '' } = environment;
    if (!win?.document?.createElement) return; // a server renders the head itself (server/document.mjs): its window has no document to keep
    api.watch(api.keys(), () => applyHead(win.document, resolveHead(page.head, api.state(), `page "${page.path}" head`, basePath)));
  };
});
