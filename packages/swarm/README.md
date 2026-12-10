# @qianji/swarm

Multi-agent swarm runtime: a coordinator session and its worker sessions share one task board. Provides `ctx.swarm` (`SwarmService`), the swarm tools and the `/swarm` command, and emits the `swarm/*` events.

| Concern | Module |
|---|---|
| Service facade | `src/service.ts` |
| Run state and its persistence | `src/state.ts`, `src/persistence.ts` |
| Task board and task claiming | `src/board.ts`, `src/tasks.ts` |
| Member lifecycle and worker sessions | `src/lifecycle.ts`, `src/worker-session.ts` |
| Git worktree isolation per member | `src/worktrees.ts` |
| Tools, slash command, which swarm a call acts on | `src/tools.ts`, `src/command.ts`, `src/actor.ts` |

Wire types (`Swarm*`) are defined in `@qianji/protocol`.
