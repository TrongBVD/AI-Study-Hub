const { execFile } = require("node:child_process");
const { timingSafeEqual } = require("node:crypto");
const { mkdtemp, rm } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const analysisSchema = require("./analysis.schema.json");
const maxBodyBytes = 1024 * 1024;
const maxWaitingJobs = 10;

function readConfig() {
  const workerToken = process.env.CODEX_WORKER_TOKEN?.trim();
  const routerKey = process.env.AGENTROUTER_API_KEY?.trim();
  if (!workerToken) {
    throw new Error("Set CODEX_WORKER_TOKEN before starting the worker.");
  }

  const routerUrl = process.env.AGENTROUTER_BASE_URL?.trim();
  const baseUrl = routerUrl ? URL.parse(routerUrl) : null;
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(baseUrl?.hostname);
  if (
    routerUrl && (!baseUrl ||
      !(baseUrl.protocol === "https:" || (baseUrl.protocol === "http:" && loopback)) ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash)
  ) {
    throw new Error("AGENTROUTER_BASE_URL must be an HTTPS base URL or a local HTTP endpoint.");
  }

  const timeoutMs = Number(process.env.CODEX_TIMEOUT_MS ?? 75000);
  const maxConcurrent = Number(process.env.CODEX_MAX_CONCURRENT ?? 2);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    throw new Error("CODEX_TIMEOUT_MS must be a positive timer value in milliseconds.");
  }
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent <= 0) {
    throw new Error("CODEX_MAX_CONCURRENT must be a positive integer.");
  }

  return {
    authorization: Buffer.from(`Bearer ${workerToken}`),
    routerKey,
    baseUrl: baseUrl?.href.replace(/\/+$/, ""),
    model: process.env.AGENTROUTER_MODEL?.trim() || "gpt-6.2-sol",
    reasoningEffort: process.env.CODEX_REASONING_EFFORT?.trim() || "low",
    executable: process.env.CODEX_EXECUTABLE?.trim() || "codex",
    timeoutMs,
    maxConcurrent,
  };
}

function httpError(status, code) {
  return Object.assign(new Error(code), { status });
}

async function readJob(request) {
  if (Number(request.headers["content-length"]) > maxBodyBytes) {
    request.resume();
    throw httpError(413, "request_too_large");
  }

  let bytes = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      request.resume();
      throw httpError(413, "request_too_large");
    }
    chunks.push(chunk);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw httpError(400, "invalid_json");
  }
  if (
    typeof body?.prompt !== "string" || !body.prompt.trim() ||
    !["chat", "analysis"].includes(body.task)
  ) {
    throw httpError(400, "invalid_job");
  }
  return body;
}

function readEvents(stdout = "") {
  return stdout.split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function codexFailure(error) {
  if (error.code === "ENOENT") return httpError(503, "codex_executable_missing");
  const events = readEvents(error.stdout);
  const failedTurn = events.findLast((event) => event?.type === "turn.failed");
  const finalError = events.findLast((event) => event?.type === "error");
  const details = [failedTurn?.error?.message, finalError?.message, error.stderr].join(" ");
  const status = details.match(/\b(?:unexpected status|status code|http(?: status)?)[:\s]+([45]\d\d)\b/i)?.[1];
  switch (status) {
    case "401":
    case "403": return httpError(502, "router_access_denied");
    case "402": return httpError(402, "router_quota_exhausted");
    case "404": return httpError(502, "router_model_or_endpoint_missing");
    case "429": return httpError(429, "router_rate_limited");
    default:
      if (status) return httpError(502, `router_http_${status}`);
      if (/stream (?:ended|disconnected|closed).*before completion|stream error:/i.test(details)) {
        return httpError(502, "router_stream_incomplete");
      }
      return httpError(502, "codex_generation_failed");
  }
}

const tracedEventTypes = new Set([
  "response.created", "response.in_progress", "response.output_item.added",
  "response.output_item.done", "response.content_part.added", "response.content_part.done",
  "response.output_text.delta", "response.output_text.done", "response.completed",
  "response.done", "response.failed", "response.incomplete", "error",
]);

function logResponseEvents(stderr) {
  const counts = {};
  for (const line of stderr.split("\n")) {
    const marker = "SSE event: ";
    const start = line.indexOf(marker);
    if (start === -1 || !line.slice(0, start).includes("codex_api::sse::responses")) continue;

    const frame = line.slice(start + marker.length).trim();
    let label = "done_marker";
    if (frame !== "[DONE]") {
      try {
        const event = JSON.parse(frame);
        label = tracedEventTypes.has(event?.type) ? event.type : "other";
        if (event?.object === "chat.completion.chunk") label = "chat_completion_chunk";
        if (event?.type === "response.completed" && !event.response?.id) label = "completion_missing_id";
      } catch {
        label = "invalid_json";
      }
    }
    counts[label] = (counts[label] || 0) + 1;
  }
  const end = /stream closed before response\.completed/i.test(stderr)
    ? "closed_before_completion"
    : /idle timeout waiting for SSE/i.test(stderr) ? "idle_timeout" : undefined;
  console.info(`[codex-worker] response_event_counts ${JSON.stringify({ counts, end })}`);
}

async function logRouterResponseType(config, signal) {
  if (new URL(config.baseUrl).origin !== "https://agentrouter.org") return;

  try {
    const response = await fetch(`${config.baseUrl}/responses`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.model, input: "OK", stream: true }),
    });
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const format = ["text/html", "application/json", "text/event-stream"].includes(mime) ? mime : "other";
    const reader = response.body?.getReader();
    const { value } = (await reader?.read()) || {};
    const bodyPrefix = value ? Buffer.from(value.subarray(0, 8192)).toString("utf8") : "";
    reader?.cancel().catch(() => {});
    const browserChallenge = /aliyun_waf_|initAliyunCaptcha|cf-chl-|cf-turnstile/i.test(bodyPrefix);
    console.info(`[codex-worker] router_http_probe ${JSON.stringify({ status: response.status, format, browserChallenge })}`);
  } catch {
    console.info("[codex-worker] router_http_probe {\"requestFailed\":true}");
  }
}

function checkAnalysis(text) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw httpError(502, "invalid_document_analysis");
  }
  const { hierarchicalTags, sensitivity } = analysisSchema.properties;
  if (
    !Array.isArray(result?.tagValidations) ||
    !Array.isArray(result.aiRecommendedTags) ||
    !hierarchicalTags.properties.level1.enum.includes(result.hierarchicalTags?.level1) ||
    !sensitivity.properties.classification.enum.includes(result.sensitivity?.classification)
  ) {
    throw httpError(502, "invalid_document_analysis");
  }
}

async function runCodex({ prompt, task }, config, signal) {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), "studyhub-codex-"));
  const args = [
    "exec", "--ephemeral", "--ignore-user-config", "--ignore-rules",
    "--skip-git-repo-check", "--sandbox", "read-only", "--json",
    "--disable", "plugins", "--disable", "shell_tool", "--disable", "computer_use",
    "--disable", "image_generation", "--disable", "view_image", "--disable", "multi_agent",
    "--disable", "goals",
    "--model", config.model,
    "-c", 'model_provider="agentrouter"',
    "-c", 'model_providers.agentrouter.name="AgentRouter"',
    "-c", `model_providers.agentrouter.base_url=${JSON.stringify(config.baseUrl)}`,
    "-c", 'model_providers.agentrouter.env_key="AGENTROUTER_API_KEY"',
    "-c", 'model_providers.agentrouter.wire_api="responses"',
    "-c", "model_providers.agentrouter.supports_websockets=false",
    "-c", 'approval_policy="never"',
    "-c", 'web_search="disabled"',
    "-c", `model_reasoning_effort=${JSON.stringify(config.reasoningEffort)}`,
    "-c", `model_instructions_file=${JSON.stringify(join(__dirname, "instructions.md"))}`,
  ];
  if (task === "analysis") {
    args.push("--output-schema", join(__dirname, "analysis.schema.json"));
  }
  args.push("-");

  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    CODEX_HOME: cwd,
    AGENTROUTER_API_KEY: config.routerKey,
  };
  const traceResponseEvents = process.env.CODEX_TRACE_RESPONSE_EVENTS === "1";
  if (traceResponseEvents) env.RUST_LOG = "codex_api::sse::responses=trace";
  if (process.platform === "win32") {
    env.SystemRoot = process.env.SystemRoot;
    env.USERPROFILE = cwd;
    env.TEMP = tmpdir();
    env.TMP = tmpdir();
  }

  try {
    const execution = execFileAsync(config.executable, args, {
      cwd,
      env,
      maxBuffer: maxBodyBytes,
      signal,
      windowsHide: true,
    });
    execution.child.stdin?.on("error", () => {});
    execution.child.stdin?.end(prompt, "utf8");

    let stdout;
    try {
      const output = await execution;
      stdout = output.stdout;
      if (traceResponseEvents) logResponseEvents(output.stderr);
    } catch (error) {
      if (traceResponseEvents) {
        logResponseEvents(error.stderr || "");
        await logRouterResponseType(config, signal);
      }
      throw codexFailure(error);
    }

    const events = readEvents(stdout);
    const completed = events.findLast((event) => event?.type === "turn.completed");
    const answer = events.findLast((event) =>
      event?.type === "item.completed" && event.item?.type === "agent_message"
    );
    const text = answer?.item.text?.trim();
    if (!completed || !text) throw httpError(502, "empty_codex_answer");
    if (task === "analysis") checkAnalysis(text);
    return { text, model: config.model, usage: completed.usage };
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 2 }).catch(() => {
      console.error("[codex-worker] temporary_directory_cleanup_failed");
    });
  }
}

function respond(response, status, result) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(result));
}

const config = readConfig();
let running = 0;
const waiting = [];

async function takeSlot(signal) {
  signal.throwIfAborted();
  if (running < config.maxConcurrent) {
    running += 1;
    return;
  }
  if (waiting.length >= maxWaitingJobs) throw httpError(503, "worker_busy");

  await new Promise((resolve, reject) => {
    const ready = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const cancel = () => {
      waiting.splice(waiting.indexOf(ready), 1);
      reject(signal.reason);
    };
    waiting.push(ready);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function releaseSlot() {
  const next = waiting.shift();
  if (next) next();
  else running -= 1;
}

const server = createServer({ requestTimeout: 15000 }, async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    return respond(response, 200, { status: "ok" });
  }
  if (request.method !== "POST" || request.url !== "/generate") {
    return respond(response, 404, { error: "not_found" });
  }

  const authorization = Buffer.from(request.headers.authorization || "");
  if (
    authorization.length !== config.authorization.length ||
    !timingSafeEqual(authorization, config.authorization)
  ) {
    request.resume();
    return respond(response, 401, { error: "unauthorized" });
  }
  if (!config.baseUrl || !config.routerKey) {
    request.resume();
    return respond(response, 503, { error: "router_not_configured" });
  }

  const abort = new AbortController();
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const signal = AbortSignal.any([abort.signal, timeout]);
  response.once("close", () => abort.abort());
  let hasSlot = false;
  try {
    await takeSlot(signal);
    hasSlot = true;
    const job = await readJob(request);
    const result = await runCodex(job, config, signal);
    if (!response.destroyed) respond(response, 200, result);
  } catch (error) {
    if (response.destroyed) return;
    request.resume();
    const failure = timeout.aborted ? httpError(504, "codex_timeout") : error;
    const status = failure.status || 500;
    const code = failure.status ? failure.message : "worker_error";
    if (status >= 500) console.error(`[codex-worker] ${code}`);
    respond(response, status, { error: code });
  } finally {
    if (hasSlot) releaseSlot();
  }
});

server.listen(Number(process.env.PORT || 10000), "0.0.0.0", () => {
  console.log(`[codex-worker] Listening on port ${server.address().port}`);
});
