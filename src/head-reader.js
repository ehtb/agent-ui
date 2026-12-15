// The head of a document a server rendered, read back from its text: the description a soft navigation hands to applyHead
// (src/head-apply.js), so the next page leaves the document as a load of it would. The writer is injectHead in server/document.mjs;
// the two are tested as a pair. Scripts, styles and base are included, with their text (`complete`).
//
// The text of a script or style is never read as markup: the elements the page wrote are found between the comments injectHead
// puts around them (a script may not contain `<!--`), and the tags and the description are searched in a copy of the document
// whose script and style text is blanked out.
import { BODY_END, BODY_START, HEAD_END, HEAD_START, MARKER_ATTRIBUTES, MARKER_BODY, MARKER_HEAD } from './head-apply.js';
import { withoutRawText } from './document-markup-reader.js';

const VOID_TAGS = ['meta', 'link', 'base'];
const unescapeText = (text) => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// { name: value } of the attributes in the text of an open tag; a bare one is true.
const readAttributes = (raw) => {
  const attributes = {};
  for (const [, name, double, single, bare] of raw.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const value = double ?? single ?? bare; // the writer always uses double quotes; a template edited by hand may not
    attributes[name] = value === undefined ? true : unescapeText(value);
  }
  return attributes;
};

// Where a region starts and ends, found in the masked copy: a script or a style earlier in the document that holds the text of a marker
// must not move the region (the copy and the original are the same length, so the positions are the original's too).
const regionOf = (code, start, end) => {
  const from = code.indexOf(start);
  const to = from < 0 ? -1 : code.indexOf(end, from);
  return to < 0 ? [0, 0] : [from + start.length, to];
};

// The elements the page wrote in one region, in the order of their position.
const readTags = (text, code, marker, start, end) => {
  const [from, to] = regionOf(code, start, end);
  const region = text.slice(from, to);
  const maskedRegion = code.slice(from, to); // the openings are found here, the text is cut from the original
  const tags = [];
  // The marker may stand anywhere among the attributes: a host's transform may put a nonce (Content-Security-Policy) before it.
  for (const found of maskedRegion.matchAll(new RegExp(`<([a-z]+)((?:\\s[^>]*?)?)\\s${marker}="(\\d+)"([^>]*)>`, 'g'))) {
    const [opening, tag, , index] = found;
    const close = VOID_TAGS.includes(tag) ? -1 : region.indexOf(`</${tag}>`, found.index + opening.length);
    // The attribute text is read from the original (the masked copy blanks nothing inside a tag, but the original is the one to trust).
    const start = found.index + 1 + tag.length;
    const attributeText = region.slice(start, found.index + opening.length - 1).replace(new RegExp(`\\s${marker}="\\d+"`), '');
    tags[Number(index)] = { tag, attributes: readAttributes(attributeText), text: close < 0 ? '' : region.slice(found.index + opening.length, close) };
  }
  return tags;
};

// The attributes of <html> or <body> as the document has them, the template's own and the page's (a load shows both), without the
// list that says which the page wrote: applyHead lists them again.
const readElementAttributes = (code, tagName) => {
  const attributes = readAttributes(new RegExp(`<${tagName}(\\s[^>]*)?>`, 'i').exec(code)?.[1] ?? '');
  const written = typeof attributes[MARKER_ATTRIBUTES] === 'string' ? attributes[MARKER_ATTRIBUTES].split(' ').filter(Boolean) : [];
  delete attributes[MARKER_ATTRIBUTES];
  return { attributes, written };
};

// The content of <meta name="description">, its attributes in any order (a template edited by hand may write content first).
const readDescription = (head) => {
  for (const [, raw] of head.matchAll(/<meta(\s[^>]*)>/gi)) {
    const attributes = readAttributes(raw);
    if (String(attributes.name).toLowerCase() === 'description' && typeof attributes.content === 'string') return attributes.content;
  }
  return '';
};

export const readHead = (text) => {
  const code = withoutRawText(text);
  const headEnd = code.search(/<\/head>/i);
  const head = headEnd > 0 ? code.slice(0, headEnd) : code; // the description is in <head>, never in what comes after
  const html = readElementAttributes(code, 'html');
  const body = readElementAttributes(code.slice(Math.max(0, headEnd)), 'body');
  return {
    title: '', // the title is the page's own (src/pages.js)
    description: readDescription(head),
    html: html.attributes,
    body: body.attributes,
    // Which of them the page wrote (the rest is the template's): only those are the page's to take away again.
    written: { html: html.written, body: body.written },
    tags: readTags(text, code, MARKER_HEAD, HEAD_START, HEAD_END),
    bodyTags: readTags(text, code, MARKER_BODY, BODY_START, BODY_END),
    complete: true,
  };
};
