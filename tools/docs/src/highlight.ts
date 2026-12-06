import { escapeHtml } from './text.ts';

/**
 * Code as HTML, its tokens told apart in the site's one colour: keywords by weight, strings and
 * numbers a step of grey, comments muted and slanted. A tokenizer of a few rules per language, not
 * a parser: it reads what these pages show — TypeScript and TSX, JSON, shell, YAML, CSS — and
 * leaves any other language's text as it is.
 */

/** What a token is; `text` is read only to be passed over, as JSX's text between two tags. */
type Kind = 'comment' | 'keyword' | 'number' | 'string' | 'text';

interface Rule {
  readonly kind: Kind;
  readonly pattern: RegExp;
  /** The only texts the rule takes of what its pattern matches: a language's keywords. */
  readonly only?: ReadonlySet<string>;
}

const CLASS_OF: Readonly<Record<Kind, string>> = {
  comment: 'tok-c',
  keyword: 'tok-k',
  number: 'tok-n',
  string: 'tok-s',
  text: '',
};

const SCRIPT_KEYWORDS = [
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'declare',
  'default',
  'else',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'import',
  'in',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'readonly',
  'return',
  'satisfies',
  'switch',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'using',
  'void',
  'while',
] as const;

const SHELL_KEYWORDS = ['export', 'if', 'then', 'fi', 'for', 'do', 'done'] as const;

const WORD = /[$A-Z_a-z][\w$]*/uy;

/** A rule that takes a word only where it is one of `list`. */
function keywords(list: readonly string[]): Rule {
  return { kind: 'keyword', pattern: WORD, only: new Set(list) };
}

const NUMBER = /\b\d[\d_]*(?:\.\d+)?\b/uy;
const DOUBLE_QUOTED = /"(?:[^"\\\n]|\\.)*"/uy;
const SINGLE_QUOTED = /'(?:[^'\\\n]|\\.)*'/uy;

const SCRIPT: readonly Rule[] = [
  { kind: 'comment', pattern: /\/\/[^\n]*/uy },
  { kind: 'comment', pattern: /\/\*[\s\S]*?\*\//uy },
  { kind: 'string', pattern: SINGLE_QUOTED },
  { kind: 'string', pattern: DOUBLE_QUOTED },
  { kind: 'string', pattern: /`(?:[^`\\]|\\.)*`/uy },
  keywords(SCRIPT_KEYWORDS),
  { kind: 'number', pattern: NUMBER },
];

const HASH_COMMENTED: readonly Rule[] = [
  { kind: 'comment', pattern: /(?<=^|\s)#[^\n]*/uy },
  { kind: 'string', pattern: SINGLE_QUOTED },
  { kind: 'string', pattern: DOUBLE_QUOTED },
];

const RULES: Readonly<Record<string, readonly Rule[]>> = {
  css: [
    { kind: 'comment', pattern: /\/\*[\s\S]*?\*\//uy },
    { kind: 'string', pattern: SINGLE_QUOTED },
    { kind: 'string', pattern: DOUBLE_QUOTED },
    { kind: 'number', pattern: /\b\d+(?:\.\d+)?(?:px|rem|em|%)?/uy },
  ],
  gitignore: [{ kind: 'comment', pattern: /#[^\n]*/uy }],
  js: SCRIPT,
  json: [
    { kind: 'keyword', pattern: /"(?:[^"\\\n]|\\.)*"(?=\s*:)/uy },
    { kind: 'string', pattern: DOUBLE_QUOTED },
    keywords(['true', 'false', 'null']),
    { kind: 'number', pattern: NUMBER },
  ],
  sh: [...HASH_COMMENTED, keywords(SHELL_KEYWORDS)],
  ts: SCRIPT,
  // The text between a tag's `>` and the next `<`, across lines, is JSX's text: `Sign in as Alice`
  // holds no keyword. What holds code's marks (`=`, `;`, a bracket) is not read as text.
  tsx: [{ kind: 'text', pattern: />[^(){};<=>]*(?=<)/uy }, ...SCRIPT],
  yaml: [...HASH_COMMENTED, { kind: 'keyword', pattern: /(?<=^[\t ]*(?:- )?)[\w-]+(?=:)/muy }],
};

const ALIASES: Readonly<Record<string, string>> = {
  bash: 'sh',
  javascript: 'js',
  jsonc: 'json',
  markdown: 'text',
  mjs: 'js',
  shell: 'sh',
  typescript: 'ts',
  yml: 'yaml',
};

/** The first rule that matches `code` at `index`, and what it matched. */
function matchAt(
  rules: readonly Rule[],
  code: string,
  index: number,
): { readonly kind: Kind; readonly text: string } | undefined {
  for (const rule of rules) {
    rule.pattern.lastIndex = index;
    const text = rule.pattern.exec(code)?.[0] ?? '';
    if (text !== '' && (rule.only === undefined || rule.only.has(text))) {
      return { kind: rule.kind, text };
    }
  }
  return undefined;
}

/** Whether a word's character stands before `index`, so a keyword cannot start there. */
function insideWord(code: string, index: number): boolean {
  return index > 0 && /[\w$]/u.test(code.charAt(index - 1));
}

/** `code`, of the language `lang`, as HTML. */
export function highlight(code: string, lang: string): string {
  const rules = RULES[ALIASES[lang] ?? lang];
  if (rules === undefined) {
    return escapeHtml(code);
  }
  let html = '';
  let plain = '';
  let index = 0;
  while (index < code.length) {
    const match = matchAt(rules, code, index);
    // A keyword or a number cannot start inside a word: `const` is not in `constant`.
    const wordy = match?.kind === 'keyword' || match?.kind === 'number';
    if (match === undefined || (wordy && insideWord(code, index))) {
      plain += code.charAt(index);
      index += 1;
      continue;
    }
    if (match.kind === 'text') {
      plain += match.text;
    } else {
      html += `${escapeHtml(plain)}<span class="${CLASS_OF[match.kind]}">${escapeHtml(match.text)}</span>`;
      plain = '';
    }
    index += match.text.length;
  }
  return html + escapeHtml(plain);
}
