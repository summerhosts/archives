import type { NormalizedChannel, NormalizedRole, NormalizedUser } from "../types/archive";
import { archivePath } from "./archives";

export interface MarkdownContext {
  archiveSlug: string;
  users: Record<string, NormalizedUser>;
  roles: Record<string, NormalizedRole>;
  channels: Record<string, NormalizedChannel>;
  archivedChannelIds: Set<string>;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function rgbCss(rgb: [number, number, number]): string | null {
  if (rgb[0] === 0 && rgb[1] === 0 && rgb[2] === 0) return null;
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function renderInline(escaped: string, ctx: MarkdownContext): string {
  const tokens: string[] = [];
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000TOK${idx}\u0000`;
  };

  // Inline code
  let out = escaped.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code class="short-code">${code}</code>`));

  // Markdown links [label](https://...)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (full, label, rawUrl) => {
    const safe = sanitizeHref(rawUrl.replaceAll("&amp;", "&"));
    if (!safe) return full;
    return stash(
      `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`
    );
  });

  // Bare URLs
  out = out.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (full, lead, rawUrl) => {
    const cleaned = rawUrl.replace(/[.,!?;:]+$/, "");
    const trail = rawUrl.slice(cleaned.length);
    const safe = sanitizeHref(cleaned.replaceAll("&amp;", "&"));
    if (!safe) return full;
    return `${lead}${stash(
      `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleaned)}</a>`
    )}${trail}`;
  });

  // Discord mentions (escaped as &lt;@...&gt;)
  out = out.replace(/&lt;@!?(\d+)&gt;/g, (_, uid) => {
    const u = ctx.users[uid];
    const label = u ? `@${u.displayName || u.name}` : `@${uid}`;
    const title = u ? `${u.name} (${uid})` : uid;
    return stash(`<span class="mention" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`);
  });

  out = out.replace(/&lt;@&amp;(\d+)&gt;/g, (_, rid) => {
    const r = ctx.roles[rid];
    const label = r ? `@${r.name}` : `@role-${rid}`;
    const color = r ? rgbCss(r.primaryColor) : null;
    const style = color ? ` style="color: ${color}; border-color: ${color};"` : "";
    return stash(`<span class="mention mention-role"${style}>${escapeHtml(label)}</span>`);
  });

  out = out.replace(/&lt;#(\d+)&gt;/g, (_, cid) => {
    const ch = ctx.channels[cid];
    const label = ch ? `#${ch.name}` : `#${cid}`;
    if (ctx.archivedChannelIds.has(cid)) {
      const href = archivePath(ctx.archiveSlug, cid);
      return stash(`<a class="mention" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`);
    }
    return stash(`<span class="mention">${escapeHtml(label)}</span>`);
  });

  out = out.replace(/&lt;(a?):([a-zA-Z0-9_]+):(\d+)&gt;/g, (_, anim, name, eid) => {
    const ext = anim === "a" ? "gif" : "png";
    const url = `https://cdn.discordapp.com/emojis/${eid}.${ext}?size=48`;
    return stash(
      `<img class="inline-emoji" src="${url}" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:" loading="lazy" />`
    );
  });

  out = out.replace(/(^|\s)(@everyone|@here)\b/g, (_, lead, tag) => {
    return `${lead}${stash(`<span class="mention mention-mass">${tag}</span>`)}`;
  });

  // Formatting
  out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__(.+?)__/g, "<u>$1</u>");
  out = out.replace(/~~(.+?)~~/g, "<del>$1</del>");
  out = out.replace(/\|\|(.+?)\|\|/g, '<span class="spoiler" tabindex="0">$1</span>');
  out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<em>$1</em>");
  out = out.replace(/(?<![a-zA-Z0-9_])_([^_\n]+)_(?![a-zA-Z0-9_])/g, "<em>$1</em>");

  return out.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
}

export function renderDiscordMarkdown(raw: string, ctx: MarkdownContext): string {
  if (!raw) return "";

  const codeBlocks: string[] = [];
  const withStashedCode = raw.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : "";
    codeBlocks.push(`<pre class="code-block"${langAttr}><code>${escapeHtml(code.trimEnd())}</code></pre>`);
    return `\u0000CODEBLK${idx}\u0000`;
  });

  const lines = escapeHtml(withStashedCode).split(/\r?\n/);
  const htmlParts: string[] = [];
  let quoteBuf: string[] = [];
  let listBuf: string[] = [];

  const flushQuote = () => {
    if (quoteBuf.length === 0) return;
    htmlParts.push(`<blockquote class="quote msg-quote">${quoteBuf.join("<br />")}</blockquote>`);
    quoteBuf = [];
  };

  const flushList = () => {
    if (listBuf.length === 0) return;
    htmlParts.push(`<ul class="msg-list">${listBuf.map((li) => `<li>${li}</li>`).join("")}</ul>`);
    listBuf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const blkMatch = /^\u0000CODEBLK(\d+)\u0000$/.exec(trimmed);
    if (blkMatch) {
      flushQuote();
      flushList();
      htmlParts.push(codeBlocks[Number(blkMatch[1])] ?? "");
      continue;
    }

    if (line.startsWith("&gt; ") || line === "&gt;") {
      flushList();
      const inner = line === "&gt;" ? "" : line.slice(5);
      quoteBuf.push(renderInline(inner, ctx));
      continue;
    }
    flushQuote();

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length + 2; // h3-h5 inside messages
      htmlParts.push(`<h${level} class="msg-heading">${renderInline(headingMatch[2], ctx)}</h${level}>`);
      continue;
    }

    const listMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (listMatch) {
      listBuf.push(renderInline(listMatch[1], ctx));
      continue;
    }
    flushList();

    if (trimmed === "") {
      htmlParts.push('<div class="msg-spacer"></div>');
    } else {
      htmlParts.push(`<p class="msg-line">${renderInline(line, ctx)}</p>`);
    }
  }

  flushQuote();
  flushList();

  return htmlParts
    .join("")
    .replace(/\u0000CODEBLK(\d+)\u0000/g, (_, idx) => codeBlocks[Number(idx)] ?? "");
}
