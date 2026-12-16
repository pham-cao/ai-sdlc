# Night Shift

A pane that monitors the SDLC PM (the `sdlc` plugin) beside the chat. It shows the project state and any question the PM is waiting on, the current feature with its pipeline stage and task list, the agents running right now, and context and rate limit usage.

It reads `docs/project/status.yaml` in the folder Claude Code runs in, plus `specs/<slug>/tasks.md` and `backlog.md` for features the PM has archived. Agents come from the session itself, so it needs no hooks and no status line. The pane opens by itself when a status file exists, or run `/night-shift`.
