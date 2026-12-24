import type { Project } from "./store";

const pipe = async (data: BlobPart, via: GenericTransformStream) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(via as ReadableWritablePair)).arrayBuffer());

/** Longer links break in chat apps and some browsers. */
export const MAX_LINK = 60_000;

export async function pack(p: Project): Promise<string> {
  const bytes = await pipe(JSON.stringify(p), new CompressionStream("deflate-raw"));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function unpack(s: string): Promise<Project> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = await pipe(Uint8Array.from(bin, (c) => c.charCodeAt(0)), new DecompressionStream("deflate-raw"));
  return validate(JSON.parse(new TextDecoder().decode(bytes)));
}

/** Links come from strangers: accept text files with workspace paths, nothing else. */
export function validate(v: unknown): Project {
  const p = v as Partial<Project> | null;
  const files: Record<string, string> = {};
  for (const [path, text] of Object.entries(p?.files ?? {})) {
    if (typeof text === "string" && safePath(path)) files[path] = text;
  }
  const specs = Object.keys(files).filter((f) => f.endsWith(".meta"));
  if (!specs.length) throw new Error("the link contains no .meta file");
  const spec = typeof p?.spec === "string" && specs.includes(p.spec) ? p.spec : specs[0]!;
  return { name: typeof p?.name === "string" ? p.name.slice(0, 80) : "shared", files, spec };
}

export const safePath = (p: string) =>
  p.length > 0 && p.length < 300 && !p.startsWith("/") && !p.includes("\\") && p.split("/").every((s) => s && s !== "." && s !== "..");

export interface GitHubRef {
  owner: string;
  repo: string;
  ref: string;
  path: string;
}

/** `owner/repo/path.meta`, `owner/repo@ref/path.meta`, or a github.com / raw link. */
export function parseGitHub(input: string): GitHubRef | undefined {
  const s = input.trim().replace(/^https?:\/\//, "").replace(/[?#].*$/, "");
  const name = "([\\w.-]+)";
  const m =
    new RegExp(`^github\\.com/${name}/${name}/(?:blob|raw)/([^/]+)/(.+)$`).exec(s) ??
    new RegExp(`^raw\\.githubusercontent\\.com/${name}/${name}/(?:refs/heads/)?([^/]+)/(.+)$`).exec(s);
  if (m) return ok({ owner: m[1]!, repo: m[2]!, ref: m[3]!, path: m[4]! });
  // Anything with a scheme that got this far points at some other host.
  const short = input.includes("://") ? null : new RegExp(`^${name}/${name}(?:@([^/]+))?/(.+)$`).exec(s);
  if (short && !/^(raw\.)?github/.test(short[1]!)) {
    return ok({ owner: short[1]!, repo: short[2]!, ref: short[3] ?? "HEAD", path: short[4]! });
  }
  return undefined;
}
const ok = (r: GitHubRef) => (r.path.endsWith(".meta") && safePath(r.path) ? r : undefined);

/** Fetch a spec and, recursively, the files it includes. */
export async function fetchGitHub(r: GitHubRef, get: typeof fetch = fetch): Promise<Project> {
  const files: Record<string, string> = {};
  const queue = [r.path];
  while (queue.length && Object.keys(files).length < 40) {
    const path = queue.shift()!;
    if (path in files) continue;
    const url = `https://raw.githubusercontent.com/${r.owner}/${r.repo}/${r.ref}/${path.split("/").map(encodeURIComponent).join("/")}`;
    const res = await get(url);
    if (!res.ok) throw new Error(`${path}: GitHub answered ${res.status}`);
    const text = await res.text();
    files[path] = text;
    for (const m of text.matchAll(/^\s*include\s+"([^"]+)"/gm)) {
      // The language resolves includes next to the including file and forbids `..`.
      const next = path.slice(0, path.lastIndexOf("/") + 1) + m[1]!;
      if (safePath(next)) queue.push(next);
    }
  }
  return { name: `${r.owner}/${r.repo}`, files, spec: r.path };
}
