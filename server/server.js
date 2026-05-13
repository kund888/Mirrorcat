import http from "node:http";
import { URL } from "node:url";
import dns from "node:dns/promises";
import net from "node:net";

const PORT = Number(process.env.PORT || 8787);
const AI_PROVIDER = (process.env.AI_PROVIDER || "openai").toLowerCase();
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const MAX_IMAGE_BYTES = Number(process.env.MAX_IMAGE_BYTES || 6 * 1024 * 1024);
const RATE_LIMIT_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE || 20);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const rateBuckets = new Map();

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    general_prompt: { type: "string" },
    json_prompt: {
      type: "object",
      additionalProperties: false,
      properties: {
        subject: { type: "string" },
        scene: { type: "string" },
        style: { type: "string" },
        composition: { type: "string" },
        lighting: { type: "string" },
        colors: { type: "array", items: { type: "string" } },
        camera: { type: "string" },
        details: { type: "array", items: { type: "string" } },
        negative_prompt: { type: "array", items: { type: "string" } }
      },
      required: [
        "subject",
        "scene",
        "style",
        "composition",
        "lighting",
        "colors",
        "camera",
        "details",
        "negative_prompt"
      ]
    }
  },
  required: ["general_prompt", "json_prompt"]
};

const server = http.createServer(async (req, res) => {
  try {
    const origin = req.headers.origin || "";
    setCorsHeaders(res, origin);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host}`);
    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true, provider: AI_PROVIDER });
      return;
    }

    if (req.method !== "POST" || url.pathname !== "/api/reverse-prompt") {
      sendJson(res, 404, { error: "not_found", message: "接口不存在。" });
      return;
    }

    if (!isAllowedOrigin(origin)) {
      sendJson(res, 403, { error: "forbidden_origin", message: "当前来源未被允许。" });
      return;
    }

    const clientId = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown";
    if (!takeRateLimitToken(String(clientId))) {
      sendJson(res, 429, { error: "rate_limited", message: "请求过于频繁，请稍后再试。" });
      return;
    }

    const body = await readJsonBody(req, MAX_IMAGE_BYTES + 64 * 1024);
    const normalized = await normalizeImageInput(body);
    const modelResult = await reversePrompt(normalized, body.context || {});

    sendJson(res, 200, {
      ...modelResult,
      source: {
        image_url: body.image_url || "",
        page_url: body.page_url || "",
        width: Number(body.width || 0),
        height: Number(body.height || 0)
      }
    });
  } catch (error) {
    const status = error.statusCode || 500;
    sendJson(res, status, {
      error: error.code || "server_error",
      message: error.publicMessage || "服务端处理失败，请稍后再试。"
    });
  }
});

server.listen(PORT, () => {
  console.log(`Reverse prompt proxy listening on http://localhost:${PORT}`);
});

function setCorsHeaders(res, origin) {
  if (isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
  }
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.length > 0) return ALLOWED_ORIGINS.includes(origin);
  return origin.startsWith("chrome-extension://") || origin.startsWith("http://localhost:");
}

function takeRateLimitToken(clientId) {
  const now = Date.now();
  const bucket = rateBuckets.get(clientId) || { count: 0, resetAt: now + 60_000 };
  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + 60_000;
  }
  bucket.count += 1;
  rateBuckets.set(clientId, bucket);
  return bucket.count <= RATE_LIMIT_PER_MINUTE;
}

async function readJsonBody(req, limit) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > limit) {
      throw publicError(413, "payload_too_large", "图片或请求内容过大。");
    }
  }

  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw publicError(400, "invalid_json", "请求格式不是有效 JSON。");
  }
}

async function normalizeImageInput(body) {
  if (typeof body.image_base64 === "string" && body.image_base64.startsWith("data:image/")) {
    const bytes = estimateBase64Bytes(body.image_base64);
    if (bytes > MAX_IMAGE_BYTES) {
      throw publicError(413, "image_too_large", "图片过大，请选择小于限制的图片。");
    }
    return { type: "base64", value: body.image_base64 };
  }

  if (typeof body.image_url === "string" && body.image_url) {
    const parsed = new URL(body.image_url);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw publicError(400, "unsupported_image_url", "仅支持 HTTP 或 HTTPS 图片地址。");
    }
    return await fetchRemoteImageDataUrl(parsed);
  }

  throw publicError(400, "missing_image", "没有收到可处理的图片。");
}

function estimateBase64Bytes(dataUrl) {
  const base64 = dataUrl.split(",", 2)[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}

async function assertPublicUrl(url) {
  const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (records.length === 0) {
    throw publicError(400, "image_host_unreachable", "图片域名无法解析。");
  }
  for (const record of records) {
    if (!isPublicIp(record.address)) {
      throw publicError(400, "private_image_url", "不允许读取内网或本机图片地址。");
    }
  }
}

function isPublicIp(address) {
  if (net.isIPv4(address)) {
    const parts = address.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return false;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
    if (parts[0] === 192 && parts[1] === 168) return false;
    if (parts[0] === 169 && parts[1] === 254) return false;
    return true;
  }

  if (net.isIPv6(address)) {
    const normalized = address.toLowerCase();
    return !(
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80:")
    );
  }

  return false;
}

async function reversePrompt(image, context) {
  if (AI_PROVIDER === "gemini") {
    return reversePromptWithGemini(image, context);
  }

  if (AI_PROVIDER !== "openai") {
    throw publicError(500, "unsupported_provider", "AI_PROVIDER 只能设置为 openai 或 gemini。");
  }

  return reversePromptWithOpenAI(image, context);
}

async function reversePromptWithOpenAI(image, context) {
  if (!OPENAI_API_KEY) {
    throw publicError(500, "missing_api_key", "服务端未配置 OPENAI_API_KEY。");
  }

  const imageContent =
    image.type === "base64"
      ? { type: "input_image", image_url: image.value }
      : { type: "input_image", image_url: image.value };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      input: [
        {
          role: "system",
          content:
            "你是图片生成提示词反推助手。输出反推提示词，不是普通图片描述。只描述可见视觉信息，不声称真人身份，不编造看不见的信息。"
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text:
                "根据图片生成两种结果：1) general_prompt，用英文写成通用图片生成提示词，包含主体、场景、风格、构图、光线、色彩、材质、镜头和质量词；2) json_prompt，按 schema 填充结构化字段。页面上下文：" +
                JSON.stringify(context).slice(0, 1200)
            },
            imageContent
          ]
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "reverse_prompt_result",
          schema: JSON_SCHEMA,
          strict: true
        }
      }
    })
  });

  if (!response.ok) {
    throw publicError(response.status, "model_error", "模型服务调用失败。");
  }

  const payload = await response.json();
  const outputText = payload.output_text || extractOutputText(payload);
  if (!outputText) {
    throw publicError(502, "empty_model_output", "模型没有返回可用结果。");
  }

  try {
    return JSON.parse(outputText);
  } catch {
    throw publicError(502, "invalid_model_output", "模型返回格式无法解析。");
  }
}

async function reversePromptWithGemini(image, context) {
  if (!GEMINI_API_KEY) {
    throw publicError(500, "missing_api_key", "服务端未配置 GEMINI_API_KEY。");
  }

  const inlineImage = parseDataUrl(image.value);
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text:
                "你是图片生成提示词反推助手。输出反推提示词，不是普通图片描述。只描述可见视觉信息，不声称真人身份，不编造看不见的信息。"
            }
          ]
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text:
                  "根据图片生成两种结果：1) general_prompt，用英文写成通用图片生成提示词，包含主体、场景、风格、构图、光线、色彩、材质、镜头和质量词；2) json_prompt，按 schema 填充结构化字段。页面上下文：" +
                  JSON.stringify(context).slice(0, 1200)
              },
              {
                inlineData: {
                  mimeType: inlineImage.mimeType,
                  data: inlineImage.base64
                }
              }
            ]
          }
        ],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: JSON_SCHEMA
        }
      })
    }
  );

  if (!response.ok) {
    throw publicError(response.status, "model_error", "Gemini 模型服务调用失败。");
  }

  const payload = await response.json();
  const outputText = extractGeminiOutputText(payload);
  if (!outputText) {
    throw publicError(502, "empty_model_output", "Gemini 没有返回可用结果。");
  }

  try {
    return JSON.parse(outputText);
  } catch {
    throw publicError(502, "invalid_model_output", "Gemini 返回格式无法解析。");
  }
}

async function fetchRemoteImageDataUrl(initialUrl) {
  let currentUrl = initialUrl;

  for (let redirectCount = 0; redirectCount < 4; redirectCount += 1) {
    await assertPublicUrl(currentUrl);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    let response;
    try {
      response = await fetch(currentUrl, {
        method: "GET",
        signal: controller.signal,
        redirect: "manual",
        headers: { accept: "image/*" }
      });
    } finally {
      clearTimeout(timeout);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) {
        throw publicError(400, "image_redirect_without_location", "图片重定向地址无效。");
      }
      currentUrl = new URL(location, currentUrl);
      if (!["http:", "https:"].includes(currentUrl.protocol)) {
        throw publicError(400, "unsupported_image_url", "仅支持 HTTP 或 HTTPS 图片地址。");
      }
      continue;
    }

    if (!response.ok) {
      throw publicError(400, "image_unreachable", "图片无法访问。");
    }

    const type = response.headers.get("content-type")?.split(";")[0]?.trim() || "";
    const length = Number(response.headers.get("content-length") || 0);
    if (!type.startsWith("image/")) {
      throw publicError(400, "unsupported_image_type", "链接内容不是图片。");
    }
    if (length > MAX_IMAGE_BYTES) {
      throw publicError(413, "image_too_large", "图片过大，请选择小于限制的图片。");
    }

    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      throw publicError(413, "image_too_large", "图片过大，请选择小于限制的图片。");
    }

    const base64 = Buffer.from(bytes).toString("base64");
    return { type: "base64", value: `data:${type};base64,${base64}` };
  }

  throw publicError(400, "too_many_redirects", "图片重定向次数过多。");
}

function extractOutputText(payload) {
  return payload.output
    ?.flatMap((item) => item.content || [])
    .filter((content) => content.type === "output_text")
    .map((content) => content.text)
    .join("\n");
}

function extractGeminiOutputText(payload) {
  return payload.candidates
    ?.flatMap((candidate) => candidate.content?.parts || [])
    .map((part) => part.text || "")
    .join("\n")
    .trim();
}

function parseDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    throw publicError(400, "invalid_image_data", "图片数据格式无效。");
  }
  return { mimeType: match[1], base64: match[2] };
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function publicError(statusCode, code, publicMessage) {
  const error = new Error(publicMessage);
  error.statusCode = statusCode;
  error.code = code;
  error.publicMessage = publicMessage;
  return error;
}
