# Council Room

An [n8n Werk](https://github.com/n8n-io/werk) mod for running multi-model debates. Seat 1 to 6 models you already have configured in Werk (Gemini, Claude, GPT, Grok, DeepSeek, or any custom model ID) and let them challenge each other without assigned personas.

![New Council Room setup form](docs/new-council-room.png)

## How it works

Council Room opens as a full-page view in Werk's icon rail. You pick a question, a deliberation mode, your model seats, and the workspace that will hold the seat threads.

In Round 1, every seated model answers in parallel without seeing the other replies. In later rounds, seats take turns in a rotating order and receive only the new messages since their last turn. You can turn on anonymous aliases (`Seat A`, `Seat B`, and so on) so models cannot see which provider wrote each argument.

Four deliberation modes shape how seats respond and when a room pauses:

- Decision: models state a `Position:`, optional `Condition:`, and any `Blocker:`. You can leave positions open or supply fixed options to vote on.
- Stress-test: models look for flaws and vote to proceed or block.
- Ideas: models propose and critique divergent options.
- Open: freeform back-and-forth with no voting structure.

As rounds run, the Decision Card parses positions, conditions, blockers, and position shifts into a live tally alongside the transcript. Auto-run stops when seats converge unanimously, hold steady in a split, pause on open conditions, or reach 10 rounds in a single burst. You can steer, reopen, or extend any room later with no lifetime round limit. If a seat times out or errors, you can retry it against the exact input snapshot from that turn.

When a room reaches a useful conclusion, you can copy the summary as Markdown, draft a synthesized brief, or use Act on Decision to draft or launch a follow-up execution or task-breakdown thread in any workspace.

## Workspaces, access, and bots

Council Room never guesses a workspace. You choose one explicitly when creating a room or handing off a decision.

Rooms default to text-only mode, with no workspace files or MCP tools attached to the seat threads. You can opt into workspace mode, which attaches the chosen folder with a read-only prompt instruction. Before sending, you can inspect and edit the shared context that goes to each provider. If the room's workspace contains a `COUNCIL-PREFERENCES.md` file, Council Room includes it in the prompt.

Bots and agent threads can also use the `mod:council-room` tools (`room_start`, `room_post`, `room_round`, `room_read`, `room_close`) and subscribe to the `round_complete` trigger.

## Installation

1. Download `council-room.werkmod` from [GitHub Releases](https://github.com/krider2010/council-room/releases) or the latest GitHub Actions artifact, and install it in n8n Werk.
2. Or clone or symlink this repository into your Werk user mods folder:
   - macOS: `~/Library/Application Support/n8n Werk/mods/council-room`
3. Reload mods in n8n Werk, then open Council Room from the icon rail or via `Cmd+K` ("Open Council Room").

## Settings

Configure defaults in Settings > Mods > Council Room:

| Setting | Default | Description |
| --- | --- | --- |
| `defaultModels` | Gemini 4 Neon, Claude Sonnet 5.6, GPT-6.3 Astra | Comma-separated Werk model IDs pre-selected for new rooms. |
| `maxRounds` | `3` | Initial round budget for new rooms (1 to 10; rooms can be extended past this later). |
| `preferencesFile` | `COUNCIL-PREFERENCES.md` | Optional workspace-relative Markdown file injected into prompts when present. |
| `defaultWorkspace` | *(blank)* | Optional workspace name or ID to pre-select in the New Room picker. Leave blank to choose manually every time. |

## License

MIT. See [LICENSE](./LICENSE).
