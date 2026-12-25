# Changelog

All notable releases of `superresolution-mcp` are documented here.

## [2.0.0] - 2026-12-25

### Added
- **1-click OAuth 2.1 & multi-platform support**: Added OAuth 2.1 connector support for Claude.ai and ChatGPT, plus setup guides for OpenAI Codex, Google Antigravity (AGY), Claude Code, Cursor, and Windsurf.
- **2-step AI pipelines (`pipeline_image`)**: Run `humanize_then_4x` or `remove_bg_then_4x` in a single tool call.
- **Local batch folder processing (`batch_process_images`)**: Process a folder or list of local images concurrently and save outputs to disk.
- **Budget guard (`max_credits`) & MCP 2025-03-26 metadata**: Added optional credit ceiling protection, Tool Annotations, built-in Prompts, and read-only Resources.

## [1.0.0] - 2026-12-24

### Added
- Initial zero-dependency Node 18+ stdio MCP server with 6 core tools and automatic local `image_path` → `output_path` saving.
