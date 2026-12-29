# Council Room (n8n Werk Mod)

A clean n8n Werk mod that convenes a shared multi-model sparring room where **OpenRouter**, local **Claude Code CLI** (`claude`), local **Codex CLI** (`codex`), and **n8n Werk threads/bots** debate a topic across moderated rounds and converge on an actionable plan.

## Features

- **Three external bridges** with distinct roles:
  - **OpenRouter** (`Architect`) — system architecture, boundaries, and trade-offs.
  - **Claude CLI** (`Pragmatic Critic`) — implementation feasibility, edge cases, and workspace ergonomics.
  - **Codex CLI** (`Devil's Advocate`) — hidden assumptions, failure modes, and simpler alternatives.
- **Turn moderator**: injects shared transcript + optional workspace `PREFERENCES.md` + `[AGREE]` early-stop consensus rule.
- **Sidebar panel (`Council`)**: available in both thread and bot surfaces with live transcript updates, bridge status badges, human steering input, `Run Round`, `Draft Plan`, and room lifecycle controls.
- **First-class agent tools (`mod:council-room`)**: `room_start`, `room_post`, `room_round`, `room_read`, `room_close`.
- **Bot integration**: injects tool guidance via `extendBotPrompt` and emits a `round_complete` bot trigger.

## Installation

Copy this folder into your n8n Werk user mods directory:

```bash
# macOS
cp -R council-room "$HOME/Library/Application Support/n8n Werk/mods/council-room"
```

Then reload mods in n8n Werk (**Settings → Mods → Reload**).

## Configuration

In **Settings → Mods → Council Room**:

- **Secret**: `OPENROUTER_API_KEY` (optional — required only for the OpenRouter participant).
- **Settings**:
  - `openrouterModel` (default: `anthropic/claude-sonnet-4`)
  - `claudeBin` (default: `claude`)
  - `codexBin` (default: `codex`)
  - `maxRounds` (default: `3`)
  - `preferencesFile` (default: `PREFERENCES.md`)
