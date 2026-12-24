/// <reference lib="webworker" />
import { ConsoleStdout, Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";

interface Exports {
  memory: WebAssembly.Memory;
  meta_alloc(len: number): number;
  meta_free(ptr: number, len: number): void;
  meta_call(ptr: number, len: number): number;
}

/** Hosts the compiled meta-lang engine with an in-memory disk at `/ws`. */
export class Host {
  private constructor(private readonly x: Exports) {}

  static async start(module: WebAssembly.Module): Promise<Host> {
    const log = ConsoleStdout.lineBuffered((line) => console.warn(`[engine] ${line}`));
    const wasi = new WASI(
      [],
      ["RAYON_NUM_THREADS=1"],
      [
        new OpenFile(new File([])),
        log,
        log,
        new PreopenDirectory("/", new Map([["ws", new Directory(new Map())]])),
      ],
      { debug: false },
    );
    const instance = await WebAssembly.instantiate(module, {
      wasi_snapshot_preview1: wasi.wasiImport,
    } as WebAssembly.Imports);
    wasi.initialize(instance as Parameters<WASI["initialize"]>[0]);
    return new Host(instance.exports as unknown as Exports);
  }

  call(req: unknown): { ok?: unknown; error?: string } {
    const x = this.x;
    const body = new TextEncoder().encode(JSON.stringify(req));
    const ptr = x.meta_alloc(body.length);
    new Uint8Array(x.memory.buffer, ptr, body.length).set(body);
    const out = x.meta_call(ptr, body.length);
    x.meta_free(ptr, body.length);
    const len = new DataView(x.memory.buffer).getUint32(out, true);
    const text = new TextDecoder().decode(new Uint8Array(x.memory.buffer, out + 4, len));
    x.meta_free(out, 4 + len);
    return JSON.parse(text);
  }
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  let host: Promise<Host> | undefined;
  self.onmessage = async (e: MessageEvent<{ module?: WebAssembly.Module; id?: number; req?: unknown }>) => {
    const { module, id, req } = e.data;
    if (module) {
      host = Host.start(module);
      return;
    }
    try {
      self.postMessage({ id, ...(await host!).call(req) });
    } catch (err) {
      // A trap leaves the instance unusable; the client starts a new worker.
      self.postMessage({ id, crash: String(err) });
    }
  };
}
