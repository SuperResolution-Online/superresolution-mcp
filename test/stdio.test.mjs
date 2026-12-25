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

test("superresolution-mcp v2 stdio bridge supports 8 tools, Annotations, Prompts, Resources, pipeline_image, and batch_process_images", async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), "sr-mcp-v2-test-"));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const fakeResultBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const receivedBodies = [];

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
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      receivedBodies.push(body);
      const addr = server.address();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          tool: body.tool,
          generation_id: `gen_${receivedBodies.length}`,
          output_url: `http://127.0.0.1:${addr.port}/out.png`,
          credits_used: body.tool === "pipeline_image" ? 132 : 12,
          credits_remaining: 1600 - receivedBodies.length * 12,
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

  // 1. initialize v2
  const initRes = await client.call("initialize", { protocolVersion: "2025-03-26" }, 1);
  assert.equal(initRes.result.serverInfo.name, "superresolution-mcp");
  assert.equal(initRes.result.serverInfo.version, "2.0.0");
  assert.ok(initRes.result.capabilities.prompts);
  assert.ok(initRes.result.capabilities.resources);

  // 2. tools/list (8 tools + annotations)
  const listRes = await client.call("tools/list", {}, 2);
  assert.equal(listRes.result.tools.length, 8);
  const creditsTool = listRes.result.tools.find((tool) => tool.name === "get_credits");
  assert.equal(creditsTool.annotations.readOnlyHint, true);

  // 3. prompts/list & resources/list
  const promptsRes = await client.call("prompts/list", {}, 3);
  assert.equal(promptsRes.result.prompts.length, 3);
  const resourcesRes = await client.call("resources/list", {}, 4);
  assert.equal(resourcesRes.result.resources.length, 2);

  // 4. pipeline_image with local image_path + max_credits
  const inputPath = join(workDir, "portrait.png");
  const outPipelinePath = join(workDir, "portrait-4k.png");
  await writeFile(inputPath, tinyPngBuffer());
  const pipeRes = await client.call(
    "tools/call",
    {
      name: "pipeline_image",
      arguments: {
        image_path: inputPath,
        output_path: outPipelinePath,
        pipeline: "humanize_then_4x",
        max_credits: 200,
      },
    },
    5,
  );
  assert.equal(pipeRes.result.isError, false);
  const pipeData = JSON.parse(pipeRes.result.content[0].text);
  assert.equal(pipeData.saved_to, outPipelinePath);
  assert.equal(receivedBodies[0].max_credits, 200);
  assert.deepEqual(await readFile(outPipelinePath), fakeResultBytes);

  // 5. batch_process_images across a local input directory -> output_dir
  const batchInDir = join(workDir, "batch-in");
  const batchOutDir = join(workDir, "batch-out");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(batchInDir, { recursive: true }));
  await writeFile(join(batchInDir, "a.png"), tinyPngBuffer());
  await writeFile(join(batchInDir, "b.png"), tinyPngBuffer());

  const batchRes = await client.call(
    "tools/call",
    {
      name: "batch_process_images",
      arguments: {
        input_dir: batchInDir,
        output_dir: batchOutDir,
        tool: "upscale_image",
        scale: 4,
        max_credits_per_image: 100,
      },
    },
    6,
  );
  assert.equal(batchRes.result.isError, false);
  const batchData = JSON.parse(batchRes.result.content[0].text);
  assert.equal(batchData.total, 2);
  assert.equal(batchData.succeeded, 2);
  assert.equal(batchData.failed, 0);
  assert.equal(batchData.total_credits_used, 24);
  assert.deepEqual(await readFile(join(batchOutDir, "a-upscaled-4x.png")), fakeResultBytes);
  assert.deepEqual(await readFile(join(batchOutDir, "b-upscaled-4x.png")), fakeResultBytes);
});
