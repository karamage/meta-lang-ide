export class EngineError extends Error {}
/** The call was abandoned because something newer replaced it, or it ran too long. */
export class Interrupted extends Error {}

interface Job {
  resolve(v: unknown): void;
  reject(e: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

const LIMIT_MS = 20_000;

/**
 * Talks to the engine worker. Model checking cannot be paused, so stopping it
 * means throwing the worker away; the compiled module and the file set are kept
 * here, which makes a replacement ready within a few milliseconds.
 */
export class Engine {
  private worker: Worker | undefined;
  private jobs = new Map<number, Job>();
  private next = 1;
  private files: Record<string, string> = {};

  private constructor(private readonly module: WebAssembly.Module) {
    this.boot();
  }

  static async load(url: string): Promise<Engine> {
    const res = await fetch(url);
    if (!res.ok) throw new EngineError(`could not load the engine (${res.status})`);
    // Some static hosts send the wrong MIME type, which rules out streaming.
    const wasm = res.headers.get("content-type")?.includes("application/wasm");
    return new Engine(
      wasm ? await WebAssembly.compileStreaming(res) : await WebAssembly.compile(await res.arrayBuffer()),
    );
  }

  private boot() {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; ok?: unknown; error?: string; crash?: string }>) => {
      const { id, ok, error, crash } = e.data;
      const job = this.jobs.get(id);
      if (!job) return;
      clearTimeout(job.timer);
      this.jobs.delete(id);
      if (crash) {
        job.reject(new EngineError(`the engine stopped unexpectedly (${crash})`));
        this.restart("the engine restarted");
      } else if (error !== undefined) job.reject(new EngineError(error));
      else job.resolve(ok);
    };
    // Fires when the script itself cannot be loaded; nothing would ever answer.
    w.onerror = () => {
      for (const j of this.jobs.values()) {
        clearTimeout(j.timer);
        j.reject(new EngineError("the prover could not be loaded; reload the page"));
      }
      this.jobs.clear();
    };
    w.postMessage({ module: this.module });
    this.worker = w;
    // Another restart may drop this; that boot sends the files again.
    if (Object.keys(this.files).length) this.send({ op: "sync", files: this.files }).catch(() => {});
  }

  private restart(why: string) {
    this.worker?.terminate();
    const dropped = [...this.jobs.values()];
    this.jobs.clear();
    for (const j of dropped) {
      clearTimeout(j.timer);
      j.reject(new Interrupted(why));
    }
    this.boot();
  }

  /** Abandon whatever is running. */
  interrupt() {
    if (this.jobs.size) this.restart("replaced by newer work");
  }

  private send(req: object): Promise<unknown> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.restart("stopped after 20 seconds"), LIMIT_MS);
      this.jobs.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ id, req });
    });
  }

  /** Make the engine's disk hold exactly `files`. */
  async sync(files: Record<string, string>): Promise<void> {
    const change: Record<string, string | null> = {};
    for (const [p, t] of Object.entries(files)) if (this.files[p] !== t) change[p] = t;
    for (const p of Object.keys(this.files)) if (!(p in files)) change[p] = null;
    this.files = { ...files };
    if (Object.keys(change).length) await this.send({ op: "sync", files: change });
  }

  call<T>(op: string, args: object = {}): Promise<T> {
    return this.send({ op, ...args }) as Promise<T>;
  }
}
