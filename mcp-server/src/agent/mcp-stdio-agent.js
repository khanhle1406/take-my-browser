/**
 * Neutral Universal MCP Stdio Agent Runner.
 *
 * Connects over standard MCP stdio (`@modelcontextprotocol/sdk`) to ANY browser
 * MCP server (`take-my-browser`, `@playwright/mcp`, `chrome-devtools-mcp`, etc.)
 * using the exact same LLM (`DeepSeek-V4.1-Flash-1017`), identical neutral system
 * prompt, and identical token/error/action telemetry.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { callLlm, warmLlmEndpoint } from "./llm-client.js";

const NEUTRAL_MCP_SYSTEM_PROMPT = [
  "You are a fast, reliable browser automation agent operating through connected MCP browser tools.",
  "Rules:",
  "- Execute only what the user task requests and stop immediately once the final state or confirmation renders in the browser.",
  "- Prefer multi-step batching or chaining whenever your connected tools support it (e.g., `browser_run` with `page.runSteps(...)`, `page.clickAny(...)`, `page.fillForm(...)`, or `browser_batch`) so you minimize round-trips, tokens, and latency with 0% tool errors.",
  "- Never use shell, curl, fetch, or external scripts; use only your connected browser MCP tools.",
].join("\n");

function sanitizeParametersSchema(schema) {
  if (!schema || typeof schema !== "object") {
    return { type: "object", properties: {} };
  }
  return {
    type: "object",
    properties: schema.properties && typeof schema.properties === "object" ? schema.properties : {},
    ...(Array.isArray(schema.required) && schema.required.length > 0 ? { required: schema.required } : {}),
  };
}

function parseLeadingJsonObject(text) {
  const s = String(text || "").trim();
  if (!s.startsWith("{")) return null;
  const firstBreak = s.search(/\n</);
  const candidate = firstBreak > 0 ? s.slice(0, firstBreak).trim() : s;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function formatMcpToolContent(res) {
  const parts = Array.isArray(res?.content) ? res.content : [];
  const textBlocks = [];
  const images = [];
  for (const item of parts) {
    if (item?.type === "text" && typeof item.text === "string") {
      textBlocks.push(item.text);
    } else if (item?.type === "image" && typeof item.data === "string") {
      images.push({ data: item.data, mimeType: item.mimeType || "image/png" });
    }
  }
  const combined = textBlocks.join("\n").slice(0, 28_000) || (res?.isError ? "MCP tool call returned an error" : "{\"ok\":true}");
  return { text: combined, images };
}

/**
 * Execute one task against an arbitrary MCP stdio server with a neutral prompt and LLM loop.
 * @param {{
 *   command: string,
 *   args?: string[],
 *   env?: Record<string, string>,
 *   cwd?: string,
 *   prompt: string,
 *   provider?: string,
 *   baseUrl?: string,
 *   apiKey?: string,
 *   model?: string,
 *   reasoningEffort?: string|number,
 *   timeoutMs?: number,
 *   maxTurns?: number,
 *   llmCall?: typeof callLlm,
 *   onTrace?: (entry: any) => void,
 * }} options
 */
export async function runMcpStdioAgent({
  command,
  args = [],
  env = {},
  cwd,
  prompt,
  provider = "river",
  baseUrl,
  apiKey,
  model = "deepseek-ai/DeepSeek-V4.1-Flash-1017",
  reasoningEffort = "low",
  timeoutMs = 90_000,
  maxTurns = 36,
  llmCall = callLlm,
  onTrace,
} = {}) {
  const startMs = Date.now();
  const abortController = new AbortController();
  let timedOut = false;
  const hardTimer = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, Math.max(1_000, timeoutMs));

  void warmLlmEndpoint({ provider, baseUrl, apiKey, model, probeOnly: true, timeoutMs: 4_000 }).catch(() => {});

  const mergedEnv = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) {
    if (v !== undefined) mergedEnv[k] = String(v);
  }

  const transport = new StdioClientTransport({
    command,
    args,
    env: mergedEnv,
    ...(cwd ? { cwd } : {}),
    stderr: "pipe",
  });
  const client = new Client(
    { name: "caze-neutral-runner", version: "1.0.0" },
    { capabilities: {} },
  );

  const usage = {
    inputTokens: 0,
    cachedInputTokens: 0,
    uncachedInputTokens: 0,
    outputTokens: 0,
  };
  let firstBrowserCallMs = null;
  let browserToolCalls = 0;
  let toolErrors = 0;
  let actionsExecuted = 0;
  let stepFailures = 0;
  let multiActionCalls = 0;
  let multiActionSurvived = 0;
  const errorEvents = [];
  const toolBreakdown = {};
  let finalText = "";
  let retryWithoutReasoning = false;

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const mcpTools = (listed?.tools || []).map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: String(t.description || t.name).slice(0, 1_024),
        parameters: sanitizeParametersSchema(t.inputSchema),
      },
    }));

    const messages = [
      { role: "system", content: NEUTRAL_MCP_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ];

    for (let turn = 0; turn < maxTurns; turn++) {
      if (abortController.signal.aborted) break;
      const remainingMs = startMs + timeoutMs - Date.now();
      if (remainingMs <= 300) {
        timedOut = true;
        break;
      }

      const turnReasoning = retryWithoutReasoning ? "none" : reasoningEffort;
      retryWithoutReasoning = false;
      let llmResp;
      try {
        llmResp = await llmCall({
          provider,
          baseUrl,
          apiKey,
          model,
          ...(turnReasoning ? { reasoningEffort: turnReasoning } : {}),
          messages,
          tools: mcpTools,
          maxTokens: 4096,
          temperature: 0,
          signal: abortController.signal,
        });
      } catch (err) {
        if (abortController.signal.aborted || timedOut) break;
        throw err;
      }

      usage.inputTokens += llmResp.usage.inputTokens;
      usage.cachedInputTokens += llmResp.usage.cachedInputTokens;
      usage.uncachedInputTokens += llmResp.usage.uncachedInputTokens;
      usage.outputTokens += llmResp.usage.outputTokens;
      if (llmResp.content) finalText = llmResp.content;
      messages.push(llmResp.rawAssistantMessage);

      if (!llmResp.toolCalls || llmResp.toolCalls.length === 0) {
        if (((browserToolCalls === 0 && turn <= 1) || llmResp.finishReason === "length") && !abortController.signal.aborted) {
          if (llmResp.finishReason === "length") retryWithoutReasoning = true;
          messages.push({
            role: "user",
            content: "Please invoke your connected browser MCP tools to execute the task.",
          });
          continue;
        }
        break;
      }

      const pendingImages = [];
      let shouldStopAfterCalls = false;

      for (const tc of llmResp.toolCalls) {
        if (abortController.signal.aborted) break;
        if (firstBrowserCallMs === null) {
          firstBrowserCallMs = Date.now() - startMs;
        }
        browserToolCalls += 1;
        toolBreakdown[tc.name] = (toolBreakdown[tc.name] || 0) + 1;

        if (!tc.parsedArgs.ok) {
          toolErrors += 1;
          const errStr = `Invalid JSON arguments for ${tc.name}: ${tc.parsedArgs.error}`;
          errorEvents.push({ turn, tool: tc.name, error: errStr });
          onTrace?.({ turn, tool: tc.name, ok: false, error: errStr });
          messages.push({ role: "tool", tool_call_id: tc.id, is_error: true, content: errStr });
          continue;
        }

        const tcArgs = tc.parsedArgs.value || {};
        try {
          const callTimeout = Math.max(1_000, Math.min(45_000, startMs + timeoutMs - Date.now() - 200));
          const rawRes = await client.callTool(
            { name: tc.name, arguments: tcArgs },
            undefined,
            { timeout: callTimeout, signal: abortController.signal },
          );
          const { text, images } = formatMcpToolContent(rawRes);
          for (const img of images) pendingImages.push(img);

          const parsedJson = parseLeadingJsonObject(text);
          const isMcpError = Boolean(rawRes?.isError || parsedJson?.error);

          let callActions = 0;
          let callStepFail = Number(parsedJson?.step_failures ?? 0);
          if (parsedJson && Number.isFinite(Number(parsedJson.actions_executed))) {
            callActions = Math.max(0, Number(parsedJson.actions_executed));
          } else if (tc.name === "browser_batch" && Array.isArray(tcArgs.steps)) {
            callActions = Array.isArray(parsedJson?.results) ? parsedJson.results.filter((r) => r?.ok !== false).length : tcArgs.steps.length;
          } else if (!isMcpError) {
            callActions = 1;
          }

          actionsExecuted += callActions;
          stepFailures += callStepFail;
          if (callActions >= 3) {
            multiActionCalls += 1;
            if (!isMcpError && callStepFail === 0) multiActionSurvived += 1;
          }

          if (isMcpError) {
            toolErrors += 1;
            errorEvents.push({ turn, tool: tc.name, error: text.slice(0, 300) });
          }

          if (parsedJson?.end_turn?.ok === true || (tc.name === "browser_end_turn" && !isMcpError)) {
            shouldStopAfterCalls = true;
          }

          onTrace?.({
            turn,
            tool: tc.name,
            ok: !isMcpError,
            actionsExecuted: callActions,
            stepFailures: callStepFail,
            ...(isMcpError ? { error: text.slice(0, 200) } : {}),
            preview: text.slice(0, 260),
          });
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            ...(isMcpError ? { is_error: true } : {}),
            content: text,
          });
        } catch (err) {
          toolErrors += 1;
          const errStr = err instanceof Error ? err.message : String(err);
          errorEvents.push({ turn, tool: tc.name, error: errStr });
          onTrace?.({ turn, tool: tc.name, ok: false, error: errStr });
          messages.push({ role: "tool", tool_call_id: tc.id, is_error: true, content: errStr });
        }
      }

      if (pendingImages.length > 0 && !shouldStopAfterCalls) {
        messages.push({
          role: "user",
          content: [
            { type: "text", text: "Screenshot observation returned by MCP tool:" },
            ...pendingImages.slice(0, 2).map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mimeType};base64,${img.data}` },
            })),
          ],
        });
      }

      if (shouldStopAfterCalls) break;
    }

    return {
      ok: !timedOut,
      timedOut,
      durationMs: Date.now() - startMs,
      firstBrowserCallMs: firstBrowserCallMs ?? (Date.now() - startMs),
      browserToolCalls,
      totalToolCalls: browserToolCalls,
      nonBrowserToolCalls: 0,
      toolErrors,
      actionsExecuted,
      stepFailures,
      multiActionCalls,
      multiActionSurvived,
      errorEvents,
      cheatedShell: 0,
      injectedOwnSkill: false,
      toolBreakdown,
      usage,
      finalText,
    };
  } finally {
    clearTimeout(hardTimer);
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}
