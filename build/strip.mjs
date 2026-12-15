// Safe size reduction for the build output, with no dependencies: comments and layout whitespace are removed, names
// are untouched (the output stays greppable and stack traces stay meaningful). For identifier mangling, plug a real
// minifier into the `transform` hook of build.config.mjs.
//
// stripJavaScript is a small scanner, not a parser. It knows strings, template literals (including ${} nesting),
// regular expression literals and comments, which is all that is needed to remove comments and indentation without
// changing meaning. Newlines are kept, so automatic semicolon insertion behaves exactly as before.

const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'in', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await']);
const REGEX_AFTER_CHARACTERS = '(,=:[!&|?{};+-*%<>~^';
const CONTROL_WORDS = new Set(['if', 'while', 'for', 'with']);
const WORD = /#?[\w$]+/y;

// Whether a "/" in real code starts a regular expression or divides, from the tokens of real code before it. Both scanners below tell
// it every token they pass (a word, a character), so they decide the same way:
//   - after `)`, a regular expression only when the parenthesis closed the head of if, while, for or with: `if (ok) /x/.test(u)`;
//   - after a word, only when the word is a keyword that a value follows (`return /x/`), not a property (`bounds.in / 2`), a private
//     name (`#in / 2`), or `of` outside the head of a for (`const of = 10; of / 2`);
//   - after `++` or `--` (postfix) it divides; a third sign is a binary operator again (`a+++ /x/`).
const createSlashContext = () => {
  let previous = ''; // the last token: a character, a word, 'property', '++' or '--'
  const parens = []; // for each open parenthesis, the control word before it, or ''
  let closedControl = false; // the last ')' closed the head of a control statement
  return {
    word(word, isProperty = false) {
      previous = isProperty || word.startsWith('#') ? 'property' : word;
    },
    character(character, adjacent) {
      if (character === '(') parens.push(CONTROL_WORDS.has(previous) ? previous : '');
      else if (character === ')') closedControl = Boolean(parens.pop());
      if ((character === '+' || character === '-') && adjacent && previous === character) previous = character + character;
      else if ((character === '+' || character === '-') && adjacent && previous === character + character) previous = character; // the third sign
      else previous = character;
    },
    get previous() {
      return previous;
    },
    regexAllowed() {
      if (!previous) return true;
      if (previous === ')') return closedControl;
      if (previous === 'of') return parens.at(-1) === 'for';
      if (REGEX_AFTER_WORDS.has(previous)) return true;
      return previous.length === 1 && REGEX_AFTER_CHARACTERS.includes(previous);
    },
  };
};

// `keepLines` leaves every line where it was (empty if it held only a comment) instead of dropping empty lines, so that the output
// has the lines of the input and a source map can say which is which (build/source-map.mjs).
export const stripJavaScript = (code, { keepLines = false } = {}) => {
  // The output is a list of parts, and the last character written is remembered: reading the end of a string built with += makes the
  // engine copy all of it, which at every line would make the time grow with the square of the file.
  const parts = [];
  let last = ''; // the last character written, '' at the start
  const emit = (text) => {
    if (!text) return;
    parts.push(text);
    last = text[text.length - 1];
  };
  let index = 0;
  const templateDepths = []; // brace depth at which a `${` opened inside a template literal
  let braceDepth = 0;

  const slash = createSlashContext();
  // Spaces are held back until something follows them on the line, so spaces before a comment or a line break are never written.
  let pendingSpaces = '';
  const endLine = (lines = 1) => {
    if (keepLines) emit('\n'.repeat(lines));
    else if (last && last !== '\n') emit('\n');
    while (code[index] === ' ' || code[index] === '\t') index++; // drop indentation
  };
  const copyString = (quote) => {
    const start = index++;
    while (index < code.length && code[index] !== quote) index += code[index] === '\\' ? 2 : 1;
    index = Math.min(index + 1, code.length);
    emit(code.slice(start, index));
  };
  // Template literal text, verbatim, up to the closing backtick or the next `${`.
  const copyTemplateText = () => {
    const start = index;
    while (index < code.length) {
      const character = code[index];
      if (character === '\\') index += 2;
      else if (character === '`') {
        index++;
        break;
      } else if (character === '$' && code[index + 1] === '{') {
        index += 2;
        templateDepths.push(braceDepth);
        braceDepth++;
        break;
      } else index++;
    }
    emit(code.slice(start, Math.min(index, code.length)));
  };
  const copyRegex = () => {
    const start = index++;
    let inClass = false;
    while (index < code.length && code[index] !== '\n' && (code[index] !== '/' || inClass)) {
      if (code[index] === '\\') index++;
      else if (code[index] === '[') inClass = true;
      else if (code[index] === ']') inClass = false;
      index++;
    }
    if (index < code.length && code[index] === '/') index++;
    while (/[a-z]/i.test(code[index] ?? '')) index++; // flags
    emit(code.slice(start, index));
  };

  while (index < code.length) {
    const character = code[index];
    const next = code[index + 1];
    if (pendingSpaces && character !== ' ' && character !== '\t') {
      if (character !== '\n' && character !== '\r' && !(character === '/' && (next === '/' || next === '*'))) emit(pendingSpaces);
      pendingSpaces = '';
    }
    if (character === ' ' || character === '\t') {
      pendingSpaces += character;
      index++;
    } else if (character === '/' && next === '/') {
      while (index < code.length && code[index] !== '\n') index++;
    } else if (character === '/' && next === '*') {
      const end = code.indexOf('*/', index + 2);
      const stop = end < 0 ? code.length : end + 2;
      const lines = code.slice(index, stop).split('\n').length - 1;
      index = stop;
      if (lines) endLine(lines);
      else if (!last || last === '\n') while (code[index] === ' ' || code[index] === '\t') index++; // comment led the line
      else if (!'({[,;'.includes(last)) pendingSpaces = ' '; // `a /* c */ b` keeps the words apart
    } else if (character === '\n') {
      index++;
      endLine();
    } else if (character === '"' || character === "'") {
      copyString(character);
      slash.character(character);
    } else if (character === '`') {
      emit(code[index++]);
      copyTemplateText();
      slash.character(code[index - 1] === '{' ? '{' : '`');
    } else if (character === '/' && slash.regexAllowed()) {
      copyRegex();
      slash.character('/');
    } else if (character === '{') {
      braceDepth++;
      emit(code[index++]);
      slash.character('{');
    } else if (character === '}') {
      braceDepth--;
      emit(code[index++]);
      if (templateDepths.length && templateDepths[templateDepths.length - 1] === braceDepth) {
        templateDepths.pop();
        copyTemplateText(); // back inside the template literal
        slash.character(code[index - 1] === '{' && code[index - 2] === '$' ? '{' : '`');
      } else slash.character('}');
    } else if (/[A-Za-z_$#\d]/.test(character)) {
      WORD.lastIndex = index;
      const word = WORD.exec(code)?.[0] ?? character;
      slash.word(word, slash.previous === '.');
      emit(word);
      index += word.length;
    } else {
      if (character !== '\r') slash.character(character, code[index - 1] === character);
      emit(code[index++]);
    }
  }
  const out = parts.join('');
  if (keepLines) return out.replace(/[ \t]+$/gm, '').trimEnd() + '\n';
  return out.replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n').trim() + '\n';
};

// Conservative CSS reduction: comments out, whitespace runs collapsed, spaces around { } ; , removed.
// Strings are left exactly as written; selectors and values are never rewritten.
export const stripCss = (css) => {
  const parts = [];
  let index = 0;
  let text = '';
  const flush = () => {
    parts.push(
      text
        .replace(/\s+/g, ' ')
        .replace(/ ?([{};,]) ?/g, '$1')
        .replace(/;}/g, '}'),
    );
    text = '';
  };
  while (index < css.length) {
    const character = css[index];
    if (character === '/' && css[index + 1] === '*') {
      const end = css.indexOf('*/', index + 2);
      index = end < 0 ? css.length : end + 2;
      text += ' ';
    } else if (character === '"' || character === "'") {
      flush();
      let string = css[index++];
      while (index < css.length && css[index] !== character) {
        if (css[index] === '\\') string += css[index++];
        string += css[index++];
      }
      parts.push(string + (css[index++] ?? ''));
    } else {
      text += css[index++];
    }
  }
  flush();
  return parts.join('').trim() + '\n';
};

// Same length as `code`, with the inside of comments, strings, template text and regular expression literals replaced by
// spaces (newlines kept), so a pattern search on the result only sees real code and offsets still match the original.
// Code inside `${ }` of a template literal is real code and stays.
export const maskNonCode = (code) => {
  const out = code.split('');
  const blank = (from, to) => {
    for (let at = from; at < to; at++) if (code[at] !== '\n') out[at] = ' ';
  };
  const templateDepths = [];
  let braceDepth = 0;
  const slash = createSlashContext();
  let index = 0;
  const readTemplateText = () => {
    const start = index;
    while (index < code.length && code[index] !== '`') {
      if (code[index] === '\\') index += 2;
      else if (code[index] === '$' && code[index + 1] === '{') {
        blank(start, index);
        index += 2;
        templateDepths.push(braceDepth++);
        slash.character('{');
        return;
      } else index++;
    }
    blank(start, index);
    index++; // closing backtick
    slash.character('`');
  };
  while (index < code.length) {
    const character = code[index];
    if (character === '/' && code[index + 1] === '/') {
      const end = code.indexOf('\n', index);
      const stop = end === -1 ? code.length : end;
      blank(index, stop);
      index = stop;
    } else if (character === '/' && code[index + 1] === '*') {
      const end = code.indexOf('*/', index + 2);
      const stop = end === -1 ? code.length : end + 2;
      blank(index, stop);
      index = stop;
    } else if (character === '"' || character === "'") {
      const start = ++index;
      while (index < code.length && code[index] !== character && code[index] !== '\n') index += code[index] === '\\' ? 2 : 1;
      blank(start, index);
      index++;
      slash.character(character);
    } else if (character === '`') {
      index++;
      readTemplateText();
    } else if (character === '/' && slash.regexAllowed()) {
      const start = ++index;
      let inClass = false;
      while (index < code.length && code[index] !== '\n' && (inClass || code[index] !== '/')) {
        if (code[index] === '\\') index++;
        else if (code[index] === '[') inClass = true;
        else if (code[index] === ']') inClass = false;
        index++;
      }
      blank(start, index);
      index++;
      slash.character('/');
    } else if (character === '{') {
      braceDepth++;
      slash.character('{');
      index++;
    } else if (character === '}') {
      braceDepth--;
      index++;
      if (templateDepths.length && templateDepths[templateDepths.length - 1] === braceDepth) {
        templateDepths.pop();
        readTemplateText();
      } else slash.character('}');
    } else if (/[A-Za-z_$#\d]/.test(character)) {
      WORD.lastIndex = index;
      const word = WORD.exec(code)?.[0] ?? character;
      slash.word(word, slash.previous === '.'); // `bounds.in / 2` divides: a word after a dot is a property name
      index += word.length;
    } else {
      if (!/\s/.test(character)) slash.character(character, code[index - 1] === character);
      index++;
    }
  }
  return out.join('');
};
