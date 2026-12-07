import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { access, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { callBeloDeliver } from "../src/client.mjs";
import {
  canDeliverSourceReply,
  deliverBeloResult,
  formatOpenClawReply,
  writeInlineMedia,
} from "../src/deliver.mjs";
import { registerBeloTools } from "../src/tool.mjs";

const ASSET_LINK = "https://belo.ai/a/11111111-1111-4111-8111-111111111111";
const CHART_BYTES = Buffer.from("89504e470d0a1a0a00ff80", "hex");
const PDF_BYTES = Buffer.from("255044462d312e370a00ff80", "hex");
const PDF_URI =
  "belo-attachment://deliver/pdf/cccccccccccccccc/brazil-unemployment-methodology.pdf";

const sampleStructured = {
  format: "belo.deliver.v1",
  itemKind: "asset",
  itemId: "11111111-1111-4111-8111-111111111111",
  runId: "22222222-2222-4222-8222-222222222222",
  caption: ASSET_LINK,
  link: ASSET_LINK,
  contentId: "44444444-4444-4444-8444-444444444444",
  requiresSignIn: false,
  parts: [
    {
      kind: "chart",
      status: "ready",
      mimeType: "image/png",
      bytes: CHART_BYTES.length,
      width: 1080,
      height: 1350,
      uri: null,
      filename: "brazil-unemployment-chart.png",
      inline: true,
      url: null,
    },
    {
      kind: "methodology_pdf",
      status: "ready",
      mimeType: "application/pdf",
      bytes: PDF_BYTES.length,
      uri: PDF_URI,
      filename: "brazil-unemployment-methodology.pdf",
      inline: true,
      url: null,
    },
  ],
  missingParts: [],
};

const sampleToolResult = {
  content: [
    { type: "text", text: sampleStructured.caption },
    {
      type: "image",
      data: CHART_BYTES.toString("base64"),
      mimeType: "image/png",
    },
    {
      type: "resource",
      resource: {
        uri: PDF_URI,
        mimeType: "application/pdf",
        blob: PDF_BYTES.toString("base64"),
        _meta: { title: "brazil-unemployment-methodology.pdf" },
      },
    },
  ],
  structuredContent: sampleStructured,
};

function rpcResponse(result) {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", id: "belo-openclaw-deliver", result }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

async function withTempDir(run) {
  const dir = await mkdtemp(path.join(tmpdir(), "belo-openclaw-test-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("callBeloDeliver rejects untrusted destinations before sending the bearer token", async () => {
  for (const mcpUrl of [
    "http://belo.ai/mcp",
    "https://notbelo.ai/mcp",
    "https://belo.ai.example.com/mcp",
    "http://127.0.0.1:3000/mcp",
  ]) {
    await assert.rejects(
      callBeloDeliver({
        mcpUrl,
        accessToken: "test-oauth-token",
        args: {},
        fetchImpl: () => assert.fail("must not send a request"),
      }),
      /mcpUrl must use HTTPS on belo\.ai/
    );
  }
});

test("callBeloDeliver accepts a Belo subdomain endpoint and refuses redirects", async () => {
  const mcpUrl = "https://eu.belo.ai/mcp";
  await assert.rejects(
    callBeloDeliver({
      mcpUrl,
      accessToken: "test-oauth-token",
      args: {},
      fetchImpl: (url, init) => {
        assert.equal(url, mcpUrl);
        assert.equal(init.headers.Authorization, "Bearer test-oauth-token");
        assert.equal(init.redirect, "error");
        return new Response(null, { status: 307 });
      },
    }),
    /HTTP 307/
  );
});

test("canDeliverSourceReply allows Telegram/WhatsApp and blocks unsupported or disabled channels", () => {
  assert.equal(canDeliverSourceReply({ channel: "telegram" }), true);
  assert.equal(canDeliverSourceReply({ channel: "whatsapp" }), true);
  assert.equal(
    canDeliverSourceReply({ channel: "telegram", supportsMediaUrls: false }),
    false
  );
  assert.equal(
    canDeliverSourceReply({ channel: "telegram", allowOutboundMedia: false }),
    false
  );
  assert.equal(canDeliverSourceReply({ channel: "sms" }), false);
});

test("writeInlineMedia writes the inline chart image and embedded methodology PDF in order", async () => {
  await withTempDir(async (dir) => {
    const files = await writeInlineMedia(sampleToolResult, dir);
    assert.deepEqual(
      files.map((file) => file.kind),
      ["chart", "methodology_pdf"]
    );
    assert.deepEqual(await readFile(files[0].path), CHART_BYTES);
    assert.equal(
      path.basename(files[1].path),
      "brazil-unemployment-methodology.pdf"
    );
    assert.deepEqual(await readFile(files[1].path), PDF_BYTES);
  });
});

test("writeInlineMedia skips offloaded image metadata and keeps block order and fallback filenames", async () => {
  await withTempDir(async (dir) => {
    const [, image, pdf] = sampleToolResult.content;
    const files = await writeInlineMedia(
      {
        content: [pdf, image, image],
        structuredContent: {
          parts: [
            { ...sampleStructured.parts[0], inline: false },
            { ...sampleStructured.parts[1], filename: null },
            { ...sampleStructured.parts[0], filename: "../new chart.png" },
          ],
        },
      },
      dir
    );
    assert.deepEqual(files, [
      {
        kind: "methodology_pdf",
        path: path.join(dir, pdf.resource._meta.title),
      },
      { kind: "chart", path: path.join(dir, "new-chart.png") },
      { kind: null, path: path.join(dir, "chart-2.png") },
    ]);
    assert.deepEqual(await readFile(files[0].path), PDF_BYTES);
    assert.deepEqual(await readFile(files[1].path), CHART_BYTES);
    assert.deepEqual(await readFile(files[2].path), CHART_BYTES);
  });
});

test("formatOpenClawReply returns the caption once and keeps host notices out of the chat text", () => {
  const result = formatOpenClawReply(
    { ...sampleStructured, requiresSignIn: true },
    ["/tmp/chart.png", "/tmp/methodology.pdf"],
    { channel: "whatsapp" }
  );
  assert.deepEqual(Object.keys(result.reply).sort(), ["mediaUrls", "text"]);
  assert.equal(result.reply.text, sampleStructured.caption);
  assert.equal(result.reply.text.split(ASSET_LINK).length - 1, 1);
  assert.equal(result.reply.text.includes(sampleStructured.contentId), false);
  assert.deepEqual(result.reply.mediaUrls, [
    "/tmp/chart.png",
    "/tmp/methodology.pdf",
  ]);
  assert.equal(result.link, ASSET_LINK);
  assert.equal(result.contentId, sampleStructured.contentId);
  assert.equal(result.requiresSignIn, true);
  assert.equal(
    result.notices.some((note) => note.includes("sign-in")),
    false
  );
  assert.ok(result.notices.some((note) => note.includes("Baileys")));
  assert.ok(
    result.notices.every(
      (note) =>
        !note.includes(ASSET_LINK) && !note.includes(sampleStructured.contentId)
    )
  );
  assert.equal("groupChatNotice" in result, false);
});

test("formatOpenClawReply reports parts held back by size limits as a host notice", () => {
  const result = formatOpenClawReply(
    {
      ...sampleStructured,
      parts: [
        sampleStructured.parts[0],
        {
          ...sampleStructured.parts[1],
          status: "offloaded",
          inline: false,
          uri: null,
        },
      ],
    },
    ["/tmp/chart.png"],
    { channel: "telegram" }
  );
  assert.deepEqual(result.reply.mediaUrls, ["/tmp/chart.png"]);
  assert.ok(result.notices.some((note) => note.includes("methodology_pdf")));
  assert.equal(result.reply.text, sampleStructured.caption);
});

test("formatOpenClawReply preserves followUpMessages separately from the image caption", () => {
  const callout =
    "Read before sharing\n- Partial year: Private workspace source holds 2026 only through September.";
  const result = formatOpenClawReply(
    { ...sampleStructured, followUpMessages: [callout, "  "] },
    ["/tmp/chart.png"],
    { channel: "telegram" }
  );
  assert.deepEqual(Object.keys(result.reply).sort(), ["mediaUrls", "text"]);
  assert.equal(result.reply.text, sampleStructured.caption);
  assert.deepEqual(result.followUpMessages, [callout]);
});

test("deliverBeloResult calls only /mcp, puts all media in mediaUrls, and cleanup removes the files", async () => {
  await withTempDir(async (mediaRoot) => {
    const requestedUrls = [];
    let capturedBody = null;
    let capturedAuth = "";
    const fakeFetch = async (url, init) => {
      requestedUrls.push(url);
      capturedAuth = init.headers.Authorization;
      capturedBody = JSON.parse(init.body);
      return rpcResponse(sampleToolResult);
    };

    const result = await deliverBeloResult({
      mcpUrl: "https://belo.ai/mcp",
      accessToken: "test-oauth-token",
      assetId: sampleStructured.itemId,
      // The person asked for the methodology document as well as the image.
      parts: ["chart", "methodology_pdf"],
      locale: "pt-BR",
      channel: "telegram",
      mediaRoot,
      fetchImpl: fakeFetch,
    });

    assert.deepEqual(requestedUrls, ["https://belo.ai/mcp"]);
    assert.equal(capturedAuth, "Bearer test-oauth-token");
    assert.equal(capturedBody.method, "tools/call");
    assert.equal(capturedBody.params.name, "beloDeliver");
    assert.deepEqual(capturedBody.params.arguments, {
      assetId: sampleStructured.itemId,
      parts: ["chart", "methodology_pdf"],
      locale: "pt-BR",
      channel: "telegram",
    });
    assert.equal(result.reply.mediaUrls.length, 2);
    assert.ok(result.reply.mediaUrls[0].endsWith(".png"));
    assert.ok(result.reply.mediaUrls[1].endsWith(".pdf"));
    for (const mediaPath of result.reply.mediaUrls) {
      assert.ok(mediaPath.startsWith(mediaRoot));
      await access(mediaPath);
    }

    await result.cleanup();
    assert.deepEqual(await readdir(mediaRoot), []);
    await result.cleanup();
  });
});

test("deliverBeloResult asks for the image and short link by default", async () => {
  await withTempDir(async (mediaRoot) => {
    const nestedRoot = path.join(mediaRoot, "new", "deliveries");
    let requestedArguments = null;
    const result = await deliverBeloResult({
      accessToken: "test-oauth-token",
      assetId: sampleStructured.itemId,
      mediaRoot: nestedRoot,
      fetchImpl: async (_url, init) => {
        requestedArguments = JSON.parse(init.body).params.arguments;
        return rpcResponse({
          content: sampleToolResult.content.slice(0, 2),
          structuredContent: {
            ...sampleStructured,
            parts: sampleStructured.parts.slice(0, 1),
          },
        });
      },
    });
    assert.deepEqual(requestedArguments.parts, ["chart"]);
    assert.equal("paper" in requestedArguments, false);
    assert.deepEqual(result.mediaKinds, ["chart"]);
    assert.deepEqual(await readFile(result.reply.mediaUrls[0]), CHART_BYTES);
    await result.cleanup();
    assert.deepEqual(await readdir(nestedRoot), []);
  });
});

test("deliverBeloResult leaves no temporary files on bad payloads or partial writes", async () => {
  await withTempDir(async (mediaRoot) => {
    const request = {
      accessToken: "test-oauth-token",
      assetId: sampleStructured.itemId,
      mediaRoot,
    };
    await assert.rejects(
      deliverBeloResult({
        ...request,
        fetchImpl: async () => new Response(null, { status: 401 }),
      }),
      /authorization expired or missing/
    );
    assert.deepEqual(await readdir(mediaRoot), []);

    await assert.rejects(
      deliverBeloResult({
        ...request,
        fetchImpl: async () =>
          rpcResponse({ ...sampleToolResult, structuredContent: {} }),
      }),
      /Expected a belo\.deliver\.v1 structured payload/
    );
    assert.deepEqual(await readdir(mediaRoot), []);

    await assert.rejects(
      deliverBeloResult({
        ...request,
        fetchImpl: async () =>
          rpcResponse({
            ...sampleToolResult,
            structuredContent: {
              ...sampleStructured,
              parts: [
                sampleStructured.parts[0],
                { ...sampleStructured.parts[1], filename: "." },
              ],
            },
          }),
      }),
      { code: "EISDIR" }
    );
    assert.deepEqual(await readdir(mediaRoot), []);
  });
});

test("deliverBeloResult writes no files when the channel cannot attach media", async () => {
  await withTempDir(async (mediaRoot) => {
    const result = await deliverBeloResult({
      accessToken: "test-oauth-token",
      assetId: sampleStructured.itemId,
      channel: "sms",
      mediaRoot,
      fetchImpl: async () => rpcResponse(sampleToolResult),
    });
    assert.deepEqual(result.reply.mediaUrls, []);
    assert.equal(result.reply.text, sampleStructured.caption);
    assert.deepEqual(await readdir(mediaRoot), []);
    await result.cleanup();
  });
});

function fakeApi(pluginConfig) {
  const registrations = [];
  return {
    registrations,
    pluginConfig,
    registerTool(tool, options) {
      registrations.push({ tool, options });
    },
  };
}

function fakeBeloFetch() {
  globalThis.__beloFetchCalls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    globalThis.__beloFetchCalls.push({ url, init });
    return rpcResponse(sampleToolResult);
  };
  return () => {
    globalThis.fetch = original;
  };
}

test("registerBeloTools registers belo_deliver with prompt guidance a weaker model can follow", () => {
  const api = fakeApi({});
  registerBeloTools(api);
  assert.equal(api.registrations.length, 1);
  const { options } = api.registrations[0];
  assert.equal(options.name, "belo_deliver");
  assert.ok(options.promptGuidance.includes("belo_deliver"));
  assert.ok(options.promptGuidance.includes("Leave `parts` out"));
  assert.ok(options.promptGuidance.includes("methodology_pdf"));
  const manifest = JSON.parse(
    readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf8")
  );
  assert.deepEqual(manifest.contracts.tools, [options.name]);
});

test("belo_deliver sends the picture cleanly, then the clickable link as text, then each file", async () => {
  const restore = fakeBeloFetch();
  try {
    const api = fakeApi({ accessToken: "token" });
    registerBeloTools(api);
    const sent = [];
    const tool = api.registrations[0].tool({
      deliveryContext: { channel: "telegram" },
      delivery: {
        send: async (message) => {
          sent.push({
            ...message,
            ...(message.mediaUrl
              ? { bytes: await readFile(message.mediaUrl) }
              : {}),
          });
        },
      },
    });
    const output = await tool.execute("call-1", {
      assetId: sampleStructured.itemId,
      parts: ["chart", "methodology_pdf"],
    });
    assert.equal(sent.length, 3);
    assert.equal("text" in sent[0], false);
    assert.deepEqual(sent[0].bytes, CHART_BYTES);
    assert.deepEqual(sent[1], { text: sampleStructured.caption });
    assert.equal("text" in sent[2], false);
    assert.deepEqual(sent[2].bytes, PDF_BYTES);
    assert.deepEqual(output.details.sent, ["chart", "methodology_pdf"]);
    assert.equal(output.details.link, ASSET_LINK);
    assert.equal(output.content[0].text.includes(ASSET_LINK), false);
    await assert.rejects(access(path.dirname(sent[0].mediaUrl)), {
      code: "ENOENT",
    });
  } finally {
    restore();
  }
});

test("belo_deliver sends the link and followUpMessages separately after the first attachment and falls back to text if unsent", async () => {
  const callout =
    "Read before sharing\n- Long caveat detail that exceeds caption length.";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    rpcResponse({
      ...sampleToolResult,
      content: [...sampleToolResult.content, { type: "text", text: callout }],
      structuredContent: {
        ...sampleStructured,
        followUpMessages: [callout],
      },
    });
  try {
    const api = fakeApi({ accessToken: "token" });
    registerBeloTools(api);
    const sent = [];
    const tool = api.registrations[0].tool({
      deliveryContext: { channel: "telegram" },
      delivery: {
        send: async (message) => {
          sent.push(message);
        },
      },
    });
    const output = await tool.execute("call-followup-1", {
      assetId: sampleStructured.itemId,
      parts: ["chart", "methodology_pdf"],
    });
    assert.equal(sent.length, 4);
    assert.equal("text" in sent[0], false);
    assert.ok(sent[0].mediaUrl.endsWith(".png"));
    assert.deepEqual(sent[1], { text: sampleStructured.caption });
    assert.deepEqual(sent[2], { text: callout });
    assert.equal("text" in sent[3], false);
    assert.ok(sent[3].mediaUrl.endsWith(".pdf"));
    assert.equal(output.content[0].text.includes(callout), false);

    // When follow-up send fails, return the full call-out verbatim in tool text.
    let attempts = 0;
    const partialTool = api.registrations[0].tool({
      deliveryContext: { channel: "telegram" },
      delivery: {
        send: async () => {
          attempts += 1;
          if (attempts === 3) {
            throw new Error("rate limited");
          }
        },
      },
    });
    const partial = await partialTool.execute("call-followup-2", {
      assetId: sampleStructured.itemId,
      parts: ["chart", "methodology_pdf"],
    });
    assert.deepEqual(partial.details.sent, ["chart"]);
    assert.ok(partial.content[0].text.includes(callout));

    // Non-media channel receives both caption and follow-up call-out in text.
    const textOnlyTool = api.registrations[0].tool({
      deliveryContext: { channel: "sms" },
    });
    const textOnly = await textOnlyTool.execute("call-followup-3", {
      assetId: sampleStructured.itemId,
    });
    assert.ok(textOnly.content[0].text.includes(sampleStructured.caption));
    assert.ok(textOnly.content[0].text.includes(callout));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("belo_deliver returns the caption as text when the channel cannot take media", async () => {
  const restore = fakeBeloFetch();
  try {
    const api = fakeApi({ accessToken: "token" });
    registerBeloTools(api);
    const tool = api.registrations[0].tool({
      deliveryContext: { channel: "sms" },
      delivery: { send: async () => assert.fail("must not send media") },
    });
    const output = await tool.execute("call-2", {
      assetId: sampleStructured.itemId,
    });
    assert.deepEqual(output.details.sent, []);
    assert.ok(output.content[0].text.includes(sampleStructured.caption));
    assert.ok(output.content[0].text.includes(ASSET_LINK));
  } finally {
    restore();
  }
});

test("belo_deliver falls back to text when delivery.send is missing or fails", async () => {
  const restore = fakeBeloFetch();
  try {
    const api = fakeApi({ accessToken: "token" });
    registerBeloTools(api);
    const withoutSend = api.registrations[0].tool({});
    const first = await withoutSend.execute("call-3", {
      assetId: sampleStructured.itemId,
    });
    assert.ok(first.content[0].text.includes(ASSET_LINK));

    let failedMediaPath;
    const failingSend = api.registrations[0].tool({
      deliveryContext: { channel: "telegram" },
      delivery: {
        send: async ({ mediaUrl }) => {
          failedMediaPath = mediaUrl;
          throw new Error("upload failed");
        },
      },
    });
    const second = await failingSend.execute("call-4", {
      assetId: sampleStructured.itemId,
    });
    assert.deepEqual(second.details.sent, []);
    assert.ok(second.content[0].text.includes(ASSET_LINK));
    await assert.rejects(access(path.dirname(failedMediaPath)), {
      code: "ENOENT",
    });
  } finally {
    restore();
  }
});

test("belo_deliver explains how to connect when no token is configured and requires an id", async () => {
  const api = fakeApi({});
  registerBeloTools(api);
  const tool = api.registrations[0].tool({});
  await assert.rejects(
    tool.execute("call-5", { assetId: sampleStructured.itemId }),
    /config\.accessToken/
  );
  const connected = fakeApi({ accessToken: "token" });
  registerBeloTools(connected);
  await assert.rejects(
    connected.registrations[0].tool({}).execute("call-6", {}),
    /assetId or articleId/
  );
});

test("openclaw.plugin.json bundles the belo skill and remote OAuth MCP server cleanly", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(
    readFileSync(path.join(root, "openclaw.plugin.json"), "utf8")
  );
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

  assert.deepEqual(manifest.skills, ["./skills"]);
  assert.equal(manifest.mcpServers?.belo?.transport, "streamable-http");
  assert.equal(manifest.mcpServers?.belo?.url, "https://belo.ai/mcp");
  assert.equal(manifest.mcpServers?.belo?.auth, "oauth");
  assert.equal(manifest.mcpServers?.belo?.oauth?.scope, "mcp:read mcp:write");
  assert.ok(Array.isArray(manifest.recommendedPrompts));
  assert.equal(manifest.recommendedPrompts.length, 3);
  for (const prompt of manifest.recommendedPrompts) {
    assert.ok([...prompt].length <= 128, `prompt too long: ${prompt}`);
  }
  assert.ok(pkg.files.includes("skills"));
  assert.notEqual(pkg.private, true);
  assert.equal(
    pkg.repository?.url,
    "https://github.com/belo-ai-app/belo-openclaw.git"
  );

  const bundledSkill = readFileSync(
    path.join(root, "skills/belo/SKILL.md"),
    "utf8"
  );
  assert.ok(bundledSkill.includes("name: belo"));
  assert.ok(bundledSkill.includes("belo_deliver"));
});
