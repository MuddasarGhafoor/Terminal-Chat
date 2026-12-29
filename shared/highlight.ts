// Colours for code: finds comments, strings, numbers and the keywords of a
// language. Not a full parser, only what makes code easier to read.

export type CodeKind = "plain" | "keyword" | "string" | "number" | "comment" | "fence";

export interface CodeToken {
  text: string;
  kind: CodeKind;
}

interface Language {
  /** How comments start, as parts of a regular expression. */
  comments: string[];
  strings: string[];
  keywords: ReadonlySet<string>;
  /** Keywords count in upper and lower case. */
  anyCase?: boolean;
}

const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));

const SLASHES = ["(?<!:)//[^\\n]*", "/\\*[\\s\\S]*?(?:\\*/|$)"];
const HASH = ["#[^\\n]*"];
const DASHES = ["--[^\\n]*", "/\\*[\\s\\S]*?(?:\\*/|$)"];
const DOUBLE = '"(?:\\\\.|[^"\\\\\\n])*"?';
const SINGLE = "'(?:\\\\.|[^'\\\\\\n])*'";
const CHAR = "'(?:\\\\.[^']*|[^'\\\\\\n])'";
const BACKTICK = "`(?:\\\\.|[^`\\\\])*`?";
const TRIPLE = ['"""[\\s\\S]*?(?:"""|$)', "'''[\\s\\S]*?(?:'''|$)"];

const JS = set(
  "abstract any as async await boolean break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface keyof let namespace never new null number of private protected public readonly return satisfies set static string super switch this throw true try type typeof undefined unknown var void while yield"
);
const PYTHON = set(
  "and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield"
);
const C_LIKE = set(
  "abstract as auto base bool boolean break byte case catch char class const constexpr continue data default defer delete do double else enum explicit extends extern false final finally float for foreach fun func function go if implements import in include inline int interface internal is let long namespace new nil null nullptr object operator out override package private protected public readonly ref return sealed short signed sizeof static string struct super switch template this throw throws true try type typedef typename union unsigned using val var virtual void volatile when where while"
);
const RUST = set(
  "as async await bool break char const continue crate dyn else enum extern f32 f64 false fn for i16 i32 i64 i8 if impl in let loop match mod move mut pub ref return Self self static str String struct super trait true type u16 u32 u64 u8 unsafe use usize where while"
);
const SHELL = set(
  "case do done echo elif else esac exit export fi for function if in local param read return set shift source sudo then unset until while"
);
const SQL = set(
  "add all alter and as asc between by case constraint create cross default delete desc distinct drop else end exists foreign from full group having in index inner insert into is join key left like limit not null on or order outer primary references right select set table then union unique update using values view when where with"
);
const SCRIPT = set(
  "and begin break case class def do else elseif elsif end ensure false for function if in local module nil not or repeat require rescue return self then true unless until when while yield"
);
const NONE = set("");

const js: Language = { comments: SLASHES, strings: [DOUBLE, SINGLE, BACKTICK], keywords: JS };
const python: Language = { comments: HASH, strings: [...TRIPLE, DOUBLE, SINGLE], keywords: PYTHON };
const cLike: Language = { comments: SLASHES, strings: [DOUBLE, SINGLE], keywords: C_LIKE };
const rust: Language = { comments: SLASHES, strings: [DOUBLE, CHAR], keywords: RUST };
const shell: Language = { comments: ["(?<![^\\s])#[^\\n]*"], strings: [DOUBLE, SINGLE], keywords: SHELL };
const sql: Language = { comments: DASHES, strings: [SINGLE, DOUBLE], keywords: SQL, anyCase: true };
const script: Language = { comments: [...HASH, "--[^\\n]*"], strings: [DOUBLE, SINGLE], keywords: SCRIPT };
const data: Language = { comments: HASH, strings: [DOUBLE, SINGLE], keywords: set("true false null yes no") };
const markup: Language = { comments: ["<!--[\\s\\S]*?(?:-->|$)"], strings: [DOUBLE], keywords: NONE };
const css: Language = { comments: ["/\\*[\\s\\S]*?(?:\\*/|$)"], strings: [DOUBLE, SINGLE], keywords: NONE };
/** No language was named: what most of them have in common. */
const common: Language = {
  comments: [...SLASHES, "(?<![^\\n])\\s*# [^\\n]*"],
  strings: [DOUBLE, SINGLE, BACKTICK],
  keywords: new Set([...JS, ...PYTHON, "def", "fn", "func"].filter((word) => !/^(any|as|get|is|of|set|number|string|type|match|not|and|or|from|with)$/.test(word))),
};

const LANGUAGES: Record<string, Language> = {};
const name = (language: Language, names: string) => names.split(" ").forEach((n) => (LANGUAGES[n] = language));
name(js, "js jsx ts tsx javascript typescript mjs cjs json jsonc node");
name(python, "py python python3");
name(cLike, "c h cpp c++ hpp cs c# csharp java kt kotlin swift go golang dart scala php objc");
name(rust, "rs rust");
name(shell, "sh bash zsh shell console ps1 powershell pwsh bat cmd docker dockerfile make makefile");
name(sql, "sql mysql postgres sqlite");
name(script, "rb ruby lua");
name(data, "yaml yml toml ini conf env");
name(markup, "html xml svg vue");
name(css, "css scss less");

/** Languages without any colours. */
const PLAIN = /^(?:te?xt|plain|log|output|md|markdown)$/;

const NUMBER = "\\b(?:0[xX][\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b";
const WORD = "[A-Za-z_$][\\w$]*";

/** One group per kind: comment, string, number, word. */
const patterns = new Map<Language, RegExp>();
function pattern(language: Language): RegExp {
  let found = patterns.get(language);
  if (!found) {
    const groups = [language.comments, language.strings, [NUMBER], [WORD]].map((parts) => `(${parts.join("|")})`);
    found = new RegExp(groups.join("|"), "g");
    patterns.set(language, found);
  }
  return found;
}

/** Split code into runs of one colour. Together they are exactly the code. */
export function highlightCode(code: string, lang?: string): CodeToken[] {
  const key = lang?.toLowerCase();
  if (key && PLAIN.test(key)) return [{ text: code, kind: "plain" }];
  const language = (key && Object.prototype.hasOwnProperty.call(LANGUAGES, key) && LANGUAGES[key]) || common;
  const tokens: CodeToken[] = [];
  let last = 0;
  const add = (to: number, kind: CodeKind) => {
    if (to > last) tokens.push({ text: code.slice(last, to), kind });
    last = to;
  };
  for (const match of code.matchAll(pattern(language))) {
    const [all, comment, string, number, word] = match;
    const known = word && language.keywords.has(language.anyCase ? word.toLowerCase() : word);
    if (word && !known) continue;
    add(match.index!, "plain");
    add(match.index! + all.length, comment ? "comment" : string ? "string" : number ? "number" : "keyword");
  }
  add(code.length, "plain");
  return tokens;
}

/** The same for text that is being typed: only what lies between ``` is code. */
export function highlightTyped(text: string): CodeToken[] {
  return text.split("```").flatMap((part, i, parts): CodeToken[] => {
    if (i % 2 === 0) return [{ text: part, kind: "plain" }];
    const lang = /^[\w+#.-]{0,20}(?=[ \t]*(?:\n|$))/.exec(part)?.[0] ?? "";
    const closed = i < parts.length - 1;
    return [
      { text: "```" + lang, kind: "fence" },
      ...highlightCode(part.slice(lang.length), lang || undefined),
      ...(closed ? [{ text: "```", kind: "fence" } as const] : []),
    ];
  });
}

/** The language of the first block in a text that is being typed. */
export const typedLanguage = (text: string): string | null => /```([\w+#.-]{1,20})[ \t]*(?:\n|$)/.exec(text)?.[1] ?? null;
