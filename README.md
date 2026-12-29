# Council Room (n8n Werk Mod)

A multi-model sparring and deliberation room inside [n8n Werk](https://github.com/n8n-io/werk). Seat 1–6 models you already have configured in Werk (Gemini, Claude, GPT, Grok, DeepSeek, or any custom Werk model ID) and let them challenge each other without assigned personas.

## Features

- **Full-page Rail workspace:** Dedicated Council Room icon-rail view with an All / Open / Closed room list, status pills, live transcript, and persistent Decision Card.
- **Flexible Werk model seats:** Searchable model picker with autocomplete and remembered custom model IDs. Reuses the provider keys and subscriptions already configured in n8n Werk—no local CLIs or duplicate API keys.
- **Structured deliberation modes:** Choose **Decision** (with optional fixed choices), **Stress-test**, **Ideas**, or **Open** discussion. Seats open independently in parallel on Round 1, rotate speaking order on later rounds, and support optional anonymous aliases (`Seat A`, `Seat B`, …).
- **Live Decision Card:** Host-parsed `Position:`, `Condition:`, and `Blocker:` lines with vote tallies, position shifts across rounds, Copy Markdown, and on-demand **Synthesize Brief**.
- **Auto-run & unlimited continuation:** Auto-run stops on unanimous convergence, stable disagreement, unresolved conditions, or up to 10 rounds per burst. You can always revisit, steer, reopen, or extend any room with no lifetime round cap.
- **Explicit workspace & access controls:** Rooms never infer a workspace—you pick the target workspace explicitly. Defaults to **Text-only** (no workspace files or MCP tools attached), with opt-in **Workspace (read-only prompt)** mode and an editable shared-context preview.
- **Snapshot-based retry:** Failed or timed-out seats can be retried against their original turn snapshot so debate integrity is preserved.
- **Act on Decision handoff:** Turn a conclusion into execution or a task breakdown in any chosen workspace, either by drafting a prompt or launching a new Werk thread immediately (with optional room close).
- **Optional preferences & bot integration:** Injects `COUNCIL-PREFERENCES.md` from the room's workspace when present. Exposes `mod:council-room` tools (`room_start`, `room_post`, `room_round`, `room_read`, `room_close`) and a `round_complete` bot trigger.

## Installation

1. **From a release bundle:** Download `council-room.werkmod` from [GitHub Releases](https://github.com/krider2010/council-room/releases) or the latest GitHub Actions artifact and install it in n8n Werk.
2. **From source:** Copy or symlink this folder into your n8n Werk user mods directory:
   - macOS: `~/Library/Application Support/n8n Werk/mods/council-room`
3. Reload mods in n8n Werk and open **Council Room** from the icon rail (or `Cmd+K` → **Open Council Room**).

## Settings

Configure defaults in **Settings → Mods → Council Room**:

| Setting | Default | Description |
| --- | --- | --- |
| `defaultModels` | Gemini 4 Neon, Claude Sonnet 5.6, GPT-6.3 Astra | Comma-separated Werk model IDs pre-selected for new rooms. |
| `maxRounds` | `3` | Initial round budget for new rooms (1–10; rooms can be extended indefinitely). |
| `preferencesFile` | `COUNCIL-PREFERENCES.md` | Optional workspace-relative markdown file injected into prompts when present. |
| `defaultWorkspace` | *(blank)* | Optional workspace name or ID to pre-select in the New Room picker. Leave blank to always choose manually. |

## License

MIT — see [LICENSE](./LICENSE).
