import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const DIST_BIN = resolve(process.cwd(), "dist/index.js");

function tinyPngBuffer() {
  const buf = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  Buffer.from("IHDR", "ascii").copy(buf, 12);
  buf.writeUInt32BE(256, 16);
  buf.writeUInt32BE(256, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function startRpcClient(env) {
  const child = spawn(process.execPath, [DIST_BIN], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const pending = new Map();
  let buffer = "";

  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      const resolver = pending.get(msg.id);
      if (resolver) {
        pending.delete(msg.id);
        resolver(msg);
      }
    }
  });

  const call = (method, params, id) =>
    new Promise((resolveMsg, rejectMsg) => {
      const timer = setTimeout(() => rejectMsg(new Error(`RPC timeout for ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolveMsg(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  return { child, call };
}

test("superresolution-mcp stdio bridge handles initialize, tools/list, get_credits, and local image_path -> output_path", async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), "sr-mcp-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const fakeResultBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  let lastProcessBody = null;

  const server = http.createServer(async (req, res) => {
    if (req.url?.startsWith("/api/v1/credits")) {
      assert.equal(req.headers.authorization, "Bearer sr_live_test_key_1234567890abcdef");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ credits: 1600, plan: "pro", mcp_enabled: true }));
      return;
    }
    if (req.url?.startsWith("/api/v1/process")) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      lastProcessBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const addr = server.address();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          tool: "upscale_image",
          generation_id: "gen_test_1",
          output_url: `http://127.0.0.1:${addr.port}/out.png`,
          credits_used: 12,
          credits_remaining: 1588,
          output_width: 1024,
          output_height: 1024,
        }),
      );
      return;
    }
    if (req.url === "/out.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(fakeResultBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = server.address().port;

  const client = startRpcClient({
    SUPERRESOLUTION_API_KEY: "sr_live_test_key_1234567890abcdef",
    SUPERRESOLUTION_BASE_URL: `http://127.0.0.1:${port}`,
  });
  t.after(() => client.child.kill());

  // 1. initialize
  const initRes = await client.call("initialize", { protocolVersion: "2025-03-26" }, 1);
  assert.equal(initRes.result.serverInfo.name, "superresolution-mcp");

  // 2. tools/list
  const listRes = await client.call("tools/list", {}, 2);
  assert.equal(listRes.result.tools.length, 6);
  const upscaleTool = listRes.result.tools.find((tool) => tool.name === "upscale_image");
  assert.ok(upscaleTool.inputSchema.properties.image_path);
  assert.ok(upscaleTool.inputSchema.properties.output_path);

  // 3. get_credits
  const creditsRes = await client.call("tools/call", { name: "get_credits", arguments: {} }, 3);
  assert.equal(creditsRes.result.isError, false);
  const creditsData = JSON.parse(creditsRes.result.content[0].text);
  assert.equal(creditsData.credits, 1600);
  assert.equal(creditsData.mcp_enabled, true);

  // 4. upscale_image with local image_path -> writes output_path to disk
  const inputPath = join(workDir, "hero.png");
  const outputPath = join(workDir, "hero-4k.png");
  await writeFile(inputPath, tinyPngBuffer());

  const upRes = await client.call(
    "tools/call",
    {
      name: "upscale_image",
      arguments: { image_path: inputPath, output_path: outputPath, scale: 4 },
    },
    4,
  );
  assert.equal(upRes.result.isError, false);
  const upData = JSON.parse(upRes.result.content[0].text);
  assert.equal(upData.saved_to, outputPath);
  assert.equal(upData.credits_used, 12);
  assert.equal(lastProcessBody.tool, "upscale_image");
  assert.match(lastProcessBody.image_base64, /^data:image\/png;base64,/);

  const savedBytes = await readFile(outputPath);
  assert.deepEqual(savedBytes, fakeResultBytes);
});
