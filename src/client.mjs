/**
 * Minimal Streamable HTTP MCP client for calling Belo's `beloDeliver` tool
 * using the user's existing Belo OAuth access token or API bearer key.
 */

const DEFAULT_MCP_URL = "https://belo.ai/mcp";
const DEFAULT_TIMEOUT_MS = 30_000;

function parseSseOrJson(text, contentType) {
  if ((contentType || "").toLowerCase().includes("text/event-stream")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let index = dataLines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(dataLines[index]);
      } catch {
        // Skip non-JSON SSE heartbeat frames.
      }
    }
    throw new Error("Belo MCP returned an empty event stream.");
  }
  return JSON.parse(text);
}

export async function callBeloDeliver({
  mcpUrl = DEFAULT_MCP_URL,
  accessToken,
  args,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (!accessToken || typeof accessToken !== "string") {
    throw new Error("A Belo OAuth access token or bearer key is required.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required.");
  }

  const endpoint = new URL(mcpUrl);
  if (
    endpoint.protocol !== "https:" ||
    (endpoint.hostname !== "belo.ai" && !endpoint.hostname.endsWith(".belo.ai"))
  ) {
    throw new Error("mcpUrl must use HTTPS on belo.ai or a belo.ai subdomain.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(endpoint.href, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "belo-openclaw-deliver",
        method: "tools/call",
        params: {
          name: "beloDeliver",
          arguments: args,
        },
      }),
      signal: controller.signal,
    });

    if (response.status === 401) {
      throw new Error(
        "Belo authorization expired or missing. Run `openclaw mcp login belo` to reconnect."
      );
    }
    if (!response.ok) {
      throw new Error(`Belo MCP request failed with HTTP ${response.status}.`);
    }

    const text = await response.text();
    const rpc = parseSseOrJson(text, response.headers.get("content-type"));
    if (rpc?.error) {
      throw new Error(rpc.error.message || "Belo MCP returned an RPC error.");
    }
    const result = rpc?.result;
    if (!result || result.isError) {
      const detail =
        result?.content?.find((part) => part?.type === "text")?.text ||
        "beloDeliver failed.";
      throw new Error(detail);
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}
