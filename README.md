# Belo AI for OpenClaw

**Data analysis you can verify.** OpenClaw gives you one agent in the chat apps you already use, with your own model and your own tools. Belo AI gives that agent instant access to **Belo Lake** and your own data, plus a native delivery path so every chart, table, or app arrives in Telegram with traceable sources and code.

## Instant access to Belo Lake (zero database setup)

Every connected Belo account gets immediate read access to **Belo Lake** in SQL, R, or Python — explore **Google Data Commons** and official statistics from **FRED**, **Eurostat**, the **OECD**, the **ECB**, the **BIS**, the **World Bank**, Brazil's **IBGE**, and **Banco Central do Brasil** without configuring API keys or schemas. You can also query your own CSV, Excel, Parquet, SPSS/Stata files, Google Drive/OneDrive folders, and connected PostgreSQL, MySQL, SQL Server, Oracle, ClickHouse, or BigQuery databases.

Ask in Telegram: *"What's happened to US unemployment since 2015? Chart FRED series UNRATE and send it here."* The agent replies with one phone-sized image carrying the title, subtitle, verified source credit, QR code, and any superscript-numbered caveats directly on the card, followed immediately by the clickable short Belo link as its own message. Tap the link to see the full data, sources, and executed code, or ask for the **pocket methodology PDF (A5)** and receive it in the same chat.

This package is a native OpenClaw plugin. It bundles the `belo` Skill (`./skills/belo/SKILL.md`), declares Belo's hosted Streamable HTTP OAuth MCP server (`https://belo.ai/mcp`), and registers the `belo_deliver` tool so images, PDFs, and spreadsheets arrive as native Telegram attachments.

## Install

```bash
openclaw plugins install @belo-ai/openclaw-belo
```

Until the package is on ClawHub, install from a local folder or a packed tarball:

```bash
cd integrations/openclaw
npm pack --pack-destination /tmp
openclaw plugins install npm-pack:/tmp/belo-ai-openclaw-belo-1.0.0.tgz --force --accept-capabilities
openclaw plugins inspect belo-ai --runtime --json
```

## Connect Belo

1. The plugin declares Belo's hosted MCP server (`https://belo.ai/mcp`, Streamable HTTP + OAuth) and bundles the `belo` Skill automatically. Authorize Belo in OpenClaw Settings → Connected MCP servers (or add an explicit CLI override if signing in from a terminal):

   ```bash
   openclaw mcp add belo --url https://belo.ai/mcp --transport streamable-http --auth oauth
   openclaw mcp login belo
   ```

2. **Required second step for native chat attachments (`belo_deliver`)**: OpenClaw's MCP OAuth token is held by the Gateway for MCP analysis tools, so `belo_deliver` uses a dedicated Belo access token to fetch and attach rendered images and PDFs. Create a time-limited API key in Belo under **Settings → Security → API keys** with the `mcp:read` scope and add it to the plugin config:

   ```json5
   {
     plugins: {
       entries: {
         "belo-ai": { config: { accessToken: "<your Belo access token>", locale: "en-US" } }
       }
     }
   }
   ```

   The token is never written into chat.

The tool is required, so it is available once the plugin is enabled. To limit it, use `tools.allow` or `tools.deny` as for any plugin tool.

## What `belo_deliver` does

| Input | Meaning |
|---|---|
| `assetId` or `articleId` | The saved Belo result to send. One of the two is required. |
| `parts` | Default `["chart"]`: one phone-sized image (a chart, a table or an app) and a concise caption with the short Belo link (and formatted **Read before sharing** call-out when warnings exist). Add `methodology_pdf`, `pdf`, `pdf_without_methodology` or `spreadsheet` when the person asks. |
| `paper` | `pocket` (A5, default) or `print` (A4 or Letter by region). |
| `locale` | Caption language, for example `pt-BR`. |
| `runId` | A specific saved run of the asset. |

The tool calls Belo's `beloDeliver` over the MCP endpoint (passing the active `channel` so call-out formatting matches Telegram, WhatsApp, Slack, or Discord), writes the returned image and file blocks to a temporary folder, and sends them with `toolContext.delivery.send({ text, mediaUrl })`. The first message carries the image and its concise caption. When the methodology has warnings, the caption formats them under **Read before sharing**; if the full call-out exceeds 1,024 characters, the plugin sends the complete call-out verbatim in follow-up text right after the first attachment. Each requested file follows as its own attachment. The temporary folder is removed afterward, also when a send fails.

When the channel cannot take media, when OpenClaw gives no delivery capability for the turn, or when a send fails, the tool returns the caption and link as text and tells the agent to pass it on. A file held back by size limits is reported with the link, where it can be downloaded. Belo's `parts[].url` is always empty, so the plugin never fetches anything by URL.

Delivery never changes who can open a result. Private results stay private under the workspace's existing permissions, without extra sign-in notices in the caption. Anything shown in a group chat is visible to that whole group.

## Prompt guidance

The plugin registers `promptGuidance`, which OpenClaw adds to the system prompt only while `belo_deliver` is callable. It gives the agent six short steps, so weaker models can follow it: send after a result is saved, leave `parts` out by default, add a PDF only on request, use `print` paper only when asked, keep the reply after sending to one sentence, and pass the caption on unchanged when nothing was attached.

## Channels

- **Telegram** is the channel demonstrated and tested for this kit. Images arrive as photos and files as documents.
- **WhatsApp**: OpenClaw's WhatsApp channel runs on WhatsApp Web (Baileys). The tool uses the same delivery path there. For the official WhatsApp Cloud API, Belo works with Hermes Agent.
- **Other channels** that OpenClaw lists for media delivery (Slack, Discord) use the same path. They are not tested in this kit.

## Files

| Path | Purpose |
|---|---|
| `openclaw.plugin.json` | Manifest declaring `belo_deliver`, bundled `skills`, and `mcpServers.belo`. |
| `package.json` | npm metadata and the `openclaw` block (entry, compatibility, build). |
| `src/index.mjs` | `definePluginEntry` with one `register(api)`. |
| `src/tool.mjs` | The `belo_deliver` tool and its prompt guidance. |
| `src/deliver.mjs` | Calls Belo, writes media, builds the reply. |
| `src/client.mjs` | Minimal Streamable HTTP MCP client for `beloDeliver`. |
| `skills/belo/SKILL.md` | Bundled `belo` workflow skill synced from Belo's single skill source. |
| `assets/icon.png` | The Belo "b." mark for catalogs and install cards. |
| `assets/activity.svg` | Monochrome mark for tool calls in chat. |

## Develop and check

```bash
cd integrations/openclaw
node --test test/index.test.mjs
npx clawhub@0.27.0 package validate .
```

Publishing to ClawHub (`clawhub package publish`) is the owner's action after a live Telegram test.
