// The checks of a URL pattern (src/url-pattern.js): a pattern that cannot work throws when it is compiled, naming the pattern and the fix.
// The build, the servers and `agent-ui check` run in Node with this module. A production browser bundle replaces it with a stub
// (build/stubs/url-pattern-checks-omitted.js): the patterns a browser compiles are those of the page folders, which the build compiled
// with these checks.
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

export const checkUrlPatternText = (pattern) => {
  if (typeof pattern !== 'string') throw new Error(`URL pattern must be a string, got ${typeof pattern}. Write for example "/items/:id"`);
};

// `parts` are the pattern's segments as src/url-pattern.js reads them: { kind: 'literal', literal } or { kind: 'param' | 'rest', name }.
export const checkUrlPatternParts = (pattern, parts) => {
  const names = new Set();
  parts.forEach((part, index) => {
    if (part.kind === 'literal') return;
    const written = `${part.kind === 'param' ? ':' : '*'}${part.name}`;
    if (!PARAM_NAME.test(part.name)) throw new Error(`URL pattern "${pattern}": "${written}" is not a parameter name. Use ":name" or "*name" with letters and digits, starting with a letter`);
    if (part.kind === 'rest' && index !== parts.length - 1) throw new Error(`URL pattern "${pattern}": "${written}" must be the last segment. Move it to the end, or use ":name" for a single segment`);
    if (names.has(part.name)) throw new Error(`URL pattern "${pattern}": the parameter "${part.name}" is used twice. Give each parameter its own name`);
    names.add(part.name);
  });
};
