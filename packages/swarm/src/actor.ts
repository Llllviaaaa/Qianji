/** Which swarm a tool call or command acts on, and as which member. */
import type { SwarmSnapshotResult } from "@qianji/protocol";
import type { ToolEnv } from "@qianji/tools";
import type { SwarmService } from "./service.ts";
import { errorMessage } from "@qianji/protocol";

export function resolveSwarmAndActor(
  service: SwarmService,
  env: ToolEnv,
  explicitSwarmId?: string,
): { snap: SwarmSnapshotResult; actorName: string } | { error: string } {
  if (explicitSwarmId !== undefined && explicitSwarmId.trim() !== "") {
    try {
      const id = explicitSwarmId.trim();
      const snap = service.adoptCoordinatorSessionById(env.sessionId, id) ?? service.getSnapshot(id);
      const member = snap.members.find((m) => m.sessionId === env.sessionId);
      return { snap, actorName: member?.name ?? "coordinator" };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }
  const bySession = service.getActiveSwarmForSession(env.sessionId);
  if (bySession !== undefined) {
    const member = bySession.members.find((m) => m.sessionId === env.sessionId);
    return { snap: bySession, actorName: member?.name ?? "coordinator" };
  }
  const byCwd = service.listSwarms({ cwd: env.cwd }).swarms[0];
  if (byCwd !== undefined) {
    const snap = service.adoptCoordinatorSessionById(env.sessionId, byCwd.run.id) ?? service.getSnapshot(byCwd.run.id);
    const member = snap.members.find((m) => m.sessionId === env.sessionId);
    return { snap, actorName: member?.name ?? "coordinator" };
  }
  return { error: "No active swarm found for this session. Call swarm(action:\"create\", goal:\"...\") or use /swarm <goal>." };
}
