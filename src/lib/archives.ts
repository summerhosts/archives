import fs from "node:fs";
import path from "node:path";
import type {
  ArchiveFormat,
  NormalizedArchive,
  NormalizedArchivedChannel,
  NormalizedAttachment,
  NormalizedChannel,
  NormalizedEmbed,
  NormalizedGuild,
  NormalizedMessage,
  NormalizedReaction,
  NormalizedRole,
  NormalizedUser,
} from "../types/archive";
import { resolveMedia } from "./media";

const ARCHIVES_ROOT = process.cwd();
const DISCORD_EPOCH_MS = 1420070400000n;
const IGNORED_DIRS = new Set([".git", "node_modules", "dist", ".astro", "src", "public", ".github"]);

function quoteBareSnowflakes(rawJson: string): string {
  return rawJson.replace(/"(?:\\.|[^"\\])*"|(?<![.\d])(\d{15,})(?![.\d])/g, (match, digits) => {
    if (!digits) return match;
    return `"${digits}"`;
  });
}

export function snowflakeToMs(id: string): number {
  try {
    return Number((BigInt(id) >> 22n) + DISCORD_EPOCH_MS);
  } catch {
    return 0;
  }
}

export function snowflakeToIso(id: string): string | null {
  const ms = snowflakeToMs(id);
  return ms > 0 ? new Date(ms).toISOString() : null;
}

function unixSecondsToIso(sec: unknown): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return null;
  return new Date(Math.round(sec * 1000)).toISOString();
}

function parseFolderDateMs(folderName: string): { sortTimeMs: number; dateLabel: string } {
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(folderName);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return {
      sortTimeMs: Date.UTC(Number(y), Number(m) - 1, Number(d)),
      dateLabel: `${y}-${m}-${d}`,
    };
  }
  const dmyMatch = /^(\d{1,2})\s+(\d{1,2})\s+(\d{4})$/.exec(folderName);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const mm = m.padStart(2, "0");
    const dd = d.padStart(2, "0");
    return {
      sortTimeMs: Date.UTC(Number(y), Number(m) - 1, Number(d)),
      dateLabel: `${y}-${mm}-${dd}`,
    };
  }
  return { sortTimeMs: 0, dateLabel: folderName };
}

function compareSnowflakes(a: string, b: string): number {
  try {
    const ba = BigInt(a);
    const bb = BigInt(b);
    return ba < bb ? -1 : ba > bb ? 1 : 0;
  } catch {
    return a.localeCompare(b);
  }
}

function rgbTuple(val: unknown): [number, number, number] {
  if (Array.isArray(val) && val.length === 3) {
    return [Number(val[0]) || 0, Number(val[1]) || 0, Number(val[2]) || 0];
  }
  if (typeof val === "number") {
    return [(val >> 16) & 255, (val >> 8) & 255, val & 255];
  }
  return [0, 0, 0];
}

function permissionsFromLegacyObj(perms: Record<string, boolean | null> | undefined): string[] {
  if (!perms) return [];
  return Object.entries(perms)
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .sort();
}

function normalizeV2(folder: string, data: any): NormalizedArchive {
  const guilds: Record<string, NormalizedGuild> = {};
  for (const [gid, g] of Object.entries<any>(data.guilds || {})) {
    guilds[gid] = {
      id: gid,
      name: g.name || gid,
      description: g.description ?? null,
      ownerId: g.owner_id ?? null,
      createdAt: g.created_at ?? snowflakeToIso(gid),
      icon: resolveMedia(folder, g.icon),
      banner: resolveMedia(folder, g.banner),
      channelIds: g.channel_ids || [],
      roleIds: g.role_ids || [],
      memberIds: g.member_ids || [],
    };
  }

  const channels: Record<string, NormalizedChannel> = {};
  for (const [cid, ch] of Object.entries<any>(data.channels || {})) {
    channels[cid] = {
      id: cid,
      guildId: ch.guild_id ?? null,
      name: ch.name || cid,
      typeName: ch.type?.name || "text",
      typeId: Number(ch.type?.id ?? 0),
      position: Number(ch.position ?? 0),
      createdAt: ch.created_at ?? snowflakeToIso(cid),
      parentId: ch.parent_id ?? null,
      topic: ch.topic ?? null,
      nsfw: Boolean(ch.nsfw),
      slowmodeDelay: ch.slowmode_delay ?? null,
      childIds: ch.channel_ids || [],
    };
  }

  const roles: Record<string, NormalizedRole> = {};
  for (const [rid, r] of Object.entries<any>(data.roles || {})) {
    roles[rid] = {
      id: rid,
      guildId: r.guild_id,
      name: r.name,
      primaryColor: rgbTuple(r.primary_color),
      secondaryColor: r.secondary_color ? rgbTuple(r.secondary_color) : null,
      tertiaryColor: r.tertiary_color ? rgbTuple(r.tertiary_color) : null,
      createdAt: r.created_at ?? snowflakeToIso(rid),
      hoist: Boolean(r.hoist),
      mentionable: Boolean(r.mentionable),
      position: Number(r.position ?? 0),
      permissions: r.permissions || [],
      managed: Boolean(r.managed),
      memberIds: r.member_ids || [],
      icon: resolveMedia(folder, r.icon),
      unicodeEmoji: r.unicode_emoji ?? null,
    };
  }

  const users: Record<string, NormalizedUser> = {};
  for (const [uid, u] of Object.entries<any>(data.users || {})) {
    const guildProfiles: NormalizedUser["guildProfiles"] = {};
    for (const [gid, gp] of Object.entries<any>(u.guild_profiles || {})) {
      guildProfiles[gid] = {
        nickname: gp.nickname ?? null,
        joinedAt: gp.joined_at ?? null,
        roleIds: gp.role_ids || [],
      };
    }
    users[uid] = {
      id: uid,
      name: u.name || uid,
      displayName: u.display_name ?? null,
      createdAt: u.created_at ?? snowflakeToIso(uid),
      bot: Boolean(u.bot),
      avatar: resolveMedia(folder, u.avatar || u.avatar_url),
      guildProfiles,
    };
  }

  const archivedChannels: Record<string, NormalizedArchivedChannel> = {};
  let totalMessages = 0;
  let totalAttachments = 0;

  for (const [cid, chData] of Object.entries<any>(data.archived_channels || {})) {
    const messages: NormalizedMessage[] = (chData.messages || [])
      .map((m: any): NormalizedMessage => {
        const createdAt = m.created_at || snowflakeToIso(m.id) || new Date(0).toISOString();
        const timestampMs = Date.parse(createdAt) || snowflakeToMs(m.id);
        const attachments: NormalizedAttachment[] = (m.attachments || [])
          .map((att: any): NormalizedAttachment | null => {
            const media = resolveMedia(folder, att.path || att.url);
            if (!media) return null;
            return {
              id: String(att.id || ""),
              filename: att.filename ?? null,
              contentType: att.content_type ?? media.contentType,
              size: att.size ?? media.size,
              url: att.url ?? null,
              media,
              width: att.width ?? null,
              height: att.height ?? null,
              duration: att.duration ?? null,
              description: att.description ?? null,
            };
          })
          .filter((x: NormalizedAttachment | null): x is NormalizedAttachment => x !== null);

        totalAttachments += attachments.length;

        const embeds: NormalizedEmbed[] = (m.embeds || []).map((e: any): NormalizedEmbed => ({
          type: e.type || "rich",
          title: e.title ?? null,
          description: e.description ?? null,
          url: e.url ?? null,
          color: e.color ? rgbTuple(e.color) : null,
          timestamp: e.timestamp ?? null,
          author: e.author
            ? {
                name: e.author.name || "",
                url: e.author.url ?? null,
                iconUrl: e.author.icon_url ?? e.author.proxy_icon_url ?? null,
              }
            : null,
          provider: e.provider
            ? { name: e.provider.name ?? null, url: e.provider.url ?? null }
            : null,
          footer: e.footer
            ? {
                text: e.footer.text || "",
                iconUrl: e.footer.icon_url ?? e.footer.proxy_icon_url ?? null,
              }
            : null,
          thumbnailUrl: e.thumbnail?.url ?? e.thumbnail?.proxy_url ?? null,
          imageUrl: e.image?.url ?? e.image?.proxy_url ?? null,
          fields: (e.fields || []).map((f: any) => ({
            name: f.name || "",
            value: f.value || "",
            inline: Boolean(f.inline),
          })),
        }));

        const reactions: NormalizedReaction[] = (m.reactions || []).map((r: any) => ({
          emojiId: r.emoji?.id ?? null,
          emojiName: r.emoji?.name ?? null,
          animated: Boolean(r.emoji?.animated),
          count: Number(r.count ?? 0),
          burstCount: r.burst_count ?? null,
        }));

        return {
          id: String(m.id),
          channelId: String(m.channel_id || cid),
          guildId: m.guild_id ? String(m.guild_id) : chData.guild_id ?? null,
          authorId: String(m.author_id),
          authorFallbackName: null,
          authorFallbackDisplayName: null,
          createdAt,
          timestampMs,
          editedAt: m.edited_at ?? null,
          type: m.type || "default",
          pinned: Boolean(m.pinned),
          tts: Boolean(m.tts),
          content: m.content || "",
          attachments,
          embeds,
          stickers: m.stickers || [],
          reactions,
          flags: m.flags || [],
          reference: m.reference
            ? {
                messageId: m.reference.message_id ?? null,
                channelId: m.reference.channel_id ?? null,
                guildId: m.reference.guild_id ?? null,
                type: m.reference.type ?? null,
              }
            : null,
        };
      })
      .sort((a: NormalizedMessage, b: NormalizedMessage) => compareSnowflakes(a.id, b.id));

    totalMessages += messages.length;
    archivedChannels[cid] = {
      channelId: cid,
      guildId: chData.guild_id ?? null,
      messageCount: messages.length,
      messages,
    };
  }

  const defaultGuildId = Object.keys(guilds)[0] ?? null;
  const requestedOrder = (data.requested_channel_ids || []).filter(
    (id: string) => id in archivedChannels
  );
  const defaultChannelId = requestedOrder[0] ?? Object.keys(archivedChannels)[0] ?? null;
  const parsedDate = parseFolderDateMs(folder);
  const archivedAtMs = data.archived_at ? Date.parse(data.archived_at) : 0;

  const guildNames = Object.values(guilds).map((g) => g.name);
  return {
    slug: folder,
    title: guildNames.length > 0 ? `${guildNames.join(", ")} (${parsedDate.dateLabel})` : folder,
    format: "v2",
    dateLabel: parsedDate.dateLabel,
    sortTimeMs: archivedAtMs || parsedDate.sortTimeMs,
    archivedAt: data.archived_at ?? null,
    requestedChannelIds: data.requested_channel_ids || Object.keys(archivedChannels),
    guilds,
    channels,
    roles,
    users,
    archivedChannels,
    defaultGuildId,
    defaultChannelId,
    totalMessages,
    totalAttachments,
    sourceFile: `${folder}/archive.json`,
  };
}

function parseMarkdownHeaderMeta(mdPath: string): {
  channelName: string;
  channelId: string;
  guildName: string;
  guildId: string;
} | null {
  if (!fs.existsSync(mdPath)) return null;
  const firstLine = fs.readFileSync(mdPath, "utf-8").split(/\r?\n/, 1)[0] || "";
  const m = /^#\s+From\s+#(.+?)\s+\(`(\d+)`\)\s+in\s+(.+?)\s+\(`(\d+)`\)/.exec(firstLine.trim());
  if (!m) return null;
  return {
    channelName: m[1],
    channelId: m[2],
    guildName: m[3],
    guildId: m[4],
  };
}

function normalizeLegacyJson(folder: string, data: any): NormalizedArchive {
  const isV1 = "archive_started" in data;
  const format: ArchiveFormat = isV1 ? "v1" : "v0";
  const guildId = Object.keys(data).find((k) => k !== "archive_started");
  if (!guildId) {
    throw new Error(`No guild key found in ${folder}/archive.json`);
  }

  const g = data[guildId];
  const siblingMdMeta = parseMarkdownHeaderMeta(path.join(ARCHIVES_ROOT, folder, `${guildId}.md`));

  const channels: Record<string, NormalizedChannel> = {};
  const parentByChild: Record<string, string> = {};
  for (const ch of g.channels || []) {
    const cid = String(ch.id);
    if (Array.isArray(ch.channels)) {
      for (const childId of ch.channels) {
        parentByChild[String(childId)] = cid;
      }
    }
  }
  for (const ch of g.channels || []) {
    const cid = String(ch.id);
    channels[cid] = {
      id: cid,
      guildId,
      name: ch.name || cid,
      typeName: ch.type?.name || "text",
      typeId: Number(ch.type?.id ?? 0),
      position: Number(ch.position ?? 0),
      createdAt: unixSecondsToIso(ch.created_at) ?? snowflakeToIso(cid),
      parentId: parentByChild[cid] ?? null,
      topic: ch.topic ?? null,
      nsfw: Boolean(ch.nsfw),
      slowmodeDelay: ch.slowmode_delay ?? null,
      childIds: (ch.channels || []).map(String),
    };
  }

  const roles: Record<string, NormalizedRole> = {};
  const roleIds: string[] = [];
  for (const r of g.roles || []) {
    const rid = String(r.id);
    roleIds.push(rid);
    roles[rid] = {
      id: rid,
      guildId,
      name: r.name,
      primaryColor: rgbTuple(r.primary_color),
      secondaryColor: null,
      tertiaryColor: null,
      createdAt: unixSecondsToIso(r.created_at) ?? snowflakeToIso(rid),
      hoist: Boolean(r.hoist),
      mentionable: Boolean(r.mentionable),
      position: Number(r.position ?? 0),
      permissions: permissionsFromLegacyObj(r.permissions),
      managed: Boolean(r.managed),
      memberIds: (r.members || []).map(String),
      icon: resolveMedia(folder, r.display_icon_path),
      unicodeEmoji: null,
    };
  }

  const users: Record<string, NormalizedUser> = {};
  const memberIds: string[] = [];
  for (const mb of g.members || []) {
    const uid = String(mb.id);
    memberIds.push(uid);
    users[uid] = {
      id: uid,
      name: mb.name || uid,
      displayName: null,
      createdAt: unixSecondsToIso(mb.created_at) ?? snowflakeToIso(uid),
      bot: Boolean(mb.bot),
      avatar: resolveMedia(folder, mb.icon_path),
      guildProfiles: {
        [guildId]: {
          nickname: mb.nickname ?? null,
          joinedAt: unixSecondsToIso(mb.joined_at),
          roleIds: (mb.roles || []).map(String),
        },
      },
    };
  }

  const archivedChannels: Record<string, NormalizedArchivedChannel> = {};
  let totalMessages = 0;
  let totalAttachments = 0;

  for (const rawMsg of g.messages || []) {
    const msgId = String(rawMsg.id);
    const chId = rawMsg.channel
      ? String(rawMsg.channel)
      : siblingMdMeta?.channelId || "default";

    if (!(chId in channels)) {
      channels[chId] = {
        id: chId,
        guildId,
        name: siblingMdMeta && siblingMdMeta.channelId === chId ? siblingMdMeta.channelName : "news",
        typeName: "news",
        typeId: 5,
        position: 0,
        createdAt: snowflakeToIso(chId),
        parentId: null,
        topic: null,
        nsfw: false,
        slowmodeDelay: null,
        childIds: [],
      };
    }

    const author = rawMsg.author || {};
    const authorId = String(author.id || "0");
    if (!(authorId in users)) {
      users[authorId] = {
        id: authorId,
        name: author.name || authorId,
        displayName: null,
        createdAt: unixSecondsToIso(author.created_at) ?? snowflakeToIso(authorId),
        bot: Boolean(author.bot),
        avatar: null,
        guildProfiles: {},
      };
    } else if (!users[authorId].name && author.name) {
      users[authorId].name = author.name;
    }

    const attachments: NormalizedAttachment[] = (rawMsg.attachments || [])
      .map((rawAtt: string, idx: number): NormalizedAttachment | null => {
        const media = resolveMedia(folder, rawAtt);
        if (!media) return null;
        const filename = (media.canonicalPath || rawAtt).split("/").pop() || null;
        return {
          id: `${msgId}-${idx}`,
          filename,
          contentType: media.contentType,
          size: media.size,
          url: null,
          media,
          width: null,
          height: null,
          duration: null,
          description: null,
        };
      })
      .filter((x: NormalizedAttachment | null): x is NormalizedAttachment => x !== null);

    totalAttachments += attachments.length;
    const timestampMs = snowflakeToMs(msgId);
    const createdAt = new Date(timestampMs).toISOString();

    const msg: NormalizedMessage = {
      id: msgId,
      channelId: chId,
      guildId,
      authorId,
      authorFallbackName: author.name ?? null,
      authorFallbackDisplayName: null,
      createdAt,
      timestampMs,
      editedAt: null,
      type: "default",
      pinned: false,
      tts: false,
      content: rawMsg.content || "",
      attachments,
      embeds: [],
      stickers: [],
      reactions: [],
      flags: [],
      reference: null,
    };

    if (!(chId in archivedChannels)) {
      archivedChannels[chId] = {
        channelId: chId,
        guildId,
        messageCount: 0,
        messages: [],
      };
    }
    archivedChannels[chId].messages.push(msg);
  }

  for (const ch of Object.values(archivedChannels)) {
    ch.messages.sort((a, b) => compareSnowflakes(a.id, b.id));
    ch.messageCount = ch.messages.length;
    totalMessages += ch.messageCount;
  }

  const guilds: Record<string, NormalizedGuild> = {
    [guildId]: {
      id: guildId,
      name: g.name || siblingMdMeta?.guildName || guildId,
      description: g.description ?? null,
      ownerId: null,
      createdAt: snowflakeToIso(guildId),
      icon: resolveMedia(folder, g.icon_path),
      banner: resolveMedia(folder, g.banner_path),
      channelIds: Object.keys(channels),
      roleIds,
      memberIds,
    },
  };

  const parsedDate = parseFolderDateMs(folder);
  const archivedAt = unixSecondsToIso(data.archive_started);
  const archivedAtMs = archivedAt ? Date.parse(archivedAt) : 0;

  return {
    slug: folder,
    title: `${guilds[guildId].name} (${parsedDate.dateLabel})`,
    format,
    dateLabel: parsedDate.dateLabel,
    sortTimeMs: archivedAtMs || parsedDate.sortTimeMs,
    archivedAt,
    requestedChannelIds: Object.keys(archivedChannels),
    guilds,
    channels,
    roles,
    users,
    archivedChannels,
    defaultGuildId: guildId,
    defaultChannelId: Object.keys(archivedChannels)[0] ?? null,
    totalMessages,
    totalAttachments,
    sourceFile: `${folder}/archive.json`,
  };
}

function normalizeMarkdownArchive(fileName: string): NormalizedArchive {
  const fullPath = path.join(ARCHIVES_ROOT, fileName);
  const raw = fs.readFileSync(fullPath, "utf-8");
  const lines = raw.split(/\r?\n/);
  const stem = path.basename(fileName, ".md");
  const slug = stem.toLowerCase().replace(/\s+/g, "-");

  const headerMeta = parseMarkdownHeaderMeta(fullPath);
  const guildId = headerMeta?.guildId || stem;
  const guildName = headerMeta?.guildName || stem;
  const channelId = headerMeta?.channelId || "announcements";
  const channelName = headerMeta?.channelName || "announcements";

  const users: Record<string, NormalizedUser> = {};
  const messages: NormalizedMessage[] = [];
  let totalAttachments = 0;

  let i = 0;
  if (lines[0]?.startsWith("# ")) i = 1;

  while (i < lines.length) {
    const line = lines[i];
    const dateMatch = /^\*\*<DateDisplay timestamp="(\d+)" \/>\*\*\s*$/.exec(line.trim());
    if (!dateMatch) {
      i++;
      continue;
    }

    const timestampMs = Number(dateMatch[1]);
    i++;
    let displayName = "Unknown";
    let username = "unknown";
    let authorId = "0";

    if (i < lines.length) {
      const authorMatch = /^_(.+?)\s+\(([^,]+),\s+`(\d+)`\)_\s*$/.exec(lines[i].trim());
      if (authorMatch) {
        displayName = authorMatch[1];
        username = authorMatch[2];
        authorId = authorMatch[3];
        i++;
      }
    }

    const bodyLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (/^\*\*<DateDisplay timestamp="\d+" \/>\*\*/.test(cur.trim())) {
        break;
      }
      if (cur.startsWith("> ")) {
        bodyLines.push(cur.slice(2));
      } else if (cur === ">") {
        bodyLines.push("");
      } else if (cur.trim() === "" && bodyLines.length > 0) {
        // Peek ahead: keep blank line only if next line is still blockquoted
        if (i + 1 < lines.length && lines[i + 1].startsWith(">")) {
          bodyLines.push("");
        }
      }
      i++;
    }

    if (!(authorId in users)) {
      users[authorId] = {
        id: authorId,
        name: username,
        displayName: displayName !== username ? displayName : null,
        createdAt: snowflakeToIso(authorId),
        bot: false,
        avatar: null,
        guildProfiles: {},
      };
    }

    const attachments: NormalizedAttachment[] = [];
    const cleanedBodyLines: string[] = [];
    for (const bLine of bodyLines) {
      const imgOnly = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(bLine.trim());
      if (imgOnly) {
        const media = resolveMedia("", imgOnly[2]);
        if (media) {
          attachments.push({
            id: `${timestampMs}-${attachments.length}`,
            filename: imgOnly[1] || imgOnly[2].split("/").pop() || null,
            contentType: media.contentType,
            size: media.size,
            url: imgOnly[2],
            media,
            width: null,
            height: null,
            duration: null,
            description: imgOnly[1] || null,
          });
          totalAttachments++;
          continue;
        }
      }
      cleanedBodyLines.push(bLine);
    }

    const content = cleanedBodyLines
      .join("\n")
      .replace(/\\<(@|#|@&)/g, "<$1")
      .trim();

    const syntheticId = String((BigInt(timestampMs) - DISCORD_EPOCH_MS) << 22n);
    messages.push({
      id: syntheticId,
      channelId,
      guildId,
      authorId,
      authorFallbackName: username,
      authorFallbackDisplayName: displayName,
      createdAt: new Date(timestampMs).toISOString(),
      timestampMs,
      editedAt: null,
      type: "default",
      pinned: false,
      tts: false,
      content,
      attachments,
      embeds: [],
      stickers: [],
      reactions: [],
      flags: [],
      reference: null,
    });
  }

  messages.sort((a, b) => a.timestampMs - b.timestampMs);
  const lastMs = messages[messages.length - 1]?.timestampMs || 0;
  const dateLabel = lastMs ? new Date(lastMs).toISOString().slice(0, 10) : stem;

  const guilds: Record<string, NormalizedGuild> = {
    [guildId]: {
      id: guildId,
      name: guildName,
      description: `Markdown archive (${fileName})`,
      ownerId: null,
      createdAt: snowflakeToIso(guildId),
      icon: null,
      banner: null,
      channelIds: [channelId],
      roleIds: [],
      memberIds: Object.keys(users),
    },
  };

  const channels: Record<string, NormalizedChannel> = {
    [channelId]: {
      id: channelId,
      guildId,
      name: channelName,
      typeName: "news",
      typeId: 5,
      position: 0,
      createdAt: snowflakeToIso(channelId),
      parentId: null,
      topic: null,
      nsfw: false,
      slowmodeDelay: null,
      childIds: [],
    },
  };

  return {
    slug,
    title: `${guildName} (${stem})`,
    format: "md",
    dateLabel,
    sortTimeMs: lastMs,
    archivedAt: lastMs ? new Date(lastMs).toISOString() : null,
    requestedChannelIds: [channelId],
    guilds,
    channels,
    roles: {},
    users,
    archivedChannels: {
      [channelId]: {
        channelId,
        guildId,
        messageCount: messages.length,
        messages,
      },
    },
    defaultGuildId: guildId,
    defaultChannelId: channelId,
    totalMessages: messages.length,
    totalAttachments,
    sourceFile: fileName,
  };
}

let cachedArchives: NormalizedArchive[] | null = null;

export function getAllArchives(): NormalizedArchive[] {
  if (cachedArchives !== null) return cachedArchives;

  const results: NormalizedArchive[] = [];
  for (const dirent of fs.readdirSync(ARCHIVES_ROOT, { withFileTypes: true })) {
    if (dirent.isDirectory()) {
      if (IGNORED_DIRS.has(dirent.name) || dirent.name.startsWith(".")) continue;
      const jsonPath = path.join(ARCHIVES_ROOT, dirent.name, "archive.json");
      if (!fs.existsSync(jsonPath)) continue;
      const raw = fs.readFileSync(jsonPath, "utf-8");
      const parsed = JSON.parse(quoteBareSnowflakes(raw));
      if (parsed.schema_version === 2) {
        results.push(normalizeV2(dirent.name, parsed));
      } else {
        results.push(normalizeLegacyJson(dirent.name, parsed));
      }
    } else if (
      dirent.isFile() &&
      dirent.name.endsWith(".md") &&
      dirent.name !== "README.md"
    ) {
      results.push(normalizeMarkdownArchive(dirent.name));
    }
  }

  results.sort((a, b) => b.sortTimeMs - a.sortTimeMs || a.slug.localeCompare(b.slug));
  cachedArchives = results;
  return results;
}

export function getArchiveBySlug(slug: string): NormalizedArchive | undefined {
  return getAllArchives().find((a) => a.slug === slug);
}

export function archivePath(slug: string, childId?: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const encodedSlug = encodeURIComponent(slug);
  if (!childId) {
    return `${base}/${encodedSlug}/`;
  }
  return `${base}/${encodedSlug}/${encodeURIComponent(childId)}/`;
}
