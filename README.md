# Council Room (n8n Werk Mod)

A flexible multi-model sparring room inside n8n Werk. Pick any 1–6 models you already have configured in Werk (Gemini Neon, Claude, GPT, Grok, DeepSeek, and more) and let them challenge each other on any topic: product ideas, strategy, architecture, or code.

## Features

- **Flexible Werk model seats:** No local CLIs or duplicate API keys required. Reuses the provider keys and subscriptions already configured in n8n Werk.
- **Unscripted sparring:** No prescriptive roles. Each seated model engages directly with the other participants' points, challenges weak assumptions, and stops early when all models begin with `[AGREE]`.
- **Optional preferences:** Automatically injects `COUNCIL-PREFERENCES.md` from your active workspace if present.
- **Sidebar panel & bot tools:** Available in both regular threads and bot chats, plus `mod:council-room` tools (`room_start`, `room_post`, `room_round`, `room_read`, `room_close`) and a `round_complete` bot trigger.
- **Synthesize to thread:** One click drafts the transcript into a new Werk thread to turn the discussion into an action plan.

## Installation

1. Copy or symlink this folder into your n8n Werk user mods directory:
   - macOS: `~/Library/Application Support/n8n Werk/mods/council-room`
2. Or download `council-room.werkmod` from GitHub Releases / Actions artifacts.
3. Configure default model seats in **Settings → Mods → Council Room**.
