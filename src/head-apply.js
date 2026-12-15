// Brings a browser document in line with a description of its head (src/head.js resolves one for a state, src/head-reader.js reads one out
// of a document a server rendered): the title, the description meta, the attributes of <html> and <body>, and the page's own elements of
// <head> and of the end of <body>. Its own module, so that a soft navigation (src/navigation.js), which applies the head of the document it
// fetched, does not download what resolves a head for a state (`withHead`), and the markers the server writes are named in one place.

// Elements whose values follow the state and so are updated in a browser; the rest are literal.
export const DYNAMIC_HEAD_TAGS = ['meta', 'link'];
export const MARKER_HEAD = 'data-agent-ui-head';
export const MARKER_BODY = 'data-agent-ui-body';
export const MARKER_ATTRIBUTES = 'data-agent-ui-attrs';
// The comments around the elements a server wrote: injectHead writes them (server/document.mjs), readHead finds the elements by them.
export const HEAD_START = '<!--agent-ui-head:start-->';
export const HEAD_END = '<!--agent-ui-head:end-->';
export const BODY_START = '<!--agent-ui-body:start-->';
export const BODY_END = '<!--agent-ui-body:end-->';

// Sets each attribute whose value differs; true is the bare attribute.
const writeAttributes = (element, attributes) => {
  for (const [name, value] of Object.entries(attributes)) {
    const text = value === true ? '' : value;
    if (element.getAttribute(name) !== text) element.setAttribute(name, text);
  }
};

// Sets the attributes of one element to exactly `attributes`, for the names this module manages: the ones it wrote last
// time are listed on the element (MARKER_ATTRIBUTES), so an attribute the page stopped asking for is removed, and one the
// document had of its own (the build's `lang="en"`) is replaced, never duplicated.
// `written` limits the names that are listed as the page's own to those (a soft navigation writes the template's attributes too, and
// must not list them: the next page that does not ask for them would take them away).
const setManagedAttributes = (element, attributes, written = null) => {
  const managed = (element.getAttribute(MARKER_ATTRIBUTES) ?? '').split(' ').filter(Boolean);
  for (const name of managed) if (!(name in attributes)) element.removeAttribute(name);
  writeAttributes(element, attributes);
  const names = Object.keys(attributes).filter((name) => written === null || written.includes(name));
  if (names.length) element.setAttribute(MARKER_ATTRIBUTES, names.join(' '));
  else if (managed.length) element.removeAttribute(MARKER_ATTRIBUTES);
};

const elementsOf = (container) => [...container.childNodes].filter((node) => node.nodeType === 1);
// Puts a new element where its position says: before the first element the page wrote at a later position, else at the end. A load
// writes them in order, so a script that changed must not jump after one that did not.
const insertAtPosition = (container, marker, element, index) => {
  const later = elementsOf(container).find((child) => Number(child.getAttribute(marker) ?? -1) > index);
  container.insertBefore(element, later ?? null);
};
const findMarked = (container, marker, index) => elementsOf(container).find((child) => child.getAttribute(marker) === String(index));

// meta and link elements follow the state; the server wrote them (marked with their position in the list), and a document
// that no server rendered gets them here. The elements that run or style the page (script, style, base) are the server's.
// A description with the text of the elements (`complete`: what readHead reads out of a document a server rendered) also replaces the
// elements that run or style the page, so a soft navigation leaves the document as a page load would.
const syncTags = (document, container, marker, tags, complete) => {
  const managed = (tag) => complete || DYNAMIC_HEAD_TAGS.includes(tag);
  // A tag the page wrote earlier that the head no longer describes at that position (the list got shorter, or the
  // position now holds another tag) is taken out, as the server does when it rewrites the marked region.
  for (const child of elementsOf(container)) {
    const index = child.getAttribute(marker);
    if (index === null || !managed(child.localName)) continue;
    if (tags[Number(index)]?.tag !== child.localName) child.remove();
  }
  tags.forEach((node, index) => {
    if (!managed(node.tag)) return;
    const existing = findMarked(container, marker, index);
    if (!DYNAMIC_HEAD_TAGS.includes(node.tag)) {
      // A script, style or base is written again only when it differs: an unchanged script must not run twice.
      const names = (existing?.getAttributeNames?.() ?? []).filter((name) => name !== marker);
      const same = existing && names.length === Object.keys(node.attributes).length && names.every((name) => name in node.attributes && (node.attributes[name] === true ? '' : node.attributes[name]) === existing.getAttribute(name)) && existing.textContent === (node.text ?? '');
      if (same) return;
      const element = document.createElement(node.tag);
      writeAttributes(element, node.attributes);
      if (node.text) element.append(document.createTextNode(node.text));
      element.setAttribute(marker, String(index));
      if (existing) existing.replaceWith(element);
      else insertAtPosition(container, marker, element, index);
      return;
    }
    const element = existing ?? document.createElement(node.tag);
    for (const name of [...(element.getAttributeNames?.() ?? [])]) if (name !== marker && !(name in node.attributes)) element.removeAttribute(name);
    writeAttributes(element, node.attributes);
    if (!existing) {
      element.setAttribute(marker, String(index));
      insertAtPosition(container, marker, element, index);
    }
  });
};

// Brings a browser document in line with a description: the title, the description meta, the attributes of <html> and
// <body>, and the page's own head and body elements. Writing a value that is already there changes nothing.
export const applyHead = (document, description) => {
  if (description.title && document.title !== description.title) document.title = description.title;
  const head = document.head;
  if (head) {
    const meta = elementsOf(head).find((child) => child.localName === 'meta' && child.getAttribute('name') === 'description');
    if (description.description) {
      const element = meta ?? document.createElement('meta');
      if (!meta) {
        element.setAttribute('name', 'description');
        head.append(element);
      }
      if (element.getAttribute('content') !== description.description) element.setAttribute('content', description.description);
    } else if (meta) {
      meta.remove();
    }
    syncTags(document, head, MARKER_HEAD, description.tags, description.complete);
  }
  if (document.documentElement) setManagedAttributes(document.documentElement, description.html, description.written?.html ?? null);
  if (document.body) {
    setManagedAttributes(document.body, description.body, description.written?.body ?? null);
    syncTags(document, document.body, MARKER_BODY, description.bodyTags, description.complete);
  }
};
