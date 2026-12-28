export type ArchiveFormat = "v2" | "v1" | "v0" | "md";

export interface ResolvedMedia {
  src: string;
  fallbackSrc: string | null;
  sha256: string | null;
  size: number | null;
  contentType: string | null;
  isVideo: boolean;
  canonicalPath: string | null;
}

export interface NormalizedGuild {
  id: string;
  name: string;
  description: string | null;
  ownerId: string | null;
  createdAt: string | null;
  icon: ResolvedMedia | null;
  banner: ResolvedMedia | null;
  channelIds: string[];
  roleIds: string[];
  memberIds: string[];
}

export interface NormalizedChannel {
  id: string;
  guildId: string | null;
  name: string;
  typeName: string;
  typeId: number;
  position: number;
  createdAt: string | null;
  parentId: string | null;
  topic: string | null;
  nsfw: boolean;
  slowmodeDelay: number | null;
  childIds: string[];
}

export interface NormalizedRole {
  id: string;
  guildId: string;
  name: string;
  primaryColor: [number, number, number];
  secondaryColor: [number, number, number] | null;
  tertiaryColor: [number, number, number] | null;
  createdAt: string | null;
  hoist: boolean;
  mentionable: boolean;
  position: number;
  permissions: string[];
  managed: boolean;
  memberIds: string[];
  icon: ResolvedMedia | null;
  unicodeEmoji: string | null;
}

export interface NormalizedUser {
  id: string;
  name: string;
  displayName: string | null;
  createdAt: string | null;
  bot: boolean;
  avatar: ResolvedMedia | null;
  guildProfiles: Record<
    string,
    {
      nickname: string | null;
      joinedAt: string | null;
      roleIds: string[];
    }
  >;
}

export interface NormalizedAttachment {
  id: string;
  filename: string | null;
  contentType: string | null;
  size: number | null;
  url: string | null;
  media: ResolvedMedia;
  width: number | null;
  height: number | null;
  duration: number | null;
  description: string | null;
}

export interface NormalizedEmbed {
  type: string;
  title: string | null;
  description: string | null;
  url: string | null;
  color: [number, number, number] | null;
  timestamp: string | null;
  author: {
    name: string;
    url: string | null;
    iconUrl: string | null;
  } | null;
  provider: {
    name: string | null;
    url: string | null;
  } | null;
  footer: {
    text: string;
    iconUrl: string | null;
  } | null;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  fields: Array<{
    name: string;
    value: string;
    inline: boolean;
  }>;
}

export interface NormalizedReaction {
  emojiId: string | null;
  emojiName: string | null;
  animated: boolean;
  count: number;
  burstCount: number | null;
}

export interface NormalizedMessage {
  id: string;
  channelId: string;
  guildId: string | null;
  authorId: string;
  authorFallbackName: string | null;
  authorFallbackDisplayName: string | null;
  createdAt: string;
  timestampMs: number;
  editedAt: string | null;
  type: string;
  pinned: boolean;
  tts: boolean;
  content: string;
  attachments: NormalizedAttachment[];
  embeds: NormalizedEmbed[];
  stickers: Array<{ id: string; name: string; format: string; url: string }>;
  reactions: NormalizedReaction[];
  flags: string[];
  reference: {
    messageId: string | null;
    channelId: string | null;
    guildId: string | null;
    type: string | null;
  } | null;
}

export interface NormalizedArchivedChannel {
  channelId: string;
  guildId: string | null;
  messageCount: number;
  messages: NormalizedMessage[];
}

export interface NormalizedArchive {
  slug: string;
  title: string;
  format: ArchiveFormat;
  dateLabel: string;
  sortTimeMs: number;
  archivedAt: string | null;
  requestedChannelIds: string[];
  guilds: Record<string, NormalizedGuild>;
  channels: Record<string, NormalizedChannel>;
  roles: Record<string, NormalizedRole>;
  users: Record<string, NormalizedUser>;
  archivedChannels: Record<string, NormalizedArchivedChannel>;
  defaultGuildId: string | null;
  defaultChannelId: string | null;
  totalMessages: number;
  totalAttachments: number;
  sourceFile: string;
}
