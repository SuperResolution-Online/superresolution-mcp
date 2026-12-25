#!/usr/bin/env node
/**
 * SuperResolution Online — Official Local MCP Server v2.0.0 (stdio JSON-RPC 2.0)
 *
 * Zero-dependency Node 18+ MCP bridge for Claude Code, Claude Desktop, OpenAI Codex,
 * Google Antigravity (AGY), Cursor, and Windsurf.
 *
 * Features:
 * - Local `image_path` reading & automatic `output_path` PNG disk saving
 * - `batch_process_images` concurrent local folder/list batch processing (up to 20 photos, 3 workers)
 * - `pipeline_image` 2-step AI workflows (`humanize_then_4x`, `remove_bg_then_4x`)
 * - Optional `max_credits` budget guard, MCP Tool Annotations, built-in Prompts & Resources
 */

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, parse, resolve } from "node:path";
import { createInterface } from "node:readline";

const SERVER_NAME = "superresolution-mcp";
const SERVER_VERSION = "2.0.0";
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_BATCH_FILES = 20;
const DEFAULT_BASE_URL = "https://superresolution.online";

const BASE_URL = (process.env.SUPERRESOLUTION_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
const API_KEY = (process.env.SUPERRESOLUTION_API_KEY || "").trim();

const SUPPORTED_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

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
  max_credits: {
    type: "integer",
    minimum: 1,
    description:
      "Optional safety budget ceiling. If the computed credit cost exceeds max_credits, execution is refused with 0 credits charged.",
  },
};

const TOOLS = [
  {
    name: "get_credits",
    description:
      "Check your SuperResolution Online account credit balance, active plan, MCP eligibility, and optional credit cost estimate. Costs 0 credits.",
    annotations: {
      title: "Check Credits & Estimate Cost",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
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
            "pipeline_image",
          ],
          description: "Optional tool name to estimate credit cost for.",
        },
        action: {
          type: "string",
          enum: ["remove_bg", "change_bg", "blur_bg", "remove_object"],
          description: "Optional edit_image_background action for cost estimation.",
        },
        pipeline: {
          type: "string",
          enum: ["humanize_then_4x", "remove_bg_then_4x"],
          description: "Optional pipeline_image workflow for cost estimation.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "upscale_image",
    description:
      "Upscale a local or remote image by 2x, 4x, or 8x (up to 34 MP / 8K UHD) with AI super-resolution and save the lossless PNG to disk. Charges 12 credits/output MP (min 12). Requires an active Pro subscription.",
    annotations: {
      title: "AI Image Upscaler (2x–8x)",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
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
    annotations: {
      title: "AI Photo Enhancer",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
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
    annotations: {
      title: "AI Old Photo Restoration",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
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
    annotations: {
      title: "AI Image Humanizer",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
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
    annotations: {
      title: "AI Background & Object Editor",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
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
  {
    name: "pipeline_image",
    description:
      "Run a 2-step AI image pipeline in 1 call (`humanize_then_4x` or `remove_bg_then_4x`) and save the final 4K PNG to disk. Requires an active Pro subscription.",
    annotations: {
      title: "2-Step AI Image Pipeline",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        ...LOCAL_IMAGE_INPUT_PROPERTIES,
        pipeline: {
          type: "string",
          enum: ["humanize_then_4x", "remove_bg_then_4x"],
          default: "humanize_then_4x",
          description: "2-step workflow preset.",
        },
        preset: {
          type: "string",
          enum: ["natural", "candid", "studio", "editorial"],
          default: "natural",
          description: "Optional realism preset when pipeline is humanize_then_4x.",
        },
      },
      required: ["pipeline"],
      additionalProperties: false,
    },
  },
  {
    name: "batch_process_images",
    description:
      "Batch-process up to 20 local images from an `input_dir` or explicit `image_paths` array using a 3-worker concurrent queue, automatically saving all outputs to `output_dir` (or beside each source file) and returning a summary report. Requires an active Pro subscription.",
    annotations: {
      title: "Batch Folder Image Processor",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        input_dir: {
          type: "string",
          description: "Local directory containing PNG/JPEG/WebP/GIF images (non-recursive, max 20 images). Provide input_dir or image_paths.",
        },
        image_paths: {
          type: "array",
          items: { type: "string" },
          maxItems: MAX_BATCH_FILES,
          description: "Explicit list of local image file paths (max 20). Provide input_dir or image_paths.",
        },
        output_dir: {
          type: "string",
          description: "Optional destination directory for processed PNGs (created automatically if missing).",
        },
        tool: {
          type: "string",
          enum: [
            "upscale_image",
            "enhance_photo",
            "restore_old_photo",
            "humanize_ai_image",
            "edit_image_background",
            "pipeline_image",
          ],
          description: "Image tool to apply to every photo in the batch.",
        },
        scale: { type: "integer", enum: [2, 4, 8], description: "Scale factor for upscale_image (default 4)." },
        mode: { type: "string", enum: ["general", "unblur", "text", "face"], description: "Mode for enhance_photo." },
        action: {
          type: "string",
          enum: ["remove_bg", "change_bg", "blur_bg", "remove_object"],
          description: "Action for edit_image_background.",
        },
        pipeline: {
          type: "string",
          enum: ["humanize_then_4x", "remove_bg_then_4x"],
          description: "Workflow for pipeline_image.",
        },
        preset: { type: "string", description: "Optional style preset." },
        prompt: { type: "string", description: "Optional prompt for change_bg / remove_object." },
        max_credits_per_image: {
          type: "integer",
          minimum: 1,
          description: "Optional safety ceiling applied per image.",
        },
        concurrency: {
          type: "integer",
          minimum: 1,
          maximum: 3,
          default: 3,
          description: "Parallel worker count (1–3, default 3).",
        },
      },
      required: ["tool"],
      additionalProperties: false,
    },
  },
] as const;

const TOOL_NAMES = new Set<string>(TOOLS.map((t) => t.name));

const PROMPTS = [
  {
    name: "humanize_and_4k",
    description: "Turn a synthetic AI render into a believable 35mm photograph and upscale 4x to Ultra HD.",
    arguments: [
      { name: "image", description: "Local file path or HTTPS image URL", required: true },
      { name: "preset", description: "natural | candid | studio | editorial (default natural)" },
    ],
  },
  {
    name: "upscale_project_assets",
    description: "Check credit balance and batch-upscale a local assets directory with a safe per-image budget.",
    arguments: [
      { name: "input_dir", description: "Local folder path (e.g. ./public/images)", required: true },
      { name: "scale", description: "2, 4, or 8 (default 4)" },
      { name: "max_credits_per_image", description: "Optional per-image credit ceiling" },
    ],
  },
  {
    name: "prepare_ecommerce_product",
    description: "Cut out the product background cleanly and upscale 4x for storefront listings.",
    arguments: [{ name: "image", description: "Product image path or URL", required: true }],
  },
];

const RESOURCES = [
  {
    uri: "sr://tools/pricing",
    name: "SuperResolution MCP Pricing & Credit Schedule",
    description: "Transparent credit rates for every MCP tool, Pro plans, and custom top-up tiers.",
    mimeType: "application/json",
  },
  {
    uri: "sr://account/credits",
    name: "Authenticated Account Credit Balance",
    description: "Live credit balance, active plan, and MCP eligibility for your account.",
    mimeType: "application/json",
  },
];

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
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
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

function defaultOutputPath(
  inputPath: string,
  toolName: string,
  args: Record<string, unknown>,
  overrideDir?: string,
): string {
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
  } else if (toolName === "pipeline_image") {
    const p = typeof args.pipeline === "string" ? args.pipeline : "humanize_then_4x";
    suffix = p.replace(/_/g, "-");
  }
  const destDir = overrideDir ? resolve(overrideDir) : parsed.dir;
  return join(destDir, `${parsed.name}-${suffix}.png`);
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

async function runSingleImageTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  outputDirOverride?: string,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const { image_path, output_path, ...restArgs } = rawArgs;
  const payload: Record<string, unknown> = { tool: toolName, ...restArgs };

  let resolvedInputPath: string | null = null;
  if (typeof image_path === "string" && image_path.trim()) {
    resolvedInputPath = resolve(image_path.trim());
    let fileStat;
    try {
      fileStat = await stat(resolvedInputPath);
    } catch {
      return { ok: false, data: { code: "file_not_found", error: `Local file not found: ${resolvedInputPath}` } };
    }
    if (!fileStat.isFile()) {
      return { ok: false, data: { code: "invalid_file", error: `Path is not a file: ${resolvedInputPath}` } };
    }
    if (fileStat.size > MAX_UPLOAD_BYTES) {
      return { ok: false, data: { code: "image_too_large", error: "Local image exceeds the 20 MB limit." } };
    }

    const bytes = await readFile(resolvedInputPath);
    const mime = detectMime(bytes, resolvedInputPath);
    if (!mime) {
      return {
        ok: false,
        data: { code: "unsupported_format", error: "Unsupported local image format. Use PNG, JPEG, WebP, or GIF." },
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
  if (!res.ok) return { ok: false, data };

  const targetPath =
    typeof output_path === "string" && output_path.trim()
      ? resolve(output_path.trim())
      : resolvedInputPath
        ? defaultOutputPath(resolvedInputPath, toolName, rawArgs, outputDirOverride)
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

  return { ok: true, data };
}

async function handleBatchProcess(
  rawArgs: Record<string, unknown>,
): Promise<{ isError: boolean; content: Array<{ type: "text"; text: string }> }> {
  const targetTool = typeof rawArgs.tool === "string" ? rawArgs.tool : "";
  const allowedBatchTools = new Set([
    "upscale_image",
    "enhance_photo",
    "restore_old_photo",
    "humanize_ai_image",
    "edit_image_background",
    "pipeline_image",
  ]);
  if (!allowedBatchTools.has(targetTool)) {
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ code: "invalid_tool", error: `Unsupported batch tool: ${targetTool}` }, null, 2) }],
    };
  }

  let files: string[] = [];
  if (Array.isArray(rawArgs.image_paths) && rawArgs.image_paths.length > 0) {
    files = rawArgs.image_paths.filter((p): p is string => typeof p === "string" && p.trim().length > 0).map((p) => resolve(p.trim()));
  } else if (typeof rawArgs.input_dir === "string" && rawArgs.input_dir.trim()) {
    const dir = resolve(rawArgs.input_dir.trim());
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      files = entries
        .filter((e) => e.isFile() && SUPPORTED_EXTS.has(extname(e.name).toLowerCase()))
        .map((e) => join(dir, e.name))
        .sort();
    } catch (err) {
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify({ code: "dir_error", error: `Cannot read input_dir ${dir}: ${(err as Error).message}` }, null, 2) }],
      };
    }
  }

  if (files.length === 0) {
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ code: "no_images", error: "No supported images found in input_dir or image_paths." }, null, 2) }],
    };
  }
  if (files.length > MAX_BATCH_FILES) {
    files = files.slice(0, MAX_BATCH_FILES);
  }

  const outputDir = typeof rawArgs.output_dir === "string" && rawArgs.output_dir.trim() ? rawArgs.output_dir.trim() : undefined;
  const concurrency = Math.max(1, Math.min(3, Math.round(Number(rawArgs.concurrency) || 3)));

  const sharedParams: Record<string, unknown> = {};
  for (const key of ["scale", "mode", "action", "pipeline", "preset", "prompt"] as const) {
    if (rawArgs[key] !== undefined) sharedParams[key] = rawArgs[key];
  }
  if (rawArgs.max_credits_per_image !== undefined) {
    sharedParams.max_credits = rawArgs.max_credits_per_image;
  }

  const results: Array<Record<string, unknown>> = new Array(files.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= files.length) break;
      const inputPath = files[idx];
      const out = await runSingleImageTool(targetTool, { ...sharedParams, image_path: inputPath }, outputDir);
      results[idx] = {
        input_path: inputPath,
        ok: out.ok,
        ...(out.ok
          ? {
              saved_to: out.data.saved_to ?? null,
              output_url: out.data.output_url ?? null,
              credits_used: out.data.credits_used ?? 0,
              credits_remaining: out.data.credits_remaining ?? null,
            }
          : {
              code: out.data.code ?? "error",
              error: out.data.error ?? "Failed",
            }),
      };
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()));

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  const totalCreditsUsed = results.reduce((sum, r) => sum + (Number(r.credits_used) || 0), 0);
  const lastRemaining = [...results].reverse().find((r) => typeof r.credits_remaining === "number")?.credits_remaining ?? null;

  return {
    isError: succeeded === 0,
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            tool: targetTool,
            total: results.length,
            succeeded,
            failed,
            total_credits_used: totalCreditsUsed,
            credits_remaining: lastRemaining,
            results,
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
    for (const k of ["image_width", "image_height", "scale", "tool", "action", "pipeline"] as const) {
      if (rawArgs[k] !== undefined && rawArgs[k] !== null) qs.set(k, String(rawArgs[k]));
    }
    const url = `${BASE_URL}/api/v1/credits/${qs.toString() ? `?${qs.toString()}` : ""}`;
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
    });
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    return { isError: !res.ok, content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  }

  if (toolName === "batch_process_images") {
    return handleBatchProcess(rawArgs);
  }

  const outcome = await runSingleImageTool(toolName, rawArgs);
  return {
    isError: !outcome.ok,
    content: [{ type: "text", text: JSON.stringify(outcome.data, null, 2) }],
  };
}

async function handleRequest(msg: JsonRpcRequest): Promise<void> {
  const { id, method, params } = msg;

  if (method === "notifications/initialized" || method.startsWith("notifications/")) return;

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
        prompts: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
      },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions:
        "SuperResolution Online MCP Server v2.0. Supports local `image_path` (auto-saves PNG), `batch_process_images` folder processing, `pipeline_image` 2-step workflows, and `max_credits` budget protection. Requires SUPERRESOLUTION_API_KEY from an active Pro account at https://superresolution.online/dashboard/#mcp-keys.",
    });
    return;
  }

  if (method === "tools/list") {
    sendResult(id, { tools: TOOLS });
    return;
  }

  if (method === "prompts/list") {
    sendResult(id, { prompts: PROMPTS });
    return;
  }

  if (method === "prompts/get") {
    const name = typeof params?.name === "string" ? params.name : "";
    const args = (params?.arguments && typeof params.arguments === "object" ? params.arguments : {}) as Record<string, string | undefined>;
    if (name === "humanize_and_4k") {
      sendResult(id, {
        description: "Humanize an AI photo and upscale to 4K in one pipeline.",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Run SuperResolution pipeline_image (pipeline: "humanize_then_4x", preset: "${args.preset || "natural"}") on "${args.image || "<IMAGE_PATH>"}". First check credits via get_credits, then run the pipeline and report saved_to and credits_remaining.`,
            },
          },
        ],
      });
      return;
    }
    if (name === "upscale_project_assets") {
      sendResult(id, {
        description: "Batch-upscale a local assets directory safely.",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Call get_credits, then run batch_process_images on input_dir "${args.input_dir || "./public/images"}" with tool="upscale_image", scale=${args.scale || 4}${args.max_credits_per_image ? `, max_credits_per_image=${args.max_credits_per_image}` : ""}. Summarize saved files and total credits used.`,
            },
          },
        ],
      });
      return;
    }
    if (name === "prepare_ecommerce_product") {
      sendResult(id, {
        description: "Cut out background and upscale 4x for e-commerce.",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Run SuperResolution pipeline_image (pipeline: "remove_bg_then_4x") on "${args.image || "<PRODUCT_IMAGE>"}". Return saved_to and credits_remaining.`,
            },
          },
        ],
      });
      return;
    }
    sendError(id, -32602, `Unknown prompt: ${name}`);
    return;
  }

  if (method === "resources/list") {
    sendResult(id, { resources: RESOURCES });
    return;
  }

  if (method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri : "";
    if (uri === "sr://tools/pricing") {
      sendResult(id, {
        contents: [
          {
            uri,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                credits_per_mp: 12,
                min_credits: 12,
                high_cost_credits: 120,
                pro_monthly_usd: 19.99,
                pro_monthly_credits: 1600,
                pro_topup_rate_per_usd: 80,
                pro_bulk_topup_50_plus_rate_per_usd: 90,
                docs: "https://superresolution.online/mcp/",
              },
              null,
              2,
            ),
          },
        ],
      });
      return;
    }
    if (uri === "sr://account/credits") {
      if (!API_KEY) {
        sendError(id, -32001, "SUPERRESOLUTION_API_KEY is required to read sr://account/credits.");
        return;
      }
      const res = await fetch(`${BASE_URL}/api/v1/credits/`, {
        headers: { Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
      });
      const text = await res.text();
      sendResult(id, { contents: [{ uri, mimeType: "application/json", text }] });
      return;
    }
    sendError(id, -32602, `Unknown resource URI: ${uri}`);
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
            text: JSON.stringify({ code: "client_error", error: err instanceof Error ? err.message : String(err) }, null, 2),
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
