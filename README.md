# Council Room

An [n8n Werk](https://github.com/n8n-io/werk) mod for running multi-model debates. Pick 1 to 6 models and let them challenge each other's answers without assigning personas.

Use the models you've already configured in Werk, including Gemini, Claude, GPT, Grok, DeepSeek and custom model IDs.

![New Council Room setup form](docs/new-council-room.png)

## How it works

Open Council Room from Werk's icon rail. Enter a question, choose a mode and pick your models. Each model gets its own thread in the workspace you select.

In the first round, all models answer in parallel without seeing each other's replies. In later rounds, they take turns. The speaking order rotates each round, and each model receives only the new messages since its last turn.

Turn on Anonymous seats to hide model names from the other participants. They'll see `Seat A`, `Seat B` and so on instead.

### Modes

- **Decision:** Models state a `Position:` and can include a `Condition:` or `Blocker:`. Let them propose their own positions or give them fixed options to vote on.
- **Stress-test:** Models look for flaws and vote to proceed, proceed with changes or block.
- **Ideas:** Models propose different ideas and build on each other's suggestions.
- **Open:** Freeform discussion without voting.

### Rounds and decisions

The Decision Card shows the vote tally alongside the transcript. It also tracks conditions, blockers and changes in position.

In Decision and Stress-test modes, auto-run stops when:

- All models agree and have no outstanding conditions or blockers.
- All models agree but still have conditions or blockers to resolve.
- The models disagree and none changes its position for two consecutive complete rounds.

Auto-run also stops at the room's round limit or after 10 rounds in one run. You can add rounds, steer the discussion or reopen a closed room. There's no limit on the total number of rounds.

If a model times out or fails, you can retry its turn with the exact input it received.

### Using the result

- **Copy Markdown** copies the summary to your clipboard.
- **Synthesize Brief** opens a draft for a decision brief.
- **Act on Decision** opens a new agent thread to implement the decision or break it into tasks. Choose a workspace, then review the draft or launch it immediately.

## Workspaces, access and bots

You choose a workspace when creating a room or handing off a decision.

Rooms default to text-only mode. The prompt instructs models to work from the supplied context without reading files or calling external tools. Council Room doesn't attach MCP servers to the model threads.

Workspace mode lets models inspect the selected folder. The read-only restriction is a prompt instruction.

If the workspace contains a `COUNCIL-PREFERENCES.md` file, Council Room loads it into the shared context. You can review, edit or clear that context before sending it to the model providers.

Bots and agent threads can use the `mod:council-room` tools `room_start`, `room_post`, `room_round`, `room_read` and `room_close`. They can also subscribe to the `round_complete` trigger.

## Installation

**From a release**

Download `council-room.werkmod` from [GitHub Releases](https://github.com/krider2010/council-room/releases) or the latest GitHub Actions artifact and install it in n8n Werk.

**From source**

Clone or symlink this repository into your Werk user mods folder. On macOS, use:

```text
~/Library/Application Support/n8n Werk/mods/council-room
```

After installation, reload mods in n8n Werk. Open Council Room from the icon rail or press `Cmd+K` and select **Open Council Room**.

## Settings

Set the defaults under **Settings > Mods > Council Room**.

| Setting | Default | Description |
| --- | --- | --- |
| `defaultModels` | Gemini 4 Neon, Claude Sonnet 5.6, GPT-6.3 Astra | Comma-separated Werk model IDs to preselect for new rooms. |
| `maxRounds` | `3` | Initial round limit for new rooms, from 1 to 10. You can add more rounds later. |
| `preferencesFile` | `COUNCIL-PREFERENCES.md` | Path to an optional Markdown file that supplies shared context, relative to the workspace folder. |
| `defaultWorkspace` | *(blank)* | Workspace name or ID to preselect for new rooms. Leave blank to choose manually each time. |

## License

MIT. See [LICENSE](./LICENSE).
