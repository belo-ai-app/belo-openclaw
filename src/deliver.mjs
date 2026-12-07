/**
 * Delivery helpers for the Belo AI OpenClaw plugin.
 *
 * OpenClaw MCP tool results do not automatically turn into outbound Telegram
 * or WhatsApp media attachments. These helpers call Belo's shared `/mcp`
 * `beloDeliver` tool with the user's Belo access token, write the inline image
 * and embedded file blocks it returns to a temporary folder, and build an
 * OpenClaw reply payload (`text` plus ordered `mediaUrls`).
 */

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { callBeloDeliver } from "./client.mjs";

export const TELEGRAM_CAPTION_LIMIT = 1024;
// The image and its short link. Documents are requested by name.
export const DEFAULT_PARTS = ["chart"];
export const SUPPORTED_MEDIA_CHANNELS = new Set([
  "telegram",
  "whatsapp",
  "slack",
  "discord",
]);

const WHATSAPP_BRIDGE_NOTICE =
  "OpenClaw's WhatsApp channel uses WhatsApp Web (Baileys). For business WhatsApp Cloud API delivery, use Hermes Agent.";

/**
 * Checks whether the active OpenClaw reply context can deliver outbound media
 * attachments directly back to the originating chat channel.
 */
export function canDeliverSourceReply(context = {}) {
  const channel = String(context.channel || "")
    .toLowerCase()
    .trim();
  if (!channel || !SUPPORTED_MEDIA_CHANNELS.has(channel)) {
    return false;
  }
  if (context.supportsMediaUrls === false) {
    return false;
  }
  if (context.allowOutboundMedia === false) {
    return false;
  }
  return true;
}

function clampCaption(text, limit = TELEGRAM_CAPTION_LIMIT) {
  const trimmed = String(text || "").trim();
  if (trimmed.length <= limit) {
    return trimmed;
  }
  return `${trimmed.slice(0, limit - 1).trimEnd()}…`;
}

function safeFilename(name, fallback) {
  const base = path.basename(String(name || "").trim());
  const cleaned = base.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

/**
 * Writes the inline blocks of a `beloDeliver` tool result to `mediaDir`, in
 * the order Belo returned them (chart image first, then the methodology PDF
 * and any other embedded file). Parts that were not returned inline are never
 * fetched from a URL.
 */
export async function writeInlineMedia(toolResult, mediaDir) {
  const parts = Array.isArray(toolResult?.structuredContent?.parts)
    ? toolResult.structuredContent.parts
    : [];
  const blocks = Array.isArray(toolResult?.content) ? toolResult.content : [];
  const files = [];
  let imageCount = 0;
  let nextImagePart = 0;

  for (const block of blocks) {
    let bytes = null;
    let part = null;
    let fallbackName = "";
    if (block?.type === "image" && typeof block.data === "string") {
      while (nextImagePart < parts.length) {
        const candidate = parts[nextImagePart++];
        if (
          candidate?.inline &&
          String(candidate.mimeType || "").startsWith("image/")
        ) {
          part = candidate;
          break;
        }
      }
      imageCount += 1;
      bytes = block.data;
      fallbackName = `${part?.kind || "chart"}-${imageCount}.png`;
    } else if (
      block?.type === "resource" &&
      typeof block.resource?.blob === "string"
    ) {
      part = parts.find(
        (entry) => entry?.uri && entry.uri === block.resource.uri
      );
      bytes = block.resource.blob;
      fallbackName =
        block.resource._meta?.title ||
        `${part?.kind || "file"}-${files.length + 1}`;
    }
    if (bytes === null) {
      continue;
    }
    const filename = safeFilename(
      part?.filename || fallbackName,
      `file-${files.length + 1}`
    );
    const filePath = path.join(mediaDir, filename);
    await writeFile(filePath, bytes, "base64");
    files.push({ kind: part?.kind || null, path: filePath });
  }
  return files;
}

/**
 * Builds the OpenClaw reply from `beloDeliver`'s `structuredContent` and the
 * local paths of its inline media. The chat text is Belo's caption, which
 * already contains the canonical link. Operational notes for the host stay in
 * `notices` and never enter the chat text.
 */
export function formatOpenClawReply(
  structuredContent,
  mediaPaths = [],
  options = {}
) {
  if (!structuredContent || structuredContent.format !== "belo.deliver.v1") {
    throw new Error("Expected a belo.deliver.v1 structured payload.");
  }
  const channel = String(options.channel || "telegram")
    .toLowerCase()
    .trim();
  const parts = Array.isArray(structuredContent.parts)
    ? structuredContent.parts
    : [];
  const heldBackKinds = parts
    .filter((part) => part?.status === "offloaded")
    .map((part) => part.kind);
  const requiresSignIn = Boolean(structuredContent.requiresSignIn);
  const followUpMessages = Array.isArray(structuredContent.followUpMessages)
    ? structuredContent.followUpMessages
        .map((entry) => String(entry || "").trim())
        .filter(Boolean)
    : [];

  const notices = [
    heldBackKinds.length > 0
      ? `Not attached because of size limits (${heldBackKinds.join(", ")}). The caption link offers them on the Belo page.`
      : null,
    channel === "whatsapp" ? WHATSAPP_BRIDGE_NOTICE : null,
  ].filter(Boolean);

  return {
    reply: {
      text: clampCaption(structuredContent.caption),
      mediaUrls: mediaPaths,
    },
    followUpMessages,
    link: structuredContent.link || null,
    contentId: structuredContent.contentId || null,
    requiresSignIn,
    missingParts: structuredContent.missingParts || [],
    notices,
  };
}

/**
 * End-to-end OpenClaw reply action: calls `beloDeliver` on Belo's shared
 * `/mcp` endpoint and returns the reply payload. When the channel can attach
 * media, the inline files are written to a fresh temporary folder; the host
 * sends `reply` and then calls `cleanup()` (also safe on send failure) to
 * remove that folder. When it cannot attach, no files are written.
 */
export async function deliverBeloResult({
  mcpUrl,
  accessToken,
  assetId,
  articleId,
  runId,
  parts = DEFAULT_PARTS,
  paper,
  locale = "en-US",
  channel = "telegram",
  supportsMediaUrls = true,
  allowOutboundMedia = true,
  mediaRoot = path.join(tmpdir(), "belo-openclaw"),
  fetchImpl,
}) {
  const normalizedChannel = String(channel || "")
    .toLowerCase()
    .trim();
  const toolResult = await callBeloDeliver({
    mcpUrl,
    accessToken,
    args: {
      ...(assetId ? { assetId } : {}),
      ...(articleId ? { articleId } : {}),
      ...(runId ? { runId } : {}),
      parts,
      locale,
      ...(SUPPORTED_MEDIA_CHANNELS.has(normalizedChannel)
        ? { channel: normalizedChannel }
        : {}),
      ...(paper ? { paper } : {}),
    },
    fetchImpl,
  });

  const result = formatOpenClawReply(toolResult.structuredContent, [], {
    channel,
  });
  let mediaDir = null;
  const mediaKinds = [];
  if (
    canDeliverSourceReply({ channel, supportsMediaUrls, allowOutboundMedia })
  ) {
    const prefix = path.join(mediaRoot, "deliver-");
    try {
      mediaDir = await mkdtemp(prefix);
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      await mkdir(mediaRoot, { recursive: true });
      mediaDir = await mkdtemp(prefix);
    }
    try {
      for (const file of await writeInlineMedia(toolResult, mediaDir)) {
        result.reply.mediaUrls.push(file.path);
        mediaKinds.push(file.kind || "file");
      }
    } catch (error) {
      await rm(mediaDir, { recursive: true, force: true });
      throw error;
    }
  }

  return {
    ...result,
    mediaKinds,
    cleanup: async () => {
      if (mediaDir) {
        await rm(mediaDir, { recursive: true, force: true });
      }
    },
  };
}
