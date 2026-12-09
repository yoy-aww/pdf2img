import express, { type Request, type Response } from "express";
import multer from "multer";
import path from "node:path";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { randomBytes } from "node:crypto";
import AdmZip from "adm-zip";
import { nanoid } from "nanoid";
import { renderPdf, cleanupOutDir, EngineError } from "./engine.js";

const PORT = Number(process.env.PORT || 3001);
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
const JOBS_DIR = path.resolve(process.cwd(), "jobs");
const CLIENT_DIR = path.resolve(process.cwd(), "..", "client", "dist");
const JOB_TTL_MS = 5 * 60 * 1000;   // 5 min
const MAX_JOBS = 200;

// Jobs store: job -> { files, expires, format }
interface Job {
  id: string;
  files: string[];
  format: "png" | "jpeg";
  expires: number;
  pageCount: number;
  totalPages: number;
  dpi: number;
}
const jobs = new Map<string, Job>();

// Periodic cleanup
setInterval(() => {
  const now = Date.now();
  let removed = 0;
  for (const [id, job] of jobs) {
    if (job.expires < now) {
      cleanupOutDir(path.join(JOBS_DIR, id)).catch(() => {});
      jobs.delete(id);
      removed++;
    }
  }
  if (removed > 0) console.log(`[jobs] cleaned ${removed} expired jobs`);
}, 60 * 1000).unref();

// Concurrency limiter
const maxConcurrent = Number(process.env.PDF2IMG_CONCURRENCY || 2);
let active = 0;
const queue: Array<() => void> = [];

function withLimit<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++;
      try {
        resolve(await fn());
      } catch (e) {
        reject(e);
      } finally {
        active--;
        queue.shift()?.();
      }
    };
    if (active < maxConcurrent) run();
    else queue.push(run);
  });
}

const upload = multer({
  storage: multer.diskStorage({
    destination: async (_req, _file, cb) => {
      await fs.mkdir(UPLOAD_DIR, { recursive: true });
      cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^\w.\-]/g, "_");
      cb(null, `${Date.now()}-${randomBytes(4).toString("hex")}-${safe}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (/^application\/pdf$/i.test(file.mimetype)) return cb(null, true);
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === ".pdf") return cb(null, true);
    cb(new Error("仅支持 PDF 文件"));
  },
});

const app = express();
app.use(express.json({ limit: "1mb" }));

// Rate limit: 100 req/hour per IP on /api/
const rateLimiter = (req, res, next) => {
  const key = req.ip;
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const map: Record<string, number[]> = (app as any).__rl ?? ((app as any).__rl = {});
  const arr = (map[key] = (map[key] ?? []).filter((t) => now - t < windowMs));
  if (arr.length >= 100) {
    return res.status(429).json({ error: "请求过于频繁，请稍后再试" });
  }
  arr.push(now);
  next();
};
app.use("/api/", rateLimiter);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, ts: Date.now(), active, maxConcurrent, jobs: jobs.size });
});

// Static frontend
app.use(express.static(CLIENT_DIR));

/**
 * POST /api/convert
 * multipart/form-data:
 *   file (PDF), format (png|jpeg), dpi (int), jpegQuality (int),
 *   pageStart (int), pageEnd (int)
 * Returns JSON:
 *   { jobId, files: ["p0001.png", ...], pageCount, totalPages, format, dpi, expiresAt }
 */
app.post("/api/convert", upload.single("file"), async (req, res) => {
  const uploaded = req.file;
  if (!uploaded) return res.status(400).json({ error: "缺少 file 字段" });

  const format = (req.body.format === "jpeg" ? "jpeg" : "png") as "png" | "jpeg";
  const dpiRaw = parseInt(req.body.dpi, 10);
  const dpi = Number.isFinite(dpiRaw) ? Math.max(72, Math.min(600, dpiRaw)) : 150;
  const jpegQuality = Math.max(1, Math.min(100, parseInt(req.body.jpegQuality, 10) || 90));
  const pageStartRaw = parseInt(req.body.pageStart, 10);
  const pageEndRaw = parseInt(req.body.pageEnd, 10);
  const pageStart = Number.isFinite(pageStartRaw) && pageStartRaw > 0 ? pageStartRaw : undefined;
  const pageEnd = Number.isFinite(pageEndRaw) && pageEndRaw > 0 ? pageEndRaw : undefined;

  try {
    const result = await withLimit(() =>
      renderPdf({
        pdfPath: uploaded.path,
        format,
        dpi,
        jpegQuality,
        pageStart,
        pageEnd,
      }),
    );

    if (!result.ok || !result.files || result.files.length === 0) {
      return res.status(500).json({ error: "渲染失败：没有生成图片" });
    }

    // Move rendered files under jobs/<id>/ so we can serve them later
    const jobId = nanoid(10);
    const jobDir = path.join(JOBS_DIR, jobId);
    await fs.mkdir(jobDir, { recursive: true });
    for (const fname of result.files) {
      const src = path.join(result.outDir, fname);
      const buf = await fs.readFile(src);
      await fs.writeFile(path.join(jobDir, fname), buf);
    }
    await cleanupOutDir(result.outDir);

    if (jobs.size >= MAX_JOBS) {
      // Drop the oldest
      const oldest = jobs.keys().next().value;
      if (oldest) {
        const oldJob = jobs.get(oldest)!;
        cleanupOutDir(path.join(JOBS_DIR, oldJob.id)).catch(() => {});
        jobs.delete(oldest);
      }
    }

    const job: Job = {
      id: jobId,
      files: result.files,
      format,
      expires: Date.now() + JOB_TTL_MS,
      pageCount: result.pageCount ?? result.files.length,
      totalPages: result.totalPages ?? result.pageCount ?? result.files.length,
      dpi,
    };
    jobs.set(jobId, job);

    res.json({
      jobId,
      files: result.files,
      pageCount: job.pageCount,
      totalPages: job.totalPages,
      format,
      dpi,
      bytes: result.bytes,
      elapsedMs: result.elapsedMs,
      expiresAt: job.expires,
    });
  } catch (e) {
    if (e instanceof EngineError) {
      console.error("[convert] engine error:", e.message, "code=", e.code);
      return res.status(502).json({ error: e.message, code: e.code });
    }
    console.error("[convert]", e);
    return res.status(500).json({ error: (e as Error).message || "服务器内部错误" });
  } finally {
    try { await fs.unlink(uploaded.path); } catch {}
  }
});

/**
 * GET /api/preview/:jobId/:file
 * Streams a single rendered page inline for browser preview.
 */
app.get("/api/preview/:jobId/:file", async (req, res) => {
  const { jobId, file } = req.params;
  const job = jobs.get(jobId);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });
  if (!job.files.includes(file)) return res.status(404).json({ error: "文件不存在" });

  const abs = path.join(JOBS_DIR, jobId, file);
  const ext = path.extname(file).slice(1).toLowerCase();
  const ct = ext === "jpg" ? "image/jpeg" : ext === "jpeg" ? "image/jpeg" : "image/png";
  res.setHeader("Content-Type", ct);
  res.setHeader("Content-Disposition", `inline; filename="${file}"`);
  res.setHeader("Cache-Control", "private, max-age=300");
  const stream = createReadStream(abs);
  stream.on("error", (err) => { console.error("[preview]", err); res.destroy(err); });
  stream.pipe(res);
});

/**
 * GET /api/zip/:jobId
 * Streams the whole job as a ZIP download.
 */
app.get("/api/zip/:jobId", async (req, res) => {
  const { jobId } = req.params;
  const job = jobs.get(jobId);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });

  const zip = new AdmZip();
  const jobDir = path.join(JOBS_DIR, jobId);
  for (const fname of job.files) {
    const buf = await fs.readFile(path.join(jobDir, fname));
    zip.addFile(fname, buf);
  }
  const zipName = `pdf2img-${jobId}.zip`;
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="${zipName}"`);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(zip.toBuffer());
});

/**
 * GET /api/job/:jobId
 * Returns the job's metadata (useful for refresh after long idle).
 */
app.get("/api/job/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "任务不存在或已过期" });
  res.json({
    jobId: job.id,
    files: job.files,
    pageCount: job.pageCount,
    totalPages: job.totalPages,
    format: job.format,
    dpi: job.dpi,
    expiresAt: job.expires,
  });
});

// Global error handler
app.use((err: any, _req: Request, res: Response, _next: any) => {
  console.error("[global]", err);
  if (err?.message?.includes("File too large")) {
    return res.status(413).json({ error: "文件过大，上限 25MB" });
  }
  if (err?.message === "仅支持 PDF 文件") {
    return res.status(400).json({ error: "仅支持 PDF 文件" });
  }
  res.status(500).json({ error: err?.message || "服务器错误" });
});

fs.mkdir(JOBS_DIR, { recursive: true }).catch(() => {});

app.listen(PORT, () => {
  console.log(`[pdf2img] listening on :${PORT}`);
  console.log(`[pdf2img] uploads -> ${UPLOAD_DIR}`);
  console.log(`[pdf2img] jobs    -> ${JOBS_DIR}`);
  console.log(`[pdf2img] client  -> ${CLIENT_DIR}`);
});