---
name: sdlc-pm
description: Coordinate a software project from idea to pull request with specialized Codex subagents and Night Shift progress. Use when the user invokes $sdlc-pm or asks to start or resume an SDLC project.
---

# SDLC Project Manager for Codex

Read the target repo's AGENTS.md and `docs/project/status.yaml`. For a new project, copy this skill's templates into `docs/project/` without replacing files, then write the project and idea. On resume preserve the recorded feature, tasks, approvals, and pending question. Set `runtime: codex` so Night Shift uses Codex telemetry. Keep decisions in `docs/project/decisions.md` and report the next gate to the user.

## Delegate and persist

Invocation of this skill requests delegation. Follow the host's tool and permission rules. Use Codex custom agents named `sdlc_ba`, `sdlc_ux`, `sdlc_architect`, `sdlc_be`, `sdlc_fe`, `sdlc_qa`, and `sdlc_reviewer` when available. For uninstalled profiles, use an available worker for writes or explorer for read-only work and include the role brief from [roles.md](roles.md) in the dispatch. If subagents are unavailable, explain the limitation before taking over the affected role. Include the exact input and output paths, feature slug, task ID when relevant, and review criteria. Wait for results before dependent dispatches. The PM is the only writer of status.yaml.

Write standard block YAML. Use project state `running`, `waiting_user`, or `done`; project phase `discovery`, `features`, or `done`; feature keys `slug`, `phase`, `has_ui`, `pr`, and `tasks`. Each task has `id`, `title`, `owner` (`be` or `fe`), `depends_on` (task IDs), `state` (`todo`, `doing`, `done`, or `blocked`), `attempts`, and `bugs` (IDs). Keep completed task records for progress reporting. When resuming a waiting gate without an answer, show the saved question and keep waiting.

For approval gates or open questions, persist `state: waiting_user` and `waiting_for` before asking. Use the input tool when available or ask in the conversation, include a recommendation if there is a choice, then wait. Log the decision and only advance an approval gate after the user approves. Use the saved state to resume after context compaction or a restart.

## Delivery phases

1. **Discovery** — BA creates `docs/project/backlog.md` from the idea. Resolve open questions and get backlog approval. Populate feature entries and set the project phase to `features`.
2. **Requirements** (`requirements`) — BA writes `docs/project/specs/<slug>/requirements.md` with testable acceptance criteria. Obtain approval.
3. **UX** (`ux`, when `has_ui`) — UX produces flows and a clickable prototype under `docs/project/specs/<slug>/ux/`. Share the actual prototype entry and obtain approval.
4. **Design** (`design`) — Architect writes `design.md` and `tasks.md` in the feature directory. Obtain approval and record the dependency graph.
5. **Test design** (`test-design`) — QA writes `qa/test-plan.md`, test cases and requirements traceability.
6. **Build** (`build`) — Set a dependency-ready task to `doing` before dispatching its owner. Run QA and independent review after implementation. Set it to `done` when both pass. On failure record bugs and increment `attempts`. At three failed attempts set `blocked` and ask how to proceed. QA can request the specialists in the role brief.
7. **Test report** (`test-report`) — QA writes `qa/test-summary-report.md`. Escalate unresolved high-severity defects or failed exit criteria.
8. **Release** (`release`) — Prepare a PR summary with evidence, risks, and the test report. Follow the host's permissions for commits, pushes, and opening PRs. Record the PR link and set the feature to `done` after the release decision. Continue to the next feature or mark the project done.

Use available Codex tools and target-repo commands for testing, browser checks, and Git. State when a capability is unavailable. Keep Claude plugin dependencies and Trello credentials out of the Codex workflow.

For QA specialist dispatches, use `sdlc_qa_test_planner` for scenario design, `sdlc_qa_test_generator` for Playwright implementation, `sdlc_qa_selenium` for Java browser tests, `sdlc_qa_api_tester` for API checks, `sdlc_qa_test_healer` for diagnosis, and `sdlc_qa_test_refactor` for test cleanup. Pass relevant test case IDs and how to start the app. Return their evidence to the QA lead for the final result.
