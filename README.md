# flutter-agent-harness

How an AI agent is expected to work in a Flutter repo. The point is verification: the agent runs the checks, shows what they printed, and names what it did not check.

```bash
./install.sh ../my-flutter-repo
```

## How it works

In the cycle, every step but the last belongs to the agent, in grey. The last one, in amber, does not, and nothing the agent does replaces it. The same amber marks the approval an update waits for. Of the files it reads, pink is replaced on every update and blue is yours: written once, then kept current by the agent as it learns.

```mermaid
---
config:
  flowchart:
    wrappingWidth: 260
---
flowchart LR
    c0[" THE CYCLE "]:::hdr
    ask("<b>Ask</b><br/>what the ticket left out")
    repro("<b>Reproduce</b><br/>before touching the fix")
    fix("<b>Fix the cause</b><br/>not the reported symptom")
    prove("<b>Prove twice</b><br/>red before, green after")
    human("<b>Human approves</b><br/>the only real gate")
    c0 ~~~ ask
    ask --> repro --> fix --> prove --> human

    r0[" WHAT IT READS "]:::hdr
    f1("<b>AGENTS.md</b><br/>the rules, every task")
    f2("<b>project.md</b><br/>the commands here")
    f3("<b>facts.md</b><br/>what the code cannot say")
    r0 ~~~ f1
    f1 ~~~ f2 ~~~ f3

    t0[" TOOLS "]:::hdr
    t1("<b>maestro</b><br/>real app, mocked backend")
    t2("<b>simulator</b><br/>the screen, not guesses")
    t3("<b>review</b><br/>a diff before approval")
    t4("<b>grill-me</b><br/>decide before building")
    t5("<b>dart MCP</b><br/>reload, not rebuild")
    t6("<b>evidence</b><br/>before and after, side by side")
    t0 ~~~ t1
    t1 ~~~ t2 ~~~ t3 ~~~ t4 ~~~ t5 ~~~ t6

    u0[" STAYING CURRENT "]:::hdr
    u1("<b>Check</b><br/>installed against released")
    u2("<b>Preview</b><br/>what would change here")
    u3("<b>You approve</b><br/>nothing updates itself")
    u4("<b>Apply</b><br/>or roll it back")
    u0 ~~~ u1
    u1 --> u2 --> u3 --> u4

    classDef hdr fill:none,stroke:none,color:#8b949e,font-weight:bold
    classDef agent fill:#eef0f3,stroke:#6e7781,stroke-width:3px,color:#1a1a1a,rx:10,ry:10
    classDef gate fill:#fdf0d5,stroke:#c98a00,stroke-width:3px,color:#1a1a1a,rx:10,ry:10
    classDef harness fill:#f9e3fb,stroke:#c83cc8,stroke-width:3px,color:#1a1a1a,rx:10,ry:10
    classDef yours fill:#d7ecfb,stroke:#3b9fe0,stroke-width:3px,color:#1a1a1a,rx:10,ry:10
    classDef tool fill:#dcf3dc,stroke:#39a339,stroke-width:3px,color:#1a1a1a,rx:10,ry:10
    class ask,repro,fix,prove agent
    class human,u3 gate
    class f1 harness
    class f2,f3 yours
    class t1,t2,t3,t4,t5,t6 tool
    class u1,u2,u4 tool
```

## The proof

Every handback ends here, and a line nobody ran does not go in it.

```
## Evidence
- `derry lint` -> 0 issues
- `derry test` -> 412 passed
- `<integration> --flow integration_test/order/add_item.yaml` -> passed
- before/after: `build/evidence/add-item-total.mp4`
- not checked: Android, the flag-off path
- learned: the mock needs the feature flag seeded before login, added to `docs/facts.md`
```

The `learned` line is what carries a session into the next one. Reading `.agents/` was always wired to a moment; writing to it was wired to a condition nobody is present for, so it never happened. Now it is a line in a block the agent already has to fill in, and `learned: nothing` is a valid answer.

A change somebody can see also comes back as a before and after, side by side, with the log lines that explain it. This one is a made-up app:

![Before and after of a bag total, with the request log under each screen](docs/evidence.png)

Change the structure or the tooling and the diagram changes in the same commit. One that disagrees with the code is worse than none, because people stop reading the code and believe the picture.

## Staying current

An optional add-on for your coding agent shows which harness a repo has and whether a newer one is out, and updates it when you say so. Install it once per machine, not per repo. It needs Node 18 or newer and git.

| agent | install | what you get |
|---|---|---|
| Pi | `pi install git:github.com/NavaliaHQ/flutter-agent-harness` | a footer entry, `/fah`, `/fah-update`, `/fah-rollback` |
| Claude Code | `/plugin install flutter-agent-harness --marketplace NavaliaHQ/flutter-agent-harness` | a line under your own status line in the terminal, the same commands, and in the desktop app a line above the message box when there is an update. Tried on 2.1.353 |

The add-on has updates of its own: `pi update --extensions` in Pi, `claude plugin update flutter-agent-harness@navalia` for Claude Code. Claude Code does not do it on its own unless you turn on auto-update for the marketplace under `/plugin`.

**Latest** is the newest published [release](https://github.com/NavaliaHQ/flutter-agent-harness/releases), never the tip of `main`. The commit in `.agents/.harness-version` is placed against that release by history, so a checkout ahead of it is not called old.

| it says | meaning |
|---|---|
| `current` | the installed commit is the latest release |
| `update available` | the latest release contains the installed commit, and more |
| `newer than`, `diverged from` | installed from unreleased commits. It will not update these, because that would drop them |
| `not a commit the harness repo has` | installed from a commit that is not on GitHub. It may be newer than the release, so it will not update these either |
| `version unverified` | installed, but the marker is missing, unreadable, or says the harness was modified. An update is offered with a warning |
| `could not check for updates` | offline, or GitHub did not answer. Never reported as current |
| `not installed` | a Flutter repo without the harness. Outside Flutter repos it says nothing |
| `installed, not loaded` | the files are here but this session did not read `AGENTS.md`. Only Pi lets us see this |

The answer is cached for a few hours, and opening an agent never changes the repo. An update runs the release's own `install.sh` on a copy first and shows the difference, naming any harness file you edited, since that edit would be lost. Approving it applies exactly that preview, and refuses if the repo changed in between. What it replaced is kept under `~/.local/state/flutter-agent-harness` for the rollback, which refuses to run over anything edited since.

Every agent calls the same `plugin/lib/fah.mjs`, which also works alone: `node plugin/lib/fah.mjs status --dir ../my-flutter-repo`.

## Files

Re-run the installer to update without the add-on: it replaces its own files and never overwrites yours.

An existing `AGENTS.md` is never overwritten on a first install: the installer writes `AGENTS.md.new` beside it and leaves the merge to you. Once that `.new` is merged and deleted, `AGENTS.md` belongs to the harness and every later run replaces it. `.agents/.harness-version` is how the installer tells the two apart, and it records which harness commit the repo has. Everything the installer is about to touch is copied to a temp directory first, and when there was anything to copy, the undo command is printed at the end.

`facts.md` lives in `docs/`, not `.agents/`, so it gets reviewed with the code it describes. An install that finds `.agents/facts.md` from an older version moves it to `docs/facts.md`. If `docs/facts.md` is already there, it keeps that one and tells you to merge the old file in.

| file | on update | read when |
|---|---|---|
| `AGENTS.md` | replaced | every task, by every tool |
| `.agents/skills/` | replaced | when the task matches one |
| `.agents/stack.md` | replaced | at project creation or when scaffolding something new, not daily |
| `.agents/.harness-version` | replaced | by the installer and the update check. The harness commit installed here |
| `.agents/project.md` | **kept** | every task. The commands, the flavors, the mock setup |
| `docs/facts.md` | **kept** | before designing or reviewing. Migrations in flight, what is being replaced |
| `.agents/review-misses.md` | **kept** | before reviewing. What a human caught that the AI review missed |
| `.mcp.json`, `.cursor/mcp.json` | **kept** | by Claude Code and Cursor at startup. Written with the `dart` MCP server only when the file is missing; an existing one without it gets a hint, not an edit |
| `derry.yaml` | **kept** | the command aliases. Written once, only when nothing already defines them |

`AGENTS.md` lists no stack, on purpose, and names a library only where a rule needs it. Agents deduce the stack from the nearest sibling file, and a stack list in the daily context goes stale while everyone keeps trusting it. `stack.md` holds the choices and nothing links to it.

## Tool support

`AGENTS.md` is read natively by Claude Code, Cursor, Codex, Copilot and Devin. Skills live in `.agents/skills/`, which Cursor, Codex, Copilot, Gemini CLI and Devin all read; Claude Code only reads `.claude/skills/`, so the installer symlinks each skill there.

Gemini CLI reads `GEMINI.md` by default. To point it at `AGENTS.md`, add `.gemini/settings.json` with `{"context":{"fileName":["AGENTS.md","GEMINI.md"]}}`. The installer does not write this.

The `dart` MCP server ships with the Dart SDK (`dart mcp-server`) and runs locally. It lets the agent hot reload the running app, read its runtime errors and inspect its widget tree, so checking a change on screen takes seconds instead of a rebuild. The installer writes it into `.mcp.json` for Claude Code and `.cursor/mcp.json` for Cursor. Gemini CLI takes the same `mcpServers` block in `.gemini/settings.json`, and Copilot gets it from the `"dart.mcpServer": true` setting of the Dart VS Code extension; the installer writes neither. The server's `launch_app` stays off, as it is by default: the app starts from the command in `.agents/project.md`, and the `simulator` skill says how to connect to it.

## Skills

A skill loads when the work reaches it, never at the start of every task.

| skill | loads when | what it does |
|---|---|---|
| `maestro` | a journey has no flow yet | write and run an integration flow against the real app with a mocked backend |
| `simulator` | a selector would be a guess | drive the running app to see what is actually on screen, and hot reload a change into it through the `dart` MCP server |
| `evidence` | a change is visible, or its proof is in the logs | trim and label recordings, screenshots and log lines, and put before and after side by side |
| `review` | a diff is waiting for approval | review it for correctness and scope, with bugs only on changed lines and refactor suggestions across every file it touched. Not named `code-review`, which would shadow the built-in |
| `grill-me` | a decision is still open | settle it before implementing, three rounds maximum |

`simulator` ships `ma`, a CLI over [AXe](https://github.com/cameroncooke/AXe) that compacts the accessibility tree (around 160 KB down to a few KB), waits on screen state instead of sleeping, batches steps into one round trip, and recovers when the simulator's accessibility bridge dies. It needs Node 18 or newer, and AXe: `brew install cameroncooke/axe/axe`.

`ma` knows how to drive a simulator; it does not know your app. The skill tells the agent to write that down in `.agents/skills/app-navigation/SKILL.md` as it learns: the recipes, the selectors per screen, the gotchas that cost a session. That file is yours. The skill also tells the agent to link it into `.claude/skills/` when it creates it, and every later install re-links it along with the rest.

`evidence` ships a script that lays a recording out second by second, so the agent can pick what to keep, then trims it and joins the sides with their labels and log lines. It needs Node 18 or newer, ffmpeg and ImageMagick 7: `brew install ffmpeg imagemagick`. The files stay in `build/evidence/`, and a person attaches them to the merge request.

## Not here yet

- **CI.** The integration suite needs a scheduled sharded job that emits JUnit XML, and that differs per project.
- **Android.** `ma` and the Maestro runner are macOS and the iOS simulator. Nothing here drives an emulator. `evidence` takes a clip from any device, but only says how to record the simulator.
- **Tests for `ma`.** `compactDescribeUi` is a pure function and should be pinned by a saved AXe tree and its expected compact output. The harness asks for this and does not yet do it.
- **An AXe version floor.** "1.8.0 or newer" is prose in a markdown file, not a check that runs.

Built at Navalia for the Flutter apps we ship.
