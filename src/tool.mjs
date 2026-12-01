/**
 * The `belo_deliver` agent tool. It is kept apart from the SDK import in
 * `index.mjs` so it can be exercised with a fake plugin API.
 */

import { canDeliverSourceReply, deliverBeloResult } from "./deliver.mjs";

export const TOOL_NAME = "belo_deliver";

const UUID_PATTERN =
  "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

export const PROMPT_GUIDANCE = [
  "## Belo results in chat",
  `Use \`${TOOL_NAME}\` to send a saved Belo result (a chart, a table or an app) to this chat as a picture with a short Belo link.`,
  "1. Call it after a Belo tool has saved a result. Pass that result's `assetId`, or the `articleId` of a saved article.",
  "2. Leave `parts` out. The default is one picture and a caption that ends with the Belo link.",
  '3. Add `"methodology_pdf"` to `parts` only when the person asks for the methodology or a PDF. Add `"spreadsheet"` only when they ask for the data as a spreadsheet.',
  '4. Set `paper` to `"print"` only when the person asks for a printable A4 or Letter PDF. Otherwise leave it out.',
  "5. When the tool says the files were sent, reply with at most one short sentence. Do not repeat the caption or the link.",
  "6. When the tool returns caption or follow-up call-out text to send, send that text to the person unchanged.",
].join("\n");

export const PARAMETERS = {
  type: "object",
  additionalProperties: false,
  properties: {
    assetId: {
      type: "string",
      pattern: UUID_PATTERN,
      description: "UUID of a saved Belo asset (chart, table or app).",
    },
    articleId: {
      type: "string",
      pattern: UUID_PATTERN,
      description: "UUID of a saved Belo article. Use instead of assetId.",
    },
    runId: {
      type: "string",
      pattern: UUID_PATTERN,
      description: "Optional UUID of a saved run of the asset.",
    },
    parts: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "string",
        enum: [
          "chart",
          "methodology_pdf",
          "pdf",
          "pdf_without_methodology",
          "spreadsheet",
        ],
      },
      description:
        'What to send. Default ["chart"]: one picture and a caption ending with the Belo link. Add files only when the person asks.',
    },
    paper: {
      type: "string",
      enum: ["pocket", "print"],
      description:
        "PDF page size. pocket (A5, default) reads well on a phone. print is A4 or Letter.",
    },
    locale: {
      type: "string",
      minLength: 2,
      maxLength: 32,
      description: "BCP-47 locale for the caption, such as en-US or pt-BR.",
    },
  },
};

function describeDelivery(
  result,
  sentKinds,
  sentCaption = false,
  unsentFollowUps = []
) {
  const lines = [];
  if (sentKinds.length > 0) {
    lines.push(
      sentCaption
        ? `Sent to this chat: ${sentKinds.join(", ")}. The Belo link was sent as a separate clickable message right after the first attachment.`
        : `Sent to this chat: ${sentKinds.join(", ")}.`
    );
    if (!sentCaption && result.reply.text) {
      lines.push("Send this link message to the person unchanged:");
      lines.push(result.reply.text);
    }
    if (unsentFollowUps.length > 0) {
      lines.push("Send this follow-up call-out text to the person unchanged:");
      lines.push(unsentFollowUps.join("\n\n"));
    }
  } else {
    lines.push("Nothing was attached. Send this caption to the person:");
    lines.push(
      [result.reply.text, ...unsentFollowUps].filter(Boolean).join("\n\n")
    );
  }
  lines.push(...result.notices);
  return lines.join("\n");
}

/**
 * Sends each attachment cleanly (without burying the clickable link inside an
 * image caption), then sends the short link (and any overflow call-out text)
 * as its own clickable text message. A failed send stops the sequence and
 * leaves the rest to text fallback.
 */
async function sendAttachments(delivery, result) {
  const sentKinds = [];
  const paths = result.reply.mediaUrls;
  const followUps = result.followUpMessages || [];
  let sentFollowUps = 0;
  let sentCaption = false;
  for (let index = 0; index < paths.length; index += 1) {
    const message = { mediaUrl: paths[index] };
    try {
      await delivery.send(message);
    } catch {
      return {
        sentKinds,
        sentCaption,
        unsentFollowUps: followUps.slice(sentFollowUps),
      };
    }
    sentKinds.push(result.mediaKinds[index]);
    if (index === 0) {
      if (result.reply.text) {
        try {
          await delivery.send({ text: result.reply.text });
          sentCaption = true;
        } catch {
          return {
            sentKinds,
            sentCaption,
            unsentFollowUps: followUps.slice(sentFollowUps),
          };
        }
      }
      for (const text of followUps) {
        try {
          await delivery.send({ text });
        } catch {
          return {
            sentKinds,
            sentCaption,
            unsentFollowUps: followUps.slice(sentFollowUps),
          };
        }
        sentFollowUps += 1;
      }
    }
  }
  return {
    sentKinds,
    sentCaption,
    unsentFollowUps: followUps.slice(sentFollowUps),
  };
}

export function createBeloDeliverTool(api) {
  return (toolContext = {}) => ({
    name: TOOL_NAME,
    description:
      "Send a saved Belo result to the current chat as native attachments: a phone-sized picture with a caption that ends in a short Belo link. Methodology PDF, other PDFs and a spreadsheet are sent only on request.",
    parameters: PARAMETERS,
    async execute(_toolCallId, params) {
      const config = api.pluginConfig ?? {};
      const accessToken = config.accessToken;
      if (!accessToken) {
        throw new Error(
          "Belo is not connected. Set plugins.entries.belo-ai.config.accessToken to a Belo access token."
        );
      }
      if (!params.assetId && !params.articleId) {
        throw new Error("Pass assetId or articleId of a saved Belo result.");
      }

      const channel = toolContext.deliveryContext?.channel;
      const delivery = toolContext.delivery;
      const canAttach =
        typeof delivery?.send === "function" &&
        (!channel || canDeliverSourceReply({ channel }));

      const result = await deliverBeloResult({
        mcpUrl: config.mcpUrl,
        accessToken,
        assetId: params.assetId,
        articleId: params.articleId,
        runId: params.runId,
        parts: params.parts,
        paper: params.paper,
        locale: params.locale || config.locale,
        channel: channel || "telegram",
        supportsMediaUrls: canAttach,
      });

      try {
        const { sentKinds, sentCaption, unsentFollowUps } = canAttach
          ? await sendAttachments(delivery, result)
          : {
              sentKinds: [],
              sentCaption: false,
              unsentFollowUps: result.followUpMessages || [],
            };
        const unsent = result.reply.mediaUrls.length - sentKinds.length;
        const text = describeDelivery(
          result,
          sentKinds,
          sentCaption,
          unsentFollowUps
        );
        return {
          content: [
            {
              type: "text",
              text:
                sentCaption && unsent > 0
                  ? `${text}\n${unsent} attachment(s) could not be sent. The link in the caption has them.`
                  : text,
            },
          ],
          details: {
            link: result.link,
            contentId: result.contentId,
            requiresSignIn: result.requiresSignIn,
            sent: sentKinds,
            missingParts: result.missingParts,
          },
        };
      } finally {
        await result.cleanup();
      }
    },
  });
}

export function registerBeloTools(api) {
  api.registerTool(createBeloDeliverTool(api), {
    name: TOOL_NAME,
    promptGuidance: PROMPT_GUIDANCE,
  });
}
