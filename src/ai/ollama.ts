// Ollama client used by the AI investigation and the eval baseline.
// All Ollama-specific request details live here, so another provider can be
// added later behind the same function shape.

export interface OllamaSettings {
  baseUrl: string;
  model: string;
  /** Context window in tokens: prompt and answer together. */
  numCtx: number;
  /** Maximum answer length in tokens. */
  numPredict: number;
  timeoutMs: number;
}

function positiveInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function ollamaSettings(
  env: NodeJS.ProcessEnv = process.env,
): OllamaSettings {
  return {
    baseUrl: (env.OLLAMA_BASE_URL ?? "http://localhost:11434").replace(
      /\/$/,
      "",
    ),
    model: env.OLLAMA_MODEL ?? "qwen3:4b-instruct",
    numCtx: positiveInt(env, "OLLAMA_NUM_CTX", 4096),
    numPredict: positiveInt(env, "OLLAMA_NUM_PREDICT", 1200),
    timeoutMs: positiveInt(env, "OLLAMA_TIMEOUT_MS", 300_000),
  };
}

export interface JsonChatRequest {
  system: string;
  user: string;
  /** JSON schema the response must follow (Ollama structured outputs). */
  schema: object;
  /** Overrides OLLAMA_MODEL, e.g. when the eval compares models. */
  model?: string;
}

export interface JsonChatResult {
  /** Parsed JSON response; validate before use. */
  json: unknown;
  model: string;
  totalSeconds: number;
  promptTokens: number | undefined;
  outputTokens: number | undefined;
}

export async function ollamaJsonChat(
  request: JsonChatRequest,
  settings: OllamaSettings = ollamaSettings(),
): Promise<JsonChatResult> {
  const model = request.model ?? settings.model;

  const response = await fetch(`${settings.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(settings.timeoutMs),
    body: JSON.stringify({
      model,
      // Streamed so headers and tokens keep arriving: a non-streaming call
      // sends nothing until the answer is done, and Node's fetch gives up
      // after 300 s without response headers (slow CPU inference).
      stream: true,
      think: false,
      format: request.schema,
      options: {
        num_ctx: settings.numCtx,
        num_predict: settings.numPredict,
        temperature: 0.2,
      },
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
    }),
  });

  if (!response.ok) {
    // Ollama explains the problem in the body, e.g. a prompt that exceeds
    // the context window.
    const body = await response.text().catch(() => "");
    let detail = body.trim();
    try {
      detail = (JSON.parse(body) as { error?: string }).error ?? detail;
    } catch {
      // Not JSON; use the raw text.
    }
    throw new Error(
      `Ollama error: HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
    );
  }

  const { content, data } = await readChatStream(response);

  console.log("Ollama performance:", {
    model,
    totalSeconds: (data.total_duration ?? 0) / 1e9,
    promptTokens: data.prompt_eval_count,
    promptSeconds: (data.prompt_eval_duration ?? 0) / 1e9,
    outputTokens: data.eval_count,
    outputSeconds: (data.eval_duration ?? 0) / 1e9,
    numCtx: settings.numCtx,
  });

  if (data.done_reason === "length") {
    throw new Error(
      `The model's answer was cut off after ${data.eval_count ?? settings.numPredict} tokens ` +
        `(OLLAMA_NUM_PREDICT=${settings.numPredict}, OLLAMA_NUM_CTX=${settings.numCtx}).`,
    );
  }

  if (!content) {
    throw new Error("Empty Ollama response");
  }

  return {
    json: JSON.parse(content),
    model,
    totalSeconds: (data.total_duration ?? 0) / 1e9,
    promptTokens: data.prompt_eval_count,
    outputTokens: data.eval_count,
  };
}

/** Final chunk of an Ollama chat stream (stats are only on this one). */
interface ChatStreamDone {
  done_reason?: string;
  total_duration?: number;
  prompt_eval_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

/**
 * Reads Ollama's newline-delimited JSON stream: joins the message content of
 * every chunk and returns the stats from the last one.
 */
export async function readChatStream(
  response: Response,
): Promise<{ content: string; data: ChatStreamDone }> {
  if (!response.body) throw new Error("Empty Ollama response");

  let content = "";
  let data: ChatStreamDone = {};
  let buffered = "";
  const decoder = new TextDecoder();

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    const chunk = JSON.parse(line) as ChatStreamDone & {
      message?: { content?: string };
      error?: string;
    };
    // Errors after the stream started arrive as a chunk, not an HTTP status.
    if (chunk.error) throw new Error(`Ollama error: ${chunk.error}`);
    content += chunk.message?.content ?? "";
    data = chunk;
  };

  for await (const bytes of response.body) {
    buffered += decoder.decode(bytes, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    lines.forEach(handleLine);
  }
  handleLine(buffered + decoder.decode());

  return { content, data };
}
