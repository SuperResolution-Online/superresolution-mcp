# SuperResolution MCP Server (`superresolution-mcp`)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Website](https://img.shields.io/badge/Website-superresolution.online-black)](https://superresolution.online/mcp/)
[![MCP Compatible](https://img.shields.io/badge/MCP-2025--03--26-brightgreen)](https://modelcontextprotocol.io/)

Official **Model Context Protocol (MCP)** server for **[SuperResolution Online](https://superresolution.online/mcp/)**.

Give **Claude Code**, **Cursor**, **Windsurf**, **Antigravity**, and any MCP-compatible AI agent direct access to production AI image upscaling (up to 8K UHD), photo enhancement, old photo restoration, AI photo realism humanizing, and background editing — with **local `image_path` reading and automatic `output_path` disk saving**.

- **Zero runtime dependencies** (fast cold start on `npx -y superresolution-mcp`, Node.js 18+)
- **Dual transport**: Local stdio bridge (`npx`) **or** zero-install Remote Streamable HTTP (`https://superresolution.online/api/mcp/`)
- **Transparent credit billing**: Exact same rates as [superresolution.online](https://superresolution.online/pricing/), automatic full refund on upstream failures

---

## Requirements

- An active **Pro** subscription on [SuperResolution Online](https://superresolution.online/pricing/?utm_source=github_mcp) (`$19.99/mo` or `$199/yr`, includes `1,600` monthly credits + Pro custom top-ups at `$1 = 80–90 credits`)
- A Pro API key (`sr_live_...`) created at **[superresolution.online/dashboard/#mcp-keys](https://superresolution.online/dashboard/#mcp-keys)**

---

## Quick Start

### 1. Claude Code (1 command)

```bash
claude mcp add superresolution \
  -e SUPERRESOLUTION_API_KEY=sr_live_YOUR_API_KEY \
  -- npx -y superresolution-mcp
```

### 2. Cursor / Windsurf / Antigravity (`mcp.json`)

Add this to `~/.cursor/mcp.json` (or `.cursor/mcp.json` inside your project):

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

### 3. Remote Streamable HTTP MCP (Zero Install)

Works directly with Claude.ai, Smithery, n8n, or any remote MCP client without installing Node.js:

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

Once connected, just ask your AI coding agent naturally:

- *"Upscale `./public/hero.png` 4x and save it to `./public/hero-4k.png`."*
- *"Check how many SuperResolution credits I have left."*
- *"Make `./assets/ai-portrait.png` look like a real 35mm photograph using the `candid` preset."*
- *"Remove the background from `./products/mug.jpg` and save a transparent PNG to `./products/mug-cutout.png`."*
- *"Restore the scratches and creases on `./scans/grandpa-1972.jpg`."*

---

## Available Tools (6)

| Tool | Description | Inputs | Credits |
| --- | --- | --- | --- |
| `get_credits` | Check credit balance, plan, MCP eligibility, and optional cost estimate | Optional `image_width`, `image_height`, `scale`, `tool`, `action` | **0 (Free)** |
| `upscale_image` | AI 2× / 4× / 8× super-resolution up to 34 MP (8K UHD) | `image_path` \| `image_url` \| `image_base64`, `scale` (`2 \| 4 \| 8`), optional `output_path` | 12 / output MP (min 12) |
| `enhance_photo` | One-click clarity, deblur/unblur, text recovery, or face fixing | `image_path` \| `image_url` \| `image_base64`, `mode` (`general \| unblur \| text \| face`), optional `output_path` | 12 / input MP (min 12) |
| `restore_old_photo` | Repair scratches, tears, fading & creases on vintage prints | `image_path` \| `image_url` \| `image_base64`, optional `output_path` | 120 flat |
| `humanize_ai_image` | Remove glossy synthetic AI look with realistic 35mm skin & lighting | `image_path` \| `image_url` \| `image_base64`, optional `preset` (`natural \| candid \| studio \| editorial`), optional `output_path` | 120 flat |
| `edit_image_background` | Remove background, replace scene, DSLR blur, or erase objects | `image_path` \| `image_url` \| `image_base64`, `action` (`remove_bg \| change_bg \| blur_bg \| remove_object`), optional `prompt`, `preset`, `output_path` | `remove_bg`: 12; others: 120 |

> **Auto-Save Behavior**: Whenever you pass a local `image_path`, `superresolution-mcp` automatically downloads the clean full-resolution PNG and writes it to `output_path` (or beside the original file as `<name>-upscaled-4x.png`, `<name>-humanized.png`, etc. if `output_path` is omitted).

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SUPERRESOLUTION_API_KEY` | Yes | — | Your Pro API key (`sr_live_...`) from [Dashboard](https://superresolution.online/dashboard/#mcp-keys) |
| `SUPERRESOLUTION_BASE_URL` | No | `https://superresolution.online` | Override API origin for local development or staging |

---

## Security & Reliability

- **Hashed API Keys**: Keys are hashed with SHA-256 server-side; raw keys are never stored. Revoke or rotate up to 5 keys anytime in [Dashboard](https://superresolution.online/dashboard/#mcp-keys).
- **SSRF Protection**: Remote `image_url` requests enforce public HTTPS-only origins and block loopback, RFC1918, link-local, and cloud metadata IPs.
- **Automatic Refunds**: Credits are automatically refunded in full if an upstream GPU provider fails or safety moderation rejects output.
- **Credits Never Expire**: Purchased credits and custom top-ups stay on your account forever and remain usable on the web app even if you pause Pro.

---

## Development

```bash
npm install
npm run build
npm test
```

## Links

- MCP Docs & Pricing: [https://superresolution.online/mcp/](https://superresolution.online/mcp/)
- Dashboard & API Keys: [https://superresolution.online/dashboard/#mcp-keys](https://superresolution.online/dashboard/#mcp-keys)
- Issues & Feedback: [https://github.com/SuperResolution-Online/superresolution-mcp/issues](https://github.com/SuperResolution-Online/superresolution-mcp/issues)

## License

[MIT](./LICENSE) © 2026 SuperResolution Online
