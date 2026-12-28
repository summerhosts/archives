import fs from "node:fs";
import path from "node:path";
import type { ResolvedMedia } from "../types/archive";

export interface ManifestEntry {
  size: number;
  content_type: string;
  ext: string;
  ia: string | null;
  paths: string[];
}

export interface MediaManifest {
  version: number;
  ia: {
    identifier: string;
    url: string | null;
    title?: string;
    description?: string;
  };
  files: Record<string, ManifestEntry>;
}

const ARCHIVES_ROOT = process.cwd();
const MANIFEST_PATH = path.join(ARCHIVES_ROOT, "media-manifest.json");

let cachedManifest: MediaManifest | null = null;
let exactPathMap: Map<string, { sha256: string; entry: ManifestEntry }> | null = null;
let stemPathMap: Map<string, string[]> | null = null;

function ensureLoaded(): void {
  if (cachedManifest !== null) return;

  if (!fs.existsSync(MANIFEST_PATH)) {
    cachedManifest = {
      version: 1,
      ia: { identifier: "summerhosts-attachments", url: null },
      files: {},
    };
  } else {
    cachedManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf-8")) as MediaManifest;
  }

  exactPathMap = new Map();
  stemPathMap = new Map();

  for (const [sha256, entry] of Object.entries(cachedManifest.files || {})) {
    for (const rel of entry.paths || []) {
      exactPathMap.set(rel, { sha256, entry });
      const dotIdx = rel.lastIndexOf(".");
      const stem = dotIdx > -1 ? rel.slice(0, dotIdx) : rel;
      const list = stemPathMap.get(stem) ?? [];
      list.push(rel);
      stemPathMap.set(stem, list);
    }
  }
}

function encodeAssetPath(relPath: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const encoded = relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `${base}/${encoded}`;
}

export function resolveCanonicalMediaPath(folder: string, rawRef: string): string | null {
  if (!rawRef || /^(https?:|data:)/i.test(rawRef)) {
    return null;
  }
  ensureLoaded();
  let cleaned = rawRef.replace(/^\.\//, "");
  if (cleaned.startsWith("archive/")) {
    cleaned = cleaned.slice("archive/".length);
  }
  if (folder && cleaned.startsWith(`${folder}/`)) {
    cleaned = cleaned.slice(folder.length + 1);
  }
  const candidate = folder ? `${folder}/${cleaned}` : cleaned;
  if (exactPathMap!.has(candidate)) {
    return candidate;
  }
  if (candidate.endsWith(".png.png") && exactPathMap!.has(candidate.slice(0, -4))) {
    return candidate.slice(0, -4);
  }
  const byStem = stemPathMap!.get(candidate);
  if (byStem && byStem.length === 1) {
    return byStem[0];
  }
  const diskCandidate = path.join(ARCHIVES_ROOT, candidate);
  if (fs.existsSync(diskCandidate)) {
    return candidate;
  }
  return candidate;
}

export function resolveMedia(folder: string, rawRef: string | null | undefined): ResolvedMedia | null {
  if (!rawRef) return null;
  if (/^(https?:|data:)/i.test(rawRef)) {
    const isVideo = /\.(mp4|webm)(\?|$)/i.test(rawRef);
    return {
      src: rawRef,
      fallbackSrc: null,
      sha256: null,
      size: null,
      contentType: isVideo ? "video/mp4" : null,
      isVideo,
      canonicalPath: null,
    };
  }

  ensureLoaded();
  const canonical = resolveCanonicalMediaPath(folder, rawRef);
  if (!canonical) return null;

  const hit = exactPathMap!.get(canonical);
  if (hit) {
    const { sha256, entry } = hit;
    const isVideo = entry.content_type.startsWith("video/") || /\.(mp4|webm)$/i.test(canonical);
    const localUrl = encodeAssetPath(canonical);
    const primary = entry.ia || localUrl;
    const fallback = entry.ia && fs.existsSync(path.join(ARCHIVES_ROOT, canonical)) ? localUrl : null;
    return {
      src: primary,
      fallbackSrc: fallback && fallback !== primary ? fallback : null,
      sha256,
      size: entry.size,
      contentType: entry.content_type,
      isVideo,
      canonicalPath: canonical,
    };
  }

  const isVideo = /\.(mp4|webm)$/i.test(canonical);
  return {
    src: encodeAssetPath(canonical),
    fallbackSrc: null,
    sha256: null,
    size: null,
    contentType: isVideo ? "video/mp4" : null,
    isVideo,
    canonicalPath: canonical,
  };
}

export function getManifestSummary() {
  ensureLoaded();
  const entries = Object.values(cachedManifest!.files || {});
  const totalBytes = entries.reduce((acc, e) => acc + (e.size || 0), 0);
  const iaCount = entries.filter((e) => Boolean(e.ia)).length;
  return {
    totalFiles: entries.length,
    totalBytes,
    iaCount,
    iaItemUrl: cachedManifest!.ia?.url ?? null,
    iaIdentifier: cachedManifest!.ia?.identifier ?? null,
  };
}
