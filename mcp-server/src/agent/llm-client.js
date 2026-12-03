/**
 * Zero-dependency LLM HTTP client for the native browser agent runtime.
 * Supports River AI (OpenAI-compatible), OpenAI, and Anthropic Messages APIs.
 * Reads credentials strictly from explicit args or process.env at runtime.
 */

export function resolveProviderConfig({ provider = "river", baseUrl, apiKey, model } = {}) {
  const normalized = String(provider || "river").toLowerCase();
  if (normalized === "anthropic") {
    return {
      provider: "anthropic",
      baseUrl: (baseUrl || process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/+$/, ""),
      apiKey: apiKey || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || "",
      model: model || process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514",
    };
  }
  if (normalized === "openai") {
    return {
      provider: "openai",
      baseUrl: (baseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
      apiKey: apiKey || process.env.OPENAI_API_KEY || "",
      model: model || "gpt-4.1-mini",
    };
  }
  return {
    provider: "river",
    baseUrl: (baseUrl || process.env.RIVER_API_BASE_URL || "https://api.river.ai/v1").replace(/\/+$/, ""),
    apiKey: apiKey || process.env.RIVER_AI_API_KEY || process.env.RIVER_API_KEY || process.env.OPENAI_API_KEY || "",
    model: model || "deepseek-ai/DeepSeek-V4.1-Flash-1017",
  };
}

function safeParseJsonArgs(raw) {
  if (raw && typeof raw === "object") return { ok: true, value: raw };
  const text = String(raw ?? "").trim();
  if (!text) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), raw: text };
  }
}

function toAnthropicMessages(messages) {
  const systemParts = [];
  const out = [];
  for (const m of messages) {
    if (m.role === "system") {
      systemParts.push(typeof m.content === "string" ? m.content : JSON.stringify(m.content));
      continue;
    }
    if (m.role === "assistant") {
      const blocks = [];
      if (typeof m.content === "string" && m.content) blocks.push({ type: "text", text: m.content });
      for (const tc of m.tool_calls || []) {
        const parsed = safeParseJsonArgs(tc.function?.arguments);
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.function?.name,
          input: parsed.ok ? parsed.value : {},
        });
      }
      out.push({ role: "assistant", content: blocks.length ? blocks : [{ type: "text", text: "" }] });
      continue;
    }
    if (m.role === "tool") {
      const block = {
        type: "tool_result",
        tool_use_id: m.tool_call_id,
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        ...(m.is_error ? { is_error: true } : {}),
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content) && prev.content[0]?.type === "tool_result") {
        prev.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
      continue;
    }
    if (Array.isArray(m.content)) {
      const blocks = m.content.map((part) => {
        if (part.type === "image_url" && typeof part.image_url?.url === "string") {
          const match = /^data:([^;]+);base64,(.+)$/i.exec(part.image_url.url);
          if (match) {
            return { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } };
          }
        }
        return { type: "text", text: String(part.text || "") };
      });
      out.push({ role: "user", content: blocks });
    } else {
      out.push({ role: "user", content: String(m.content ?? "") });
    }
  }
  return { system: systemParts.join("\n\n"), messages: out };
}

/**
 * Execute a single chat/tool-calling completion and normalize response + token telemetry.
 * @param {{provider?:string, baseUrl?:string, apiKey?:string, model?:string, reasoningEffort?:string, messages:Array<any>, tools?:Array<any>, toolChoice?:any, maxTokens?:number, temperature?:number, signal?:AbortSignal, fetchImpl?:typeof fetch}} options
 */
export async function callLlm(options) {
  const cfg = resolveProviderConfig(options);
  if (!cfg.apiKey) {
    throw new Error(`Missing API key for provider "${cfg.provider}"`);
  }
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const maxTokens = options.maxTokens ?? 2048;
  const temperature = options.temperature ?? 0;

  let url;
  let headers;
  let payload;
  if (cfg.provider === "anthropic") {
    url = `${cfg.baseUrl}/v1/messages`;
    headers = {
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    };
    const converted = toAnthropicMessages(options.messages || []);
    payload = {
      model: cfg.model,
      max_tokens: maxTokens,
      temperature,
      ...(converted.system ? { system: converted.system } : {}),
      messages: converted.messages,
      ...(options.tools?.length
        ? {
            tools: options.tools.map((t) => ({
              name: t.function.name,
              description: t.function.description,
              input_schema: t.function.parameters,
            })),
          }
        : {}),
    };
  } else {
    url = `${cfg.baseUrl}/chat/completions`;
    headers = {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    };
    payload = {
      model: cfg.model,
      messages: options.messages || [],
      max_tokens: maxTokens,
      temperature,
      ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
      ...(options.tools?.length ? { tools: options.tools } : {}),
      ...(options.toolChoice ? { tool_choice: options.toolChoice } : {}),
    };
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (options.signal?.aborted) {
      throw new Error("LLM request aborted by timeout");
    }
    try {
      const res = await fetchFn(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: options.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        const bodyText = await res.text().catch(() => "");
        lastErr = new Error(`HTTP ${res.status} from ${cfg.provider}: ${bodyText.slice(0, 240)}`);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
        throw lastErr;
      }
      const json = await res.json();
      if (!res.ok) {
        const msg = json?.error?.message || json?.message || JSON.stringify(json).slice(0, 300);
        throw new Error(`HTTP ${res.status} from ${cfg.provider}: ${msg}`);
      }

      if (cfg.provider === "anthropic") {
        const blocks = Array.isArray(json.content) ? json.content : [];
        const textParts = [];
        const toolCalls = [];
        for (const blk of blocks) {
          if (blk?.type === "text" && blk.text) textParts.push(blk.text);
          if (blk?.type === "tool_use") {
            toolCalls.push({
              id: blk.id,
              name: blk.name,
              argumentsJson: JSON.stringify(blk.input || {}),
              parsedArgs: { ok: true, value: blk.input || {} },
            });
          }
        }
        const rawIn = Number(json?.usage?.input_tokens || 0);
        const cached = Number(json?.usage?.cache_read_input_tokens || 0);
        const outTok = Number(json?.usage?.output_tokens || 0);
        const totalIn = rawIn + cached;
        return {
          model: json.model || cfg.model,
          content: textParts.join("\n").trim(),
          toolCalls,
          finishReason: json.stop_reason || "stop",
          usage: {
            inputTokens: totalIn,
            cachedInputTokens: cached,
            uncachedInputTokens: rawIn,
            outputTokens: outTok,
          },
          rawAssistantMessage: {
            role: "assistant",
            content: textParts.join("\n").trim(),
            ...(toolCalls.length
              ? {
                  tool_calls: toolCalls.map((tc) => ({
                    id: tc.id,
                    type: "function",
                    function: { name: tc.name, arguments: tc.argumentsJson },
                  })),
                }
              : {}),
          },
        };
      }

      const choice = json?.choices?.[0];
      const msg = choice?.message || {};
      const rawToolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const toolCalls = rawToolCalls.map((tc, idx) => ({
        id: tc.id || `call_${idx}`,
        name: tc.function?.name || "",
        argumentsJson: String(tc.function?.arguments ?? "{}"),
        parsedArgs: safeParseJsonArgs(tc.function?.arguments),
      }));
      const promptTok = Number(json?.usage?.prompt_tokens || 0);
      const cachedTok = Number(json?.usage?.prompt_tokens_details?.cached_tokens || 0);
      const outTok = Number(json?.usage?.completion_tokens || 0);
      const content = typeof msg.content === "string" ? msg.content.trim() : "";

      return {
        model: json?.model || cfg.model,
        content,
        toolCalls,
        finishReason: choice?.finish_reason || "stop",
        usage: {
          inputTokens: promptTok,
          cachedInputTokens: cachedTok,
          uncachedInputTokens: Math.max(0, promptTok - cachedTok),
          outputTokens: outTok,
        },
        rawAssistantMessage: {
          role: "assistant",
          content: msg.content ?? "",
          ...(rawToolCalls.length ? { tool_calls: rawToolCalls } : {}),
        },
      };
    } catch (err) {
      if (options.signal?.aborted) throw err;
      lastErr = err;
      if (attempt < 2 && /fetch failed|ECONNRESET|ETIMEDOUT|HTTP (429|5\d\d)/i.test(String(err?.message || err))) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error("LLM call failed");
}

/**
 * Pre-warm TLS connection (and optionally model route with a 1-token call) before timed trials.
 * @param {{provider?:string, baseUrl?:string, apiKey?:string, model?:string, reasoningEffort?:any, timeoutMs?:number, probeOnly?:boolean, fetchImpl?:typeof fetch}} [options]
 */
export async function warmLlmEndpoint(options = {}) {
  const cfg = resolveProviderConfig(options);
  if (!cfg.apiKey && options.probeOnly !== true) return { ok: false, reason: "missing_api_key" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1_000, options.timeoutMs ?? 12_000));
  const fetchFn = options.fetchImpl || globalThis.fetch;
  try {
    if (options.probeOnly) {
      const targetUrl = cfg.provider === "anthropic" ? `${cfg.baseUrl}/v1/models` : `${cfg.baseUrl}/models`;
      await fetchFn(targetUrl, { method: "HEAD", signal: ctrl.signal }).catch(() => {});
      return { ok: true, mode: "tls" };
    }
    await callLlm({
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      ...(options.reasoningEffort !== undefined ? { reasoningEffort: options.reasoningEffort } : {}),
      messages: [{ role: "user", content: "ok" }],
      maxTokens: 1,
      temperature: 0,
      signal: ctrl.signal,
      fetchImpl: fetchFn,
    });
    return { ok: true, mode: "completion" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}
