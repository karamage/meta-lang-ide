import type { Decl } from "../engine/types";
import type { T } from "../i18n";
import { declName, walk } from "../model/edits";

export interface Template {
  id: string;
  label: string;
  /** Types and functions go above the spec block, everything else inside it. */
  top: boolean;
  text(unique: (base: string) => string): string;
}

export function templates(t: T): Template[] {
  return [
    { id: "enum", label: t("Enum"), top: true, text: (u) => `type ${u("Status")} = ${u("Todo")} | ${u("Done")}` },
    { id: "alias", label: t("Range type"), top: true, text: (u) => `type ${u("Amount")} = Int where self in 0..=100` },
    { id: "record", label: t("Record"), top: true, text: (u) => `type ${u("Item")} {\n  id: Int,\n  active: Bool,\n}` },
    { id: "fn", label: t("Function"), top: true, text: (u) => `fn ${u("double")}(x: Int) -> Int = x * 2` },
    { id: "decision", label: t("Decision table"), top: false, text: (u) => `decision ${u("rule")}(vip: Bool, count: Int where self in 0..=99) -> Int {\n| vip | count | -> | result |\n| true | _ | -> | 10 |\n| false | < 50 | -> | 0 |\n| false | >= 50 | -> | 5 |\n}` },
    { id: "machine", label: t("State machine"), top: false, text: (u) => `machine ${u("Door")} {\nstate {\n open: Bool,\n locked: Bool,\n}\ninit {\n open: false,\n locked: false,\n}\ninvariant ${u("NeverLockedOpen")} {\n not (open and locked)\n}\naction ${u("push")}() {\n require not open and not locked\n step {\n open = true\n }\n}\naction ${u("pull")}() {\n require open\n step {\n open = false\n }\n}\naction ${u("turn_key")}() {\n require not open\n step {\n locked = not locked\n }\n}\n}` },
    { id: "law", label: t("Law"), top: false, text: (u) => `law ${u("AlwaysTrue")} {\n forall x in 0..=10: x + 1 > x\n}` },
    { id: "req", label: t("Requirement"), top: false, text: (u) => `req ${u("REQ-1")} "What must be true" {\n law ${u("Holds")} {\n forall b in Bool: b or not b\n }\n}` },
    { id: "adr", label: t("Decision record"), top: false, text: (u) => `adr ${u("ADR-1")} "A decision worth remembering" {\n statement "What we do."\n rationale "Why we do it."\n}` },
    { id: "component", label: t("Component"), top: false, text: (u) => `component ${u("core")} "Core logic" {\n owns "src/core/**"\n}` },
    { id: "files", label: t("File rule"), top: false, text: () => `files "src/**" must not contain ESCAPE_HATCHES` },
    { id: "run", label: t("Command check"), top: false, text: () => `run "npm test" timeout 10m` },
  ];
}

/** A name nobody uses yet: `Status`, `Status2`, `Status3`, ... */
export function uniqueIn(text: string): (base: string) => string {
  const taken = new Set(text.match(/[A-Za-z_][\w-]*/g));
  return (base) => {
    let name = base;
    for (let i = 2; taken.has(name); i++) name = base.replace(/-?\d+$/, "") + (/-\d+$/.test(base) ? `-${i}` : i);
    taken.add(name);
    return name;
  };
}

export const specOf = (items: Decl[]) => items.find((d) => d.kind === "spec");
export const find = (items: Decl[], name: string) => [...walk(items)].find((d) => declName(d)?.v === name);
