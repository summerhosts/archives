// @ts-check
import { defineConfig } from "astro/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const MEDIA_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".webm"]);
const IGNORED_TOP = new Set([".git", "node_modules", "dist", ".astro", "src", "public", ".github"]);

function copyLocalFallbackAssets(outDir) {
  const manifestPath = path.join(rootDir, "media-manifest.json");
  const uploadedPaths = new Set();
  if (fs.existsSync(manifestPath)) {
    fs.copyFileSync(manifestPath, path.join(outDir, "media-manifest.json"));
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    for (const entry of Object.values(manifest.files || {})) {
      if (entry && entry.ia) {
        for (const rel of entry.paths || []) {
          uploadedPaths.add(rel);
        }
      }
    }
  }

  for (const dirent of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!dirent.isDirectory() || IGNORED_TOP.has(dirent.name) || dirent.name.startsWith(".")) {
      continue;
    }
    const snapDir = path.join(rootDir, dirent.name);
    const walk = (dir) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          walk(full);
          continue;
        }
        const ext = path.extname(item.name).toLowerCase();
        if (!MEDIA_EXTS.has(ext)) continue;
        const rel = path.relative(rootDir, full).split(path.sep).join("/");
        if (uploadedPaths.has(rel)) continue;
        const dest = path.join(outDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(full, dest);
      }
    };
    walk(snapDir);
  }
}

function archiveAssetsIntegration() {
  return {
    name: "archive-assets",
    hooks: {
      "astro:server:setup": ({ server }) => {
        server.middlewares.use((req, res, next) => {
          const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
          const stripped = urlPath.startsWith("/archives/")
            ? urlPath.slice("/archives/".length)
            : urlPath.replace(/^\/+/, "");
          if (!stripped) return next();

          const candidate = path.resolve(rootDir, stripped);
          if (!candidate.startsWith(rootDir + path.sep)) return next();
          if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
            return next();
          }

          const ext = path.extname(candidate).toLowerCase();
          if (stripped === "media-manifest.json" || MEDIA_EXTS.has(ext)) {
            const mime =
              ext === ".json"
                ? "application/json"
                : ext === ".mp4"
                  ? "video/mp4"
                  : ext === ".webm"
                    ? "video/webm"
                    : ext === ".webp"
                      ? "image/webp"
                      : ext === ".gif"
                        ? "image/gif"
                        : ext === ".jpg" || ext === ".jpeg"
                          ? "image/jpeg"
                          : "image/png";
            res.setHeader("Content-Type", mime);
            fs.createReadStream(candidate).pipe(res);
            return;
          }
          return next();
        });
      },
      "astro:build:done": ({ dir }) => {
        const outDir = fileURLToPath(dir);
        copyLocalFallbackAssets(outDir);
      },
    },
  };
}

export default defineConfig({
  site: "https://summerhosts.github.io",
  base: "/archives",
  integrations: [archiveAssetsIntegration()],
});
