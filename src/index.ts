#!/usr/bin/env node
/**
 * SuperResolution Online — Official Local MCP Server (stdio JSON-RPC 2.0)
 *
 * Zero-dependency Node 18+ MCP bridge for Claude Code, Cursor, Windsurf, and
 * Antigravity. Supports reading local `image_path` files directly from disk and
 * saving processed results straight to `output_path`.
 *
 * Environment variables:
 *   SUPERRESOLUTION_API_KEY   Required. Pro API key (sr_live_...) from https://superresolution.online/dashboard
 *   SUPERRESOLUTION_BASE_URL  Optional. Defaults to https://superresolution.online
 */

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, parse, resolve } from "node:path";
import { createInterface } from "node:readline";

const SERVER_NAME = "superresolution-mcp";
const SERVER_VERSION = "1.0.0";
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const DEFAULT_BASE_URL = "https://superresolution.online";

const BASE_URL = (process.env.SUPERRESOLUTION_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
const API_KEY = (process.env.SUPERRESOLUTION_API_KEY || "").trim();

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const LOCAL_IMAGE_INPUT_PROPERTIES = {
  image_path: {
    type: "string",
    description:
      "Local filesystem path to the input image (PNG, JPEG, WebP, or GIF, up to 20 MB). Provide one of image_path, image_url, or image_base64.",
  },
  image_url: {
    type: "string",
    description:
      "Public HTTPS URL of the input image (up to 20 MB). Provide one of image_path, image_url, or image_base64.",
  },
  image_base64: {
    type: "string",
    description:
      "Base64-encoded image string or data:image/...;base64,... URI. Provide one of image_path, image_url, or image_base64.",
  },
  output_path: {
    type: "string",
    description:
      "Optional local path where the processed PNG will be saved. When image_path is provided and output_path is omitted, saves automatically beside the source image.",
  },
};

const TOOLS = [
  {
    name: "get_credits",
    description:
      "Check your SuperResolution Online account credit balance, active plan, MCP eligibility, and optional credit cost estimate. Costs 0 credits.",
    inputSchema: {
      type: "object",
      properties: {
        image_width: { type: "integer", minimum: 1, description: "Optional input image width in pixels." },
        image_height: { type: "integer", minimum: 1, description: "Optional input image height in pixels." },
        scale: { type: "integer", enum: [2, 4, 8], description: "Optional upscale factor (2, 4, or 8)." },
        tool: {
          type: "string",
          enum: [
            "upscale_image",
            "enhance_photo",
            "restore_old_photo",
            "humanize_ai_image",
            "edit_image_background",
          ],
          description: "Optional tool name to estimate credit cost for.",
        },
        action: {
          type: "string",
          enum: ["remove_bg", "change_bg", "blur_bg", "remove_object"],
          description: "Optional edit_image_background action for cost estimation.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "upscale_image",
    description:
      "Upscale a local or remote image by 2x, 4x, or 8x (up to 34 MP / 8K UHD) with AI super-resolution and save the lossless PNG to disk. Charges 12 credits/output MP (min 12). Requires an active Pro subscription.",
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
        scale: {
          type: "integer",
          enum: [2, 4, 8],
          default: 4,
          description: "Upscale multiplier: 2, 4 (recommended), or 8.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "enhance_photo",
    description:
      "One-click AI photo enhancement (general clarity, unblur, sharp text recovery, or facial detail fixing) and save to disk. Charges 12 credits/input MP (min 12). Requires an active Pro subscription.",
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
        mode: {
          type: "string",
          enum: ["general", "unblur", "text", "face"],
          default: "general",
          description: "Enhancement mode: general, unblur, text, or face.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "restore_old_photo",
    description:
      "Restore scratched, torn, creased, or faded vintage photos and save the restored PNG to disk. Flat 120 credits per image. Requires an active Pro subscription.",
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "humanize_ai_image",
    description:
      "Make synthetic Midjourney, Flux, or ChatGPT images look like authentic 35mm photographs with natural skin pores and lighting, saving the clean PNG to disk. Flat 120 credits per image. Requires an active Pro subscription.",
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
        preset: {
          type: "string",
          enum: ["natural", "candid", "studio", "editorial"],
          default: "natural",
          description: "Optional photographic realism style preset.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "edit_image_background",
    description:
      "Remove background (transparent PNG, 12 credits), replace background scene (120 credits), add DSLR bokeh blur (120 credits), or erase unwanted objects (120 credits), saving the result to disk. Requires an active Pro subscription.",
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
        action: {
          type: "string",
          enum: ["remove_bg", "change_bg", "blur_bg", "remove_object"],
          default: "remove_bg",
          description: "Background or cleanup action to run.",
        },
        prompt: {
          type: "string",
          description: "Scene description for change_bg or object description for remove_object.",
        },
        preset: {
          type: "string",
          description: "Optional preset id for change_bg or blur_bg.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
] as const;

const TOOL_NAMES = new Set<string>(TOOLS.map((t) => t.name));

function writeMessage(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id: string | number | null | undefined, result: unknown): void {
  writeMessage({ jsonrpc: "2.0", id: id ?? null, result });
}

function sendError(id: string | number | null | undefined, code: number, message: string): void {
  writeMessage({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

function detectMime(bytes: Buffer, filePath: string): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 6) {
    const hdr = bytes.subarray(0, 6).toString("ascii");
    if (hdr === "GIF87a" || hdr === "GIF89a") return "image/gif";
  }
  const ext = extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return null;
}

function defaultOutputPath(inputPath: string, toolName: string, args: Record<string, unknown>): string {
  const parsed = parse(resolve(inputPath));
  let suffix = "processed";
  if (toolName === "upscale_image") {
    const scale = args.scale === 2 || args.scale === 8 ? args.scale : 4;
    suffix = `upscaled-${scale}x`;
  } else if (toolName === "enhance_photo") {
    suffix = typeof args.mode === "string" && args.mode !== "general" ? `enhanced-${args.mode}` : "enhanced";
  } else if (toolName === "restore_old_photo") {
    suffix = "restored";
  } else if (toolName === "humanize_ai_image") {
    suffix = "humanized";
  } else if (toolName === "edit_image_background") {
    const action = typeof args.action === "string" ? args.action : "remove_bg";
    suffix = action.replace(/_/g, "-");
  }
  return join(parsed.dir, `${parsed.name}-${suffix}.png`);
}

function missingKeyResponse(): { isError: true; content: Array<{ type: "text"; text: string }> } {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            code: "missing_api_key",
            error:
              "SUPERRESOLUTION_API_KEY is not set. Create a Pro API key at https://superresolution.online/dashboard/#mcp-keys and pass it in your MCP server env.",
            docs_url: "https://superresolution.online/mcp/",
          },
          null,
          2,
        ),
      },
    ],
  };
}

async function handleToolCall(
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<{ isError: boolean; content: Array<{ type: "text"; text: string }> }> {
  if (!API_KEY) return missingKeyResponse();

  if (toolName === "get_credits") {
    const qs = new URLSearchParams();
    for (const k of ["image_width", "image_height", "scale", "tool", "action"] as const) {
      if (rawArgs[k] !== undefined && rawArgs[k] !== null) {
        qs.set(k, String(rawArgs[k]));
      }
    }
    const url = `${BASE_URL}/api/v1/credits/${qs.toString() ? `?${qs.toString()}` : ""}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        Accept: "application/json",
      },
    });
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    return {
      isError: !res.ok,
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }

  const { image_path, output_path, ...restArgs } = rawArgs;
  const payload: Record<string, unknown> = { tool: toolName, ...restArgs };

  let resolvedInputPath: string | null = null;
  if (typeof image_path === "string" && image_path.trim()) {
    resolvedInputPath = resolve(image_path.trim());
    let fileStat;
    try {
      fileStat = await stat(resolvedInputPath);
    } catch {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ code: "file_not_found", error: `Local file not found: ${resolvedInputPath}` }, null, 2),
          },
        ],
      };
    }
    if (!fileStat.isFile()) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ code: "invalid_file", error: `Path is not a file: ${resolvedInputPath}` }, null, 2),
          },
        ],
      };
    }
    if (fileStat.size > MAX_UPLOAD_BYTES) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({ code: "image_too_large", error: "Local image exceeds the 20 MB limit." }, null, 2),
          },
        ],
      };
    }

    const bytes = await readFile(resolvedInputPath);
    const mime = detectMime(bytes, resolvedInputPath);
    if (!mime) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { code: "unsupported_format", error: "Unsupported local image format. Use PNG, JPEG, WebP, or GIF." },
              null,
              2,
            ),
          },
        ],
      };
    }
    payload.image_base64 = `data:${mime};base64,${bytes.toString("base64")}`;
  }

  const res = await fetch(`${BASE_URL}/api/v1/process/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as Record<string, unknown>;
  if (!res.ok) {
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }

  // Save output PNG locally when `output_path` was explicitly requested OR when a local `image_path` was provided.
  const targetPath =
    typeof output_path === "string" && output_path.trim()
      ? resolve(output_path.trim())
      : resolvedInputPath
        ? defaultOutputPath(resolvedInputPath, toolName, rawArgs)
        : null;

  if (targetPath && typeof data.output_url === "string") {
    try {
      const imgRes = await fetch(data.output_url);
      if (!imgRes.ok) {
        data.save_warning = `Processed successfully, but downloading output_url to ${targetPath} failed (HTTP ${imgRes.status}).`;
      } else {
        const outBytes = Buffer.from(await imgRes.arrayBuffer());
        await mkdir(dirname(targetPath), { recursive: true });
        await writeFile(targetPath, outBytes);
        data.saved_to = targetPath;
        data.saved_bytes = outBytes.byteLength;
      }
    } catch (err) {
      data.save_warning = `Processed successfully, but writing ${targetPath} failed: ${(err as Error).message}`;
    }
  }

  return {
    isError: false,
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

async function handleRequest(msg: JsonRpcRequest): Promise<void> {
  const { id, method, params } = msg;

  // Notifications carry no response.
  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return;
  }

  if (method === "ping") {
    sendResult(id, {});
    return;
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof params?.protocolVersion === "string" && params.protocolVersion.trim()
        ? params.protocolVersion.trim()
        : DEFAULT_PROTOCOL_VERSION;
    sendResult(id, {
      protocolVersion: requestedVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
      instructions:
        "SuperResolution Online MCP Server. Pass local `image_path` (auto-saves PNG to `output_path`) or `image_url`. Requires SUPERRESOLUTION_API_KEY from an active Pro account at https://superresolution.online/dashboard/#mcp-keys.",
    });
    return;
  }

  if (method === "tools/list") {
    sendResult(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name : "";
    if (!TOOL_NAMES.has(toolName)) {
      sendError(id, -32602, `Unknown tool: ${toolName}`);
      return;
    }
    const args =
      params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      const result = await handleToolCall(toolName, args);
      sendResult(id, result);
    } catch (err) {
      sendResult(id, {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { code: "client_error", error: err instanceof Error ? err.message : String(err) },
              null,
              2,
            ),
          },
        ],
      });
    }
    return;
  }

  sendError(id, -32601, `Method not found: ${method}`);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: JsonRpcRequest;
  try {
    parsed = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    sendError(null, -32700, "Parse error: invalid JSON");
    return;
  }
  if (!parsed || parsed.jsonrpc !== "2.0" || typeof parsed.method !== "string") {
    sendError(parsed?.id ?? null, -32600, "Invalid Request");
    return;
  }
  void handleRequest(parsed);
});
