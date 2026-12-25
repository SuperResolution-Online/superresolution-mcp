# Changelog

All notable changes to `superresolution-mcp` are documented here.

## [2.0.0] - 2026-12-25

### Added
- **Batch folder processing (`batch_process_images`)**: Process up to 20 local images from a directory or explicit file list with a 3-worker concurrent queue, auto-saving outputs to disk and returning a full credit & file summary.
- **2-step AI pipelines (`pipeline_image`)**: Chain `humanize_then_4x` (AI realism → 4K UHD upscale) or `remove_bg_then_4x` (transparent cutout → 4K UHD upscale) in a single MCP tool call.
- **Safety budget guard (`max_credits`)**: Refuse execution with 0 credits charged if computed credit cost exceeds your ceiling.
- **MCP 2025-03-26 protocol polish**: Added Tool Annotations (`readOnlyHint`, `openWorldHint`, etc.), 3 built-in slash Prompts (`humanize_and_4k`, `upscale_project_assets`, `prepare_ecommerce_product`), and 2 read-only Resources (`sr://tools/pricing`, `sr://account/credits`).
- **Full multi-platform docs & OAuth 2.1**: Added setup guides for Claude.ai / ChatGPT OAuth 2.1 Connectors, OpenAI Codex CLI, Google Antigravity (AGY), Claude Code/Desktop, Cursor (1-click deep link), and Windsurf.
- **CI & Directory metadata**: Added GitHub Actions CI, `smithery.yaml`, and `glama.json`.

## [1.0.0] - 2026-12-24

### Added
- Initial zero-dependency Node 18+ stdio MCP server with 6 core tools (`get_credits`, `upscale_image`, `enhance_photo`, `restore_old_photo`, `humanize_ai_image`, `edit_image_background`) and automatic local `image_path` → `output_path` saving.
