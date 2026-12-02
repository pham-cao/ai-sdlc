# ai-sdlc

GEM's plugin marketplace for AI-assisted software delivery with Claude Code and Codex.

## sdlc plugin

`sdlc` turns Claude Code into a delivery team. A Project Manager agent takes a project from idea to pull request: it plans the work, hands each piece to a specialist agent, tracks progress in plain files inside your repo, and asks you whenever a decision is needed. You approve the backlog, every requirement set, every UX prototype, every technical design and every pull request; the agents do the rest.

## Night Shift demo

![Night Shift dashboard showing running agents, Claude usage, the PM workflow, and the task dependency graph](docs/images/night-shift-monitor.png)

The screenshot shows a sample meeting-room project. [Run Night Shift locally](#night-shift-web-dashboard).

## Architecture

```mermaid
flowchart TB
    user(["You"])

    subgraph CC["Claude Code session"]
        pm["/sdlc:pm<br/>Project Manager<br/>plans, delegates, tracks, asks"]
        hook["Stop hook<br/>keeps the PM working<br/>while state is running"]

        subgraph roles["Role agents"]
            ba["sdlc:ba<br/>Business Analyst"]
            ux["sdlc:ux<br/>UI/UX Designer"]
            arch["sdlc:architect<br/>Architect"]
            be["sdlc:be<br/>Backend Dev"]
            fe["sdlc:fe<br/>Frontend Dev"]
            qa["sdlc:qa<br/>QA lead, ISTQB"]
            rev["sdlc:reviewer<br/>Code Reviewer"]
        end

        subgraph spec["QA specialists"]
            qplan["qa-test-planner"]
            qgen["qa-test-generator"]
            qheal["qa-test-healer"]
            qapi["qa-api-tester"]
            qsel["qa-selenium"]
            qref["qa-test-refactor"]
        end
    end

    subgraph skills["Skill plugins, installed as dependencies"]
        sk_ux["frontend-design, ui-ux-pro-max,<br/>prototyping-testing, interaction-design,<br/>ux-strategy, visual-critique"]
        sk_qa["test-automation-skills-agents<br/>qa-manual-istqb, playwright-e2e-testing,<br/>api-testing, a11y, qa-investigation"]
    end

    subgraph mcp["MCP servers"]
        c7["Context7<br/>library docs"]
        pw["Playwright<br/>headless browser"]
        tr["Trello<br/>team board"]
    end

    subgraph repo["Your repo: docs/project/"]
        state["status.yaml, decisions.md,<br/>backlog.md, design-system"]
        specs["specs/feature/<br/>requirements, ux, design,<br/>tasks, qa"]
        bugs["bugs/<br/>BUG-NNN.md, bug-log.csv"]
    end

    user <-->|"approvals and<br/>decisions"| pm
    hook -.-> pm
    pm --> ba & ux & arch & be & fe & qa & rev
    qa -.->|"specialists_needed"| pm
    pm --> qplan & qgen & qheal & qapi & qsel & qref

    ux --- sk_ux
    fe --- sk_ux
    qa --- sk_qa
    spec --- sk_qa

    arch & be & fe & qa --- c7
    ux & fe & qa & spec --- pw
    pm & arch & be & fe & qa & rev --- tr

    pm <--> state
    roles <--> specs
    qa <--> bugs
    tr -.->|"team sees progress"| user
```

How the pieces fit together:

- **The PM is the only orchestrator.** It runs in your main Claude Code session, so it can ask you questions directly. Every other agent is a subagent with a fresh context window that does one job and returns a short structured result.
- **Agents talk through files, never through chat.** `status.yaml` is the single source of truth. A dispatch tells each agent exactly which files to read and write, so the PM can stop at any time and resume later with `/sdlc:pm`.
- **Skills give each role its method.** The UX Designer and Frontend Developer use design skills; QA and its specialists use ISTQB and test automation skills. Required skills are enforced: agents report `skills_used` and the PM sends work back when one is missing.
- **MCP servers connect to the outside world.** Context7 for current library documentation, Playwright for a real headless browser, and Trello as an optional board the whole team can watch.
- **Context stays bounded without your help.** Subagents start with a fresh context, and the PM never reads specs, code or logs itself, only file paths and short structured returns. When the PM's session grows, Claude Code compacts it automatically: a `PreCompact` hook keeps the summary to the current feature, phase and pending question, and a `SessionStart` hook then makes the PM reload its instructions and state from files. Finished features are archived to `history.md` so `status.yaml` stays small. You never need to type `/clear`.
- **The Stop hook keeps the loop going.** While `state: running`, it stops the PM from ending its turn early, but only if `status.yaml` changed since the last push, so a stuck PM is allowed to stop.

## Workflow

```mermaid
flowchart LR
    idea(["Idea"]) --> disc["Discovery<br/>BA writes backlog"]
    disc --> g1{{"You approve<br/>backlog"}}
    g1 --> req["Requirements<br/>BA, EARS criteria"]
    req --> g2{{"You approve<br/>requirements"}}
    g2 -->|"has UI"| uxp["UX<br/>flows, design system,<br/>clickable prototype"]
    g2 -->|"no UI"| des
    uxp --> g3{{"You review<br/>prototype"}}
    g3 -->|"changes"| uxp
    g3 -->|"approved"| des["Design<br/>Architect: design.md,<br/>tasks.md"]
    des --> g4{{"You approve<br/>design"}}
    g4 --> td["Test design<br/>QA: plan, cases,<br/>traceability"]
    td --> build

    subgraph build["Build, per task in dependency order"]
        direction LR
        dev["BE or FE<br/>test first"] --> qx["QA execute<br/>evidence, bugs"]
        qx --> rv["Reviewer"]
        qx -->|"fail: bug reports"| dev
        rv -->|"fail: findings"| dev
    end

    build --> tr["Test report<br/>QA: exit criteria"]
    tr --> pr["Pull request<br/>with test report"]
    pr --> g5{{"You review<br/>and merge"}}
```

- A task that fails QA or review three times is marked `blocked` and the PM asks you how to proceed.
- If the test report shows open Critical or High bugs, the PM asks you whether to fix them first or release with the risk accepted, and logs your answer.
- Every question the PM asks comes with a recommended option, at most four per round, and is logged in `docs/project/decisions.md`.

## Components

| Component | Role |
|---|---|
| `/sdlc:pm` | Project Manager: plans, delegates, tracks status, asks you for decisions |
| `sdlc:ba` | Business Analyst: idea to backlog, feature to EARS requirements |
| `sdlc:ux` | UI/UX Designer: user flows, design system and a clickable HTML prototype you review before any code is written |
| `sdlc:architect` | Architect: requirements and approved UX to design and task list, each task owned by `be` or `fe` |
| `sdlc:be` | Backend Developer: APIs, logic and data, one task at a time, test first |
| `sdlc:fe` | Frontend Developer: builds the approved prototype on the shared design system, checked in a browser at desktop and mobile width |
| `sdlc:qa` | QA lead (ISTQB aligned): test plan, test cases and traceability per feature; executes each task with evidence; logs and retests bugs; writes the test summary report |
| `sdlc:qa-test-planner` | QA specialist: explores a running app and writes e2e scenarios |
| `sdlc:qa-test-generator` | QA specialist: turns scenarios into Playwright tests, performed live first |
| `sdlc:qa-test-healer` | QA specialist: root causes and fixes failing or flaky e2e tests |
| `sdlc:qa-api-tester` | QA specialist: API contract suites (Playwright request, Supertest, REST Assured) |
| `sdlc:qa-selenium` | QA specialist: Selenium 4, JUnit 5 and POM tests for Java projects |
| `sdlc:qa-test-refactor` | QA specialist: removes duplication and brittleness without changing coverage |
| `sdlc:reviewer` | Reviewer: correctness, security, scope and fit with the approved design |
| Stop hook | Keeps the PM working while `state: running` |
| SessionStart and PreCompact hooks | Keep automatic compaction summaries short and make the PM reload its state from files afterwards |
| Context7 MCP | Current library docs for Architect, BE, FE and QA |
| Playwright MCP | Headless browser for UX, FE, QA and the QA specialists |
| Trello MCP (official) | Optional live board: each role moves its own task cards |

## Install

```bash
claude plugin marketplace add pham-cao/ai-sdlc
claude plugin install sdlc@gem-ai-sdlc
npx playwright install chromium   # once, for the Playwright MCP
```

Requirements: Node.js 18 or later (the MCP servers run through `npx`) and Python 3 (used by the `ui-ux-pro-max` skill).

Installing `sdlc` also installs its skill dependencies, listed in this marketplace by reference to their upstream repos and pinned to a commit, so no code is copied:

| Plugin | Source | License | Used by |
|---|---|---|---|
| `frontend-design` | Anthropic | Apache 2.0 | UX, FE |
| `ui-ux-pro-max` | nextlevelbuilder | MIT | UX, FE |
| `prototyping-testing`, `interaction-design`, `ux-strategy`, `visual-critique` | Owl-Listener/designer-skills | MIT | UX |
| `test-automation-skills-agents` | fugazi | MIT | QA and QA specialists |

To move a dependency to a newer upstream version, update its `sha` in `.claude-plugin/marketplace.json`. If you had installed `frontend-design` or `ui-ux-pro-max` from their own marketplaces before, remove those copies to avoid duplicate skills, for example `claude plugin uninstall ui-ux-pro-max@ui-ux-pro-max-skill`.

**Optional setup**

- **Context7 key:** works without one at a lower rate limit. For higher limits, set `CONTEXT7_API_KEY` in your shell before starting Claude Code.
- **Trello:** run `/mcp`, pick `trello` and sign in with OAuth. The PM asks during discovery whether to use an existing board, create one, or skip Trello.
- **Companions:** `pr-review-toolkit` (the PM runs `/review-pr` before opening a PR when it is installed) and `superpowers`.

**Check the installation**

```bash
claude plugin list                       # sdlc and its 7 dependencies show "enabled"
claude plugin details sdlc@gem-ai-sdlc   # lists the 13 agents, the pm skill, the hook and 3 MCP servers
```

Inside Claude Code, open `/plugin` and check that the Errors tab is empty. The old `/agents` wizard has been removed from Claude Code; to see what an agent can do, ask Claude to describe it, for example "what tools does sdlc:qa have?".

## Install in Codex

Install the plugin directly from GitHub with a Codex CLI that supports
`codex plugin add`. The Codex package is on the `feat/sdlc-pm-plugin` branch.

```bash
codex plugin marketplace add pham-cao/ai-sdlc --ref feat/sdlc-pm-plugin
codex plugin add sdlc@gem-ai-sdlc
```

Clone the same branch to install the native SDLC agent profiles into your
project. The installer preserves existing profiles and reports conflicts.
The checkout also contains the Night Shift dashboard.

```bash
git clone --branch feat/sdlc-pm-plugin https://github.com/pham-cao/ai-sdlc.git
cd ai-sdlc
python3 plugins/sdlc/codex/install-agents.py /absolute/path/to/project
```

For local development, register your checkout with
`codex plugin marketplace add "$PWD"` instead of registering the GitHub
source.

Open Codex in the target repo, trust the workspace, and run
`$sdlc-pm Build a room-booking app`. Invoke `$sdlc-pm` again to resume
from `docs/project/status.yaml`. The workflow can delegate to built-in Codex
agents if custom profiles are unavailable. Per-role activity in Night Shift
requires the native profiles and trusted plugin hooks. In Codex, use
`/hooks` to review and trust the SDLC hooks.

Night Shift reads the same PM state, backlog and task graph on both hosts.
For Codex it shows agent lifecycle activity and the latest main-thread model
token counts when the host reports them. The Claude 5-hour and weekly bars
remain unavailable for Codex projects. The Codex workflow uses native tools
and does not install the Claude plugin's skill dependencies or Trello MCP.

## Update

```bash
claude plugin marketplace update gem-ai-sdlc
claude plugin update sdlc@gem-ai-sdlc
claude plugin install sdlc@gem-ai-sdlc   # installs any dependency added in the new release
```

`plugin update` does not install newly added dependencies; the extra `install` does, and is harmless when nothing is missing. Restart Claude Code afterwards.

## Use

In your project repo:

```
/sdlc:pm A web app for employees to book meeting rooms
```

Run `/sdlc:pm` with no arguments to resume, or ask "status?" for a summary of the current phase, tasks done, blocked items and what the PM needs from you.

To review a UX prototype, open `docs/project/specs/<feature>/ux/index.html` in a browser and click through it. Ask for changes as often as you like; backend and frontend work starts only after you approve it.

Tips:

- Start Claude Code with `claude --permission-mode acceptEdits` so the agents can edit files without asking each time.
- Put your project conventions (language, framework, naming) in the repo's `CLAUDE.md`; every agent reads it.
- Add `.claude/sdlc-stop.local` to your `.gitignore`.

## Files the PM creates in your repo

```
docs/project/
  status.yaml           single source of truth for progress
  history.md            one line per finished feature
  decisions.md          append-only decision log
  backlog.md            features in priority order
  design-system.md      design system rules, created by the UX Designer
  design-system.css     the same tokens as CSS variables
  specs/<feature>/
    requirements.md     user stories and EARS acceptance criteria
    ux/                 flows.md, index.html, screens/, screenshots/, critique.md
    design.md           architecture, API contracts, data model
    tasks.md            tasks with owner, dependencies and done criteria
    qa/                 test-plan.md, test-cases.csv, traceability-matrix.csv,
                        test-execution-log.csv, evidence/, test-summary-report.md
  bugs/                 bug-log.csv and one BUG-NNN.md report per bug
```

## Trello board

When Trello is on, the board gets the lists `Backlog`, `To Do`, `Doing`, `QA`, `Review`, `Waiting for you`, `Blocked` and `Done`.

| Card | Created by | Moved by |
|---|---|---|
| One per feature | PM | PM, through Doing, Waiting for you and Done |
| One per task | Architect | BE or FE to Doing and QA; QA to Review or back; Reviewer to Done or back; PM to Blocked |
| One per bug (`BUG-NNN`, label `bug`) | QA | QA to Done when closed, back to To Do when reopened |

`status.yaml` stays the source of truth. If a Trello call fails, work continues and the failure is noted in the next status report.

## Repository layout

```
.claude-plugin/marketplace.json   the gem-ai-sdlc marketplace and pinned dependencies
plugins/sdlc/
  .claude-plugin/plugin.json      Claude Code manifest and dependencies
  .codex-plugin/plugin.json       Codex manifest
  codex/                          Codex skill, templates and native agent profiles
  skills/pm/                      PM skill and status templates
  agents/                         the 13 agents
  hooks/                          Claude Code lifecycle hooks and usage capture
  agent-tui/                      Rust terminal monitor and Night Shift web dashboard
  .mcp.json                       Context7, Playwright and Trello
  NOTICE.md                       third party licenses
docs/superpowers/specs/           design document for this plugin
```

## Develop and test

### Night Shift web dashboard

Night Shift is a local PM dashboard for an SDLC project. It shows approval
requests, progress counters, agents, usage, the feature pipeline, and task
dependencies.

From the `ai-sdlc` checkout, start the dashboard and open
`http://127.0.0.1:8765` in your browser.

```bash
cargo run --manifest-path plugins/sdlc/agent-tui/Cargo.toml -- --web
```

1. Click **Chọn repo**, browse to the project or enter its absolute path,
   then click **Dùng repo này**. Night Shift reads the selected project's
   `docs/project/status.yaml`.
2. Click a feature to inspect its workflow and task graph. Click a task to
   see its owner, prerequisites, failed attempts, and recorded bugs.
   Animated lines show dependencies around running tasks. The three marks
   under each task count recorded QA or review failures. At three failures,
   the PM marks the task as blocked.
3. In a separate terminal, start Claude Code in the selected repo and run
   `/sdlc:pm`. Answer approval requests in Claude Code.

For live agent activity, start Claude Code in the selected project with a
copy of `sdlc` that includes the `SubagentStart` and `SubagentStop` hooks.
To use this checkout with the plugin dependencies already installed:

```bash
claude --plugin-dir "$HOME/src/tools/ai-sdlc/plugins/sdlc"
```

Running agents are highlighted in red. The browser checks for updates about
every 650 ms.

**Usage & Context Manager** shows context token counts from the latest
recorded Claude Code response. It also shows the 5-hour and 7-day percentages
and reset times when Claude Code reports them. To enable limit reporting,
run this command once from the project repo. It preserves an unrelated
status line if one is already configured.

```bash
python3 "$HOME/src/tools/ai-sdlc/plugins/sdlc/hooks/usage-statusline.py" --enable .
```

The status line reads Claude Code's figures about every 15 seconds. Polling
displays the latest figures Claude Code has received. Missing or expired
limits are shown as `—`. Usage snapshots are stored locally per Claude
session and process.

### Agent manager

Run the Rust terminal interface from this checkout:

```bash
cargo run --manifest-path plugins/sdlc/agent-tui/Cargo.toml
```

Wider terminals show a grid of agent cards with model, tool, and skill counts.
Narrow terminals show a compact list. Enter `/qa` to filter by name. Enter `j` or `k` to move the selection, then press
Enter or enter a result number to open its details. In the detail view, enter
`e` to edit the Markdown file or press Enter on an empty line to go back. Use `/` to clear the filter, `r` to reload,
and `q` to quit. Set `VISUAL` or `EDITOR` to an editor executable that waits
until you finish editing. The default is `vi`.

To manage another plugin checkout, append `-- /path/to/plugins/sdlc/agents`
to the Cargo command. Run the manager's tests with
`cargo test --manifest-path plugins/sdlc/agent-tui/Cargo.toml`.

For live activity, start Claude Code with the updated `sdlc` plugin in
your project directory. In a second terminal, switch to the same directory
and run the manager with the checkout's absolute manifest path:

```bash
cargo run --manifest-path /path/to/ai-sdlc/plugins/sdlc/agent-tui/Cargo.toml
```

The terminal monitor checks for changes every 250 ms while waiting for input. `RUN` counts
active instances of a role, and `END` counts finished instances in open
Claude Code sessions. A normal session exit clears its activity. Lifecycle
hooks store only agent identifiers and status in
`.claude/sdlc-activity.local/`.

Press `m` then Enter to open the task monitor. It reads
`docs/project/status.yaml` in the current project and follows the PM's
current feature. The Night Shift monitor shows the PM pipeline, approval requests,
and a live task graph. The graph flows left to right on wider terminals
and top to bottom on compact ones. The IDs on each card list its prerequisites,
including those on other pages. Narrow terminals show a compact dependency
view. The graph refreshes automatically and shows
`TODO`, `DOING`, `DONE`, and `BLOCKED` with per-feature totals.
Enter a task ID such as `T2` to open its details.
Use `[` and `]` to browse features, `n` and `p` to page through tasks,
`f` to follow the PM again, and `m` to return to agents.

### Plugin validation

```bash
bash plugins/sdlc/hooks/test-stop-guard.sh
bash plugins/sdlc/hooks/test-context-hooks.sh
claude plugin validate .
claude plugin validate plugins/sdlc
claude --plugin-dir ./plugins/sdlc   # dependencies must already be installed from the marketplace
```

Bump `version` in `plugins/sdlc/.claude-plugin/plugin.json` for every release, or users will not receive it.

## Credits

Role prompts are written for GEM and draw on ideas from cc-sdd, GitHub Spec Kit, BMAD Method, Anthropic's feature-dev plugin and obra/superpowers. The six `qa-*` specialist agents are adapted from fugazi/test-automation-skills-agents under the MIT License; see `plugins/sdlc/NOTICE.md`.
