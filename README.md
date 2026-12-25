# SuperResolution MCP Server (`superresolution-mcp`)

[![CI](https://github.com/SuperResolution-Online/superresolution-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/SuperResolution-Online/superresolution-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Website](https://img.shields.io/badge/Website-superresolution.online-black)](https://superresolution.online/mcp/)
[![MCP Compatible](https://img.shields.io/badge/MCP-2025--03--26-brightgreen)](https://modelcontextprotocol.io/)

Official **Model Context Protocol (MCP) v2.0** server for **[SuperResolution Online](https://superresolution.online/mcp/)**.

Connect **ChatGPT**, **OpenAI Codex**, **Claude.ai**, **Claude Code**, **Google Antigravity (AGY)**, **Cursor**, **Windsurf**, and **VS Code** to production AI image upscaling (up to 8K UHD), photo enhancement, old photo restoration, AI photo humanizing, **2-step AI pipelines**, and **concurrent local batch folder processing**.

- **1-Click OAuth 2.1 (Zero API Key)**: Native RFC 9728 / RFC 8414 / PKCE `S256` + Dynamic Client Registration at `https://superresolution.online/api/mcp/` for Claude.ai & ChatGPT Connectors
- **Zero runtime dependencies**: Instant cold start on `npx -y superresolution-mcp` (Node.js 18+) with local `image_path` → `output_path` disk saving & 3-worker `batch_process_images`
- **Enterprise guardrails**: MCP Tool Annotations, built-in Prompts & Resources, optional `max_credits` budget ceiling, SSRF firewall, and automatic full credit refunds on failures

---

## Requirements

- An active **Pro** subscription on [SuperResolution Online](https://superresolution.online/pricing/?utm_source=github_mcp) (`$19.99/mo` or `$199/yr`, includes `1,600` monthly credits + Pro custom top-ups at `$1 = 80–90 credits`, never expiring)
- Either **1-click OAuth 2.1 login** (for Claude.ai / ChatGPT Remote Connectors) **or** a Pro API key (`sr_live_...`) from **[superresolution.online/dashboard/#mcp-keys](https://superresolution.online/dashboard/#mcp-keys)**

---

## Quick Start (All Major AI Platforms)

### 1. Claude.ai & ChatGPT Connectors (1-Click OAuth 2.1 — No API Key Needed)

Add the Remote MCP Server URL directly in **Claude.ai Custom Connectors** or **ChatGPT Apps / Connectors**:

```text
https://superresolution.online/api/mcp/
```

OAuth 2.1 discovery (`/.well-known/oauth-protected-resource` + PKCE `S256`) launches automatically and lets you connect via Google Sign-In in 1 click.

### 2. OpenAI Codex CLI

```bash
codex mcp add superresolution \
  --env SUPERRESOLUTION_API_KEY=sr_live_YOUR_API_KEY \
  -- npx -y superresolution-mcp
```

### 3. Google Antigravity (AGY)

Add to `~/.gemini/antigravity/mcp_config.json`:

```json
{
  "mcpServers": {
    "superresolution": {
      "command": "npx",
      "args": ["-y", "superresolution-mcp"],
      "env": {
        "SUPERRESOLUTION_API_KEY": "sr_live_YOUR_API_KEY"
      }
    }
  }
}
```

### 4. Claude Code & Claude Desktop

```bash
claude mcp add superresolution \
  -e SUPERRESOLUTION_API_KEY=sr_live_YOUR_API_KEY \
  -- npx -y superresolution-mcp
```

### 5. Cursor / Windsurf / VS Code

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in your repo):

```json
{
  "mcpServers": {
    "superresolution": {
      "command": "npx",
      "args": ["-y", "superresolution-mcp"],
      "env": {
        "SUPERRESOLUTION_API_KEY": "sr_live_YOUR_API_KEY"
      }
    }
  }
}
```

### 6. Remote Streamable HTTP (n8n / Smithery / Custom Clients)

```json
{
  "mcpServers": {
    "superresolution": {
      "url": "https://superresolution.online/api/mcp/",
      "headers": {
        "Authorization": "Bearer sr_live_YOUR_API_KEY"
      }
    }
  }
}
```

---

## Example Prompts

- *"Make `./draft.png` look like a real 35mm photograph and upscale it 4x to `./draft-4k.png` using `pipeline_image`."*
- *"Batch-upscale every image in `./public/products/` by 4x into `./public/products-4k/` with `max_credits_per_image: 150`."*
- *"Check how many SuperResolution credits I have left."*
- *"Remove the background from `./assets/mug.jpg` and upscale 4x for our Shopify storefront."*
- *"Restore the scratches and creases on `./scans/family-1975.jpg`."*

---

## Available Tools (8)

| Tool | Description | Key Inputs | Credits |
| --- | --- | --- | --- |
| `get_credits` | Check credit balance, plan, MCP eligibility, and optional cost estimate (`readOnlyHint: true`) | Optional `image_width`, `image_height`, `scale`, `tool`, `action`, `pipeline` | **0 (Free)** |
| `upscale_image` | AI 2× / 4× / 8× super-resolution up to 34 MP (8K UHD) | `image_path` \| `image_url` \| `image_base64`, `scale` (`2 \| 4 \| 8`), optional `output_path`, `max_credits` | 12 / output MP (min 12) |
| `enhance_photo` | One-click clarity, deblur/unblur, text recovery, or face fixing | `image_path` \| `image_url` \| `image_base64`, `mode` (`general \| unblur \| text \| face`), optional `output_path`, `max_credits` | 12 / input MP (min 12) |
| `restore_old_photo` | Repair scratches, tears, fading & creases on vintage prints | `image_path` \| `image_url` \| `image_base64`, optional `output_path`, `max_credits` | 120 flat |
| `humanize_ai_image` | Remove glossy synthetic AI look with realistic 35mm skin & lighting | `image_path` \| `image_url` \| `image_base64`, optional `preset`, `output_path`, `max_credits` | 120 flat |
| `edit_image_background` | Remove background, replace scene, DSLR blur, or erase objects | `image_path` \| `image_url` \| `image_base64`, `action`, optional `prompt`, `preset`, `output_path`, `max_credits` | `remove_bg`: 12; others: 120 |
| `pipeline_image` | **NEW v2**: 2-step workflow in 1 call (`humanize_then_4x` or `remove_bg_then_4x`) | `image_path` \| `image_url` \| `image_base64`, `pipeline`, optional `preset`, `output_path`, `max_credits` | Step 1 + 4× upscale |
| `batch_process_images` | **NEW v2 (local npx)**: 3-worker concurrent batch processor for a folder or list of up to 20 local images | `input_dir` \| `image_paths[]`, `tool`, optional `output_dir`, `max_credits_per_image`, `concurrency` | Per-image rate |

---

## Built-in Prompts & Resources (MCP v2.0)

- **Prompts**: `humanize_and_4k`, `upscale_project_assets`, `prepare_ecommerce_product`
- **Resources**: `sr://tools/pricing` (public credit rates), `sr://account/credits` (live account balance)

---

## Security & Reliability

- **OAuth 2.1 + Hashed Keys**: OAuth access/refresh tokens and `sr_live_` API keys are stored strictly as SHA-256 hashes. Revoke any connected app or key anytime in [Dashboard](https://superresolution.online/dashboard/#mcp-keys).
- **Budget Guard (`max_credits`)**: Pass `max_credits` on any call to guarantee 0 credits are deducted if an unexpectedly large image exceeds your budget.
- **SSRF Firewall**: Remote `image_url` calls strictly require public HTTPS hosts and reject private, loopback, and cloud metadata IPs.
- **Automatic Refunds**: Upstream GPU failures or safety moderation blocks automatically refund 100% of credits.

---

## Development

```bash
npm install
npm run build
npm test
```

## Links

- MCP Docs, Estimator & OAuth Guide: [https://superresolution.online/mcp/](https://superresolution.online/mcp/)
- Dashboard, API Keys & MCP Call Logs: [https://superresolution.online/dashboard/#mcp-keys](https://superresolution.online/dashboard/#mcp-keys)
- Issues & Feedback: [https://github.com/SuperResolution-Online/superresolution-mcp/issues](https://github.com/SuperResolution-Online/superresolution-mcp/issues)

## License

[MIT](./LICENSE) © 2026 SuperResolution Online
