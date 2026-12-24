import { type CompletionContext, type CompletionResult, snippetCompletion } from "@codemirror/autocomplete";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import type { Analysis } from "../engine/types";
import { KEYWORDS } from "../model/edits";

const WORDS = new Set(KEYWORDS);
const TYPES = new Set(["Int", "Bool", "Str", "List", "Set", "Map", "Option"]);
const DECLARES = new Set(
  "type fn law spec decision machine invariant property reachable transition action scenario adr component req let step".split(" "),
);

export type TokenKind = "comment" | "string" | "regex" | "number" | "keyword" | "type" | "def" | "punct" | "name" | "space";

/** One token at the start of `s`; shared by the editor and the structure view's fields. */
export function token(s: string, prev: string): [TokenKind, number] {
  const m =
    /^(?:(\s+)|(\/\/.*)|("""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\])*"?)|(\d[\d_]*(?:ms|s|m|h)?\b)|([A-Za-z_][\w-]*))/.exec(s);
  if (!m) {
    if (s[0] === "/" && !/[\w)\]]/.test(prev)) {
      const r = /^\/(?:\\.|[^/\\\n])+\/[imsxU]*/.exec(s);
      if (r) return ["regex", r[0].length];
    }
    return ["punct", /^(?:\.\.=|->|=>|<=>|==|!=|<=|>=|\.\.|&&|\|\|)/.exec(s)?.[0].length ?? 1];
  }
  const n = m[0].length;
  if (m[1]) return ["space", n];
  if (m[2]) return ["comment", n];
  if (m[3]) return ["string", n];
  if (m[4]) return ["number", n];
  const w = m[5]!;
  if (DECLARES.has(prev)) return ["def", n];
  if (WORDS.has(w)) return ["keyword", n];
  if (TYPES.has(w)) return ["type", n];
  return ["name", n];
}

export function highlight(text: string): [TokenKind, string][] {
  const out: [TokenKind, string][] = [];
  let prev = "";
  for (let i = 0; i < text.length; ) {
    const [kind, n] = token(text.slice(i), prev);
    const s = text.slice(i, i + n);
    if (kind !== "space") prev = kind === "name" || kind === "def" ? "x" : s;
    out.push([kind, s]);
    i += n;
  }
  return out;
}

const TAG: Record<TokenKind, string | null> = {
  comment: "comment", string: "string", regex: "regexp", number: "number", keyword: "keyword",
  type: "typeName", def: "def", punct: "punctuation", name: "variableName", space: null,
};

export const metaLanguage = StreamLanguage.define<{ prev: string; block: boolean }>({
  name: "meta",
  startState: () => ({ prev: "", block: false }),
  token(stream, state) {
    if (state.block) {
      if (stream.skipTo('"""')) {
        stream.match('"""');
        state.block = false;
      } else stream.skipToEnd();
      return "string";
    }
    if (stream.match('"""')) {
      if (stream.skipTo('"""')) stream.match('"""');
      else {
        state.block = true;
        stream.skipToEnd();
      }
      return "string";
    }
    const [kind, n] = token(stream.string.slice(stream.pos), state.prev);
    const s = stream.string.slice(stream.pos, stream.pos + n);
    stream.pos += n;
    if (kind !== "space") state.prev = kind === "name" || kind === "def" ? "x" : s;
    return TAG[kind];
  },
  tokenTable: { def: t.definition(t.variableName) },
  languageData: { commentTokens: { line: "//" }, closeBrackets: { brackets: ["(", "[", "{", '"'] } },
});

export const metaHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.comment, class: "tk-comment" },
    { tag: t.string, class: "tk-string" },
    { tag: t.regexp, class: "tk-regex" },
    { tag: t.number, class: "tk-number" },
    { tag: t.keyword, class: "tk-keyword" },
    { tag: t.typeName, class: "tk-type" },
    { tag: t.definition(t.variableName), class: "tk-def" },
    { tag: t.punctuation, class: "tk-punct" },
  ]),
);

const SNIPPETS = [
  ["type", "type ${Name} = ${A} | ${B}", "enum"],
  ["type where", "type ${Name} = Int where self >= ${0} and self <= ${100}", "range"],
  ["decision", "decision ${name}(${x}: ${Bool}) -> ${Int} {\n  | ${x} | -> | ${result} |\n  | _ | -> | ${0} |\n}", "table"],
  ["machine", "machine ${Name} {\n  state {\n    ${done}: Bool,\n  }\n  init {\n    ${done}: false,\n  }\n  invariant ${Safe} {\n    true\n  }\n  action ${finish}() {\n    require not ${done}\n    step {\n      ${done} = true\n    }\n  }\n}", "state machine"],
  ["action", "action ${name}() {\n  require ${true}\n  step {\n    ${field} = ${value}\n  }\n}", "transition"],
  ["invariant", "invariant ${Name} {\n  ${true}\n}", "always holds"],
  ["property", "property ${Name} {\n  ${a} leads_to ${b}\n}", "over time"],
  ["law", "law ${Name} {\n  forall ${x} in ${Bool}: ${true}\n}", "formula"],
  ["adr", 'adr ${ID} "${title}" {\n  statement "${what}"\n  rationale "${why}"\n}', "decision record"],
  ["component", 'component ${id} "${title}" {\n  owns "${src/**}"\n}', "boundary"],
  ["req", 'req ${ID-001} "${title}" {\n  ${}\n}', "requirement"],
] as const;

export function completions(analysis: () => Analysis | undefined) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const word = ctx.matchBefore(/[A-Za-z_][\w-]*/);
    if (!word && !ctx.explicit) return null;
    const a = analysis();
    const names = new Map<string, string>();
    for (const [e, vs] of Object.entries(a?.enums ?? {})) {
      names.set(e, "enum");
      for (const v of vs) names.set(v, e);
    }
    for (const n of Object.keys(a?.aliases ?? {})) names.set(n, "type");
    for (const n of a?.fns ?? []) names.set(n, "fn");
    for (const m of ctx.state.doc.toString().matchAll(/\b([A-Za-z_]\w{2,})\b/g)) {
      if (!names.has(m[1]!) && !WORDS.has(m[1]!) && m[1] !== word?.text) names.set(m[1]!, "");
    }
    return {
      from: word?.from ?? ctx.pos,
      validFor: /^[\w-]*$/,
      options: [
        ...SNIPPETS.map(([label, body, detail]) => snippetCompletion(body, { label, detail, type: "class", boost: 2 })),
        ...[...names].map(([label, detail]) => ({ label, detail, type: "variable", boost: detail ? 1 : -1 })),
        ...KEYWORDS.map((label) => ({ label, type: "keyword" })),
      ],
    };
  };
}
