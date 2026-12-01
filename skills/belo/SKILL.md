---
name: belo
description: Analyze public or connected data in Belo AI and send the chart, table or app to Telegram or WhatsApp as an image with a short Belo link. Methodology PDFs, full PDFs and spreadsheets on request.
---

# Belo AI for Chat Delivery (Hermes & OpenClaw)

Use Belo AI's connected MCP server (`https://belo.ai/mcp`) to query authorized sources or Belo Lake official datasets, save deterministic charts, and deliver phone-ready visual answers in chat.

## Workflow

1. **Analyze and save in Belo first.**
   - Run SQL, Python, or R with `beloRunCode`. Discover official public statistics in `dataSource: "belo-lake"` (`discover_datasets` / `discover_series`) first. When an official public JSON/CSV endpoint is not in Belo Lake, load it directly in Belo — via `beloRunCode` (Python or R) or directly as `data.url` in `beloVegaLite` — so Belo records live source provenance instead of hard-coding numbers in SQL.
   - Reconcile totals and completeness before computing shares or rankings (for example, verify all expected units are present and their counts sum to the official total).
   - Save charts with `beloVegaLite` (or `beloVega`) so the result has a pinned `assetId` and auditable methodology.
   - Chart the full category names from the data (`São Paulo`, never `SP`). Keep an explicit quantitative value axis with ticks and leave names unabbreviated; Belo fits labels, type, and value guides to a phone screen itself. Keep `title.subtitle` focused on the unit and scope (do not repeat a `Source:`/`Fonte:` credit line in the subtitle — Belo renders verified sources in the card footer).
   - Give every code and chart step a clear one-sentence `description` in the user's language explaining what was fetched or calculated (and the formula when computing shares or rates). Those sentences become the steps of the methodology PDF.
2. **Send it to the chat with `beloDeliver`.**
   - After saving a chart, a table or an app, or opening an existing saved asset, call `beloDeliver` with the `assetId` (or `articleId`), the user's `locale` (e.g. `en-US`, `pt-BR`), and the current `channel` (`"whatsapp"`, `"telegram"`, `"slack"`, or `"discord"`) so call-out formatting matches the chat app.
   - Leave `parts` out for the normal reply. The default is `["chart"]`: one phone-sized image of the chart, the table or the app (with any caveats printed directly under the visual as superscript-numbered footnotes), paired with the bare short link sent as a separate clickable message (never printed inside the image). A table arrives as an image of its first rows. People read these on a phone, so one image plus one clickable short link is the right answer to most requests.
   - Add files only when the person asks for them:
     - "the methodology", "how did you get this", "the code" → `["chart", "methodology_pdf"]`: the image plus a pocket PDF with the indexed methodology, sources and executed code.
     - "a PDF", "a report" → `["pdf"]`: one PDF with the result and its methodology. A table PDF opens with the table and shows its data summary on page two.
     - "just the chart as a PDF" → `["pdf_without_methodology"]`.
     - "the data", "a spreadsheet", "Excel" → add `"spreadsheet"`.
   - PDFs default to pocket pages (A5) for reading on a phone. Pass `paper: "print"` when the person wants to print or file it: the page becomes A4, or Letter for a North American `locale`.
   - `structuredContent.link` is the short link to the saved asset or article in Belo, where the reader finds the data, sources, executed code, downloads and comments. The image carries only a scannable QR code (no URL text inside the image), and the bare short link is sent separately as clickable chat text. When the image card is attached, caveats ride directly on the image as superscript-numbered footnotes so the text message stays just that short link without repeating the title, subtitle, sources, or adding any sign-in note.
   - `parts[].url` is always `null`. Parts arrive inline through the authenticated MCP connection: the image as a native `image` block and PDFs or spreadsheets as embedded `resource` blocks. Deliver those blocks. Never fetch a file from a URL, and never fetch the Belo page and send its HTML as a file.
3. **Visibility stays as it is.**
   - `beloDeliver` never changes who can open a result. Change visibility only when the user explicitly asks, by passing the returned `structuredContent.contentId` to Belo's existing publishing tools (`beloPublishArticle`, `beloUnpublishArticle`), and report the resulting audience.
   - Media sent into a group chat is visible to everyone in that group.

## Your own data, Secrets, Skills and Playbooks

- **Public data needs no setup.** Belo Lake is selected in every analysis.
- **Use a saved connection.** `beloListResources` lists the workspace's databases, MCP servers and Secrets. `beloSelectResources` adds one to the current analysis by reference. Then inspect it with `beloInspectDataSourceSchema` and query it with `beloQueryData` or `beloRunCode`.
- **Add a connection or a Secret.** `beloListSupportedSourceTypes` names the supported databases and cloud folders. `beloStartResourceSetup` returns a `setupUrl` to Belo's authenticated form. Send that link to the person and ask them to finish there, then call `beloResourceSetupStatus`. Never ask for a password, token or connection string in the chat, and never pass one to a tool.
- **API key connections.** Listing, selecting and adding connections or Secrets needs a Belo sign-in. With an API key these tools answer `oauth_sign_in_required`. Relay that message: the person signs in to Belo with OAuth in this host, or adds the connection in Belo under Settings. Analysis and delivery keep working with the API key.
- **Files.** `beloIngestHostFile` puts a file the person sent (up to 25 MiB) into the analysis.
- **Skills and Playbooks.** `beloLoadSkill` loads an enabled Belo Skill. `beloMetaSearch` finds the Playbooks, Chats and Library items the person can read. Create a private draft with `beloCreatePlaybook` and a stable `operationId`. Use `action.kind=data_refresh` with the saved Asset ID, or `ai_generation` with the person’s goal and output format. Include the requested schedule and IANA timezone. Send the returned `reviewUrl` so the person can edit, try and activate this exact Playbook in Belo. Report the returned status.
- **Tables and apps.** `beloRunAiTable` builds a research table with a source per cell, and `beloCreateApp` builds an interactive app. Both deliver the same way as a chart.

## Hermes `MEDIA:` Delivery Contract

Hermes caches image blocks returned by `beloDeliver` and reports them as `MEDIA:<exact-path>` lines. It saves embedded PDF and XLSX resource blobs into its document cache and reports them as `[MCP resource saved to <exact-path> ...]`. Both work the same with vision and text-only models.

- Emit one `MEDIA:<exact-path>` line in your reply for each cached image, PDF, or spreadsheet, copying the exact local path from either the `MEDIA:` line or the `[MCP resource saved to <path> ...]` marker.
- Order media lines consistently: **the image first**, then the **methodology PDF**, then any other requested PDF or spreadsheet.
- Send `structuredContent.caption` (the bare clickable short link) on its own line in your reply text so the recipient can tap it directly. Copy it character-for-character without repeating the chart/table title, subtitle, sources, or any sign-in reminder — the image card already shows the title, superscript-numbered footnotes, QR code, and sources.
- When the methodology has warnings, `structuredContent.readBeforeSharing` lists them and the chart, table, or app image prints them as superscript-numbered footnotes directly beneath the visual (so caveats travel with the image when forwarded). If caveats overflow the card or no image card is attached (for example, a PDF-only or spreadsheet-only reply), send every `structuredContent.followUpMessages` entry (or text call-out in `caption`) verbatim right after the link. Never remove, soften, or summarize them.
- The methodology PDF uses pocket-size (A5) pages that trace the result from its sources through each step, with selectable text and tappable source links.

## OpenClaw Delivery Contract

OpenClaw does not automatically attach raw MCP image blocks to outbound Telegram or WhatsApp replies.

- Use the `belo_deliver` tool from the `@belo-ai/openclaw-belo` plugin. It calls `beloDeliver`, sends the image cleanly on its own, sends the clickable short link (and any overflow caveats) as its own text message right after, and sends each requested file after it. When the channel cannot take media it returns the link text for you to send.
- Demonstrate OpenClaw on **Telegram**. OpenClaw's WhatsApp channel uses WhatsApp Web (Baileys). For business-grade WhatsApp delivery, use Hermes on the official WhatsApp Cloud API.

## Partial-Failure & Size-Limit Handling

- `beloDeliver` returns at most 2 images (<= 5 MB each, 1080 px wide and sized for a phone screen) and 4 inline items (<= 12 MB total).
- A part held back by these limits has `status: "offloaded"`. Tell the user it was too large to attach and point them to `structuredContent.link`, where the Belo page offers the downloads.
- If a single part fails (`missingParts`), still deliver the parts that succeeded and report which part could not be rendered.
