import { spawn } from "node:child_process";
import { mkdtemp, rm, existsSync } from "node:fs/promises";
import { existsSync as existsSyncC } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface RenderOptions {
  pdfPath: string;
  format: "png" | "jpeg";
  dpi: number;            // 72..600
  jpegQuality?: number;   // 1..100, only for jpeg
  pageStart?: number;     // 1-based
  pageEnd?: number;       // 1-based
}

export interface RenderResult {
  ok: boolean;
  files?: string[];
  outDir: string;        // caller owns cleanup via cleanupOutDir()
  pageCount?: number;
  totalPages?: number;
  bytes?: number;
  dpi?: number;
  format?: string;
  elapsedMs?: number;
}

export class EngineError extends Error {
  constructor(msg: string, public code?: number) {
    super(msg);
    this.name = "EngineError";
  }
}

const PY_BIN =
  process.env.PDF2IMG_PYTHON ||
  (process.platform === "win32" ? "python" : "python3");

function resolveEngine(): string | null {
  // __dirname equivalent in ESM-ish tsx: use process.argv[1] which points at src/index.ts
  const srcDir = path.dirname(process.argv[1] || "");
  const candidates = [
    process.env.PDF2IMG_ENGINE_PATH,
    // Running from server/src/index.ts -> ../engine/render.py = pdf2img/engine/render.py
    path.resolve(srcDir, "..", "..", "engine", "render.py"),
    // Running from repo root
    path.resolve(process.cwd(), "engine", "render.py"),
    // Running from server/ root
    path.resolve(process.cwd(), "..", "engine", "render.py"),
  ].filter(Boolean) as string[];
  console.log("[engine] candidates:", candidates);
  for (const p of candidates) {
    if (existsSyncC(p)) return p;
  }
  return null;
}

export async function cleanupOutDir(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export async function renderPdf(opts: RenderOptions): Promise<RenderResult> {
  const t0 = Date.now();
  const engine = resolveEngine();
  if (!engine) throw new EngineError("engine path not resolved");

  const workDir = await mkdtemp(path.join(os.tmpdir(), "pdf2img-"));
  const outDir = path.join(workDir, "out");

  const payload = JSON.stringify({
    pdfPath: opts.pdfPath,
    outDir,
    format: opts.format,
    dpi: opts.dpi,
    jpegQuality: opts.jpegQuality ?? 90,
    pageStart: opts.pageStart ?? null,
    pageEnd: opts.pageEnd ?? null,
  });

  return new Promise((resolve, reject) => {
    const child = spawn(PY_BIN, [engine], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));

    child.on("error", (err) => {
      cleanupOutDir(workDir);
      reject(new EngineError(`spawn failed: ${err.message}`));
    });

    child.on("close", (code, signal) => {
      let parsed: any = null;
      try {
        parsed = JSON.parse(stdout.trim().split("\n").pop() || "{}");
      } catch (e) {
        cleanupOutDir(workDir);
        reject(
          new EngineError(
            `bad stdout (code=${code} signal=${signal}): ${stdout.slice(0, 400)} | stderr: ${stderr.slice(0, 400)}`,
            code ?? -1,
          ),
        );
        return;
      }

      if (!parsed?.ok) {
        cleanupOutDir(workDir);
        const errDetail = parsed?.error || `engine failed code=${code}`;
        reject(new EngineError(`${errDetail}${stderr ? " | stderr: " + stderr.slice(0, 400) : ""}`, code ?? -1));
        return;
      }

      resolve({
        ok: true,
        files: parsed.files,
        outDir,
        pageCount: parsed.pageCount,
        totalPages: parsed.totalPages,
        bytes: parsed.bytes,
        dpi: parsed.dpi,
        format: parsed.format,
        elapsedMs: Date.now() - t0,
      });
    });

    try {
      child.stdin.write(payload);
      child.stdin.end();
    } catch (e: any) {
      cleanupOutDir(workDir);
      reject(new EngineError(`stdin write failed: ${e.message}`));
    }
  });
}