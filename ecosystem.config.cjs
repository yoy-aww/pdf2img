module.exports = {
  apps: [
    {
      name: "pdf2img",
      // Use tsx (via node_modules/.bin) to run TypeScript directly — no build step
      script: process.env.HOME + "/pdf2img/server/node_modules/.bin/tsx",
      args: "src/index.ts",
      cwd: process.env.HOME + "/pdf2img/server",
      env: {
        NODE_ENV: "production",
        PORT: 3012,
        PDF2IMG_PYTHON: process.env.HOME + "/pdf2img/venv/bin/python",
        PDF2IMG_ENGINE_PATH: process.env.HOME + "/pdf2img/engine/render.py",
        PDF2IMG_CONCURRENCY: 2,
      },
      autorestart: true,
      max_memory_restart: "512M",
      out_file: process.env.HOME + "/pdf2img/logs/pdf2img.out.log",
      error_file: process.env.HOME + "/pdf2img/logs/pdf2img.err.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      kill_timeout: 5000,
    },
  ],
};