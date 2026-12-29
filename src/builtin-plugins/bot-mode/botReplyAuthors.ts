import type { BotGroupMessage } from "@qianji/protocol";

/** Keep historical names, but distinguish people who shared one, even after a rename. */
export function replyAuthors(replies: readonly BotGroupMessage[], memberIds: readonly string[]) {
  const current = new Set(memberIds);
  const latest = new Map<string, BotGroupMessage>();
  const owners = new Map<string, Set<string>>();
  const base = (reply: BotGroupMessage) => current.has(reply.from) ? reply.name : `${reply.name}（已离群）`;
  for (const reply of replies) {
    // Results are newest first, so pick the last name used in a successful reply.
    if (!latest.has(reply.from)) latest.set(reply.from, reply);
    const name = base(reply);
    const ids = owners.get(name) ?? new Set<string>();
    ids.add(reply.from);
    owners.set(name, ids);
  }
  function labelFor(reply: BotGroupMessage) {
    const name = base(reply);
    return (owners.get(name)?.size ?? 0) > 1 ? `${name} · ${reply.from}` : name;
  }
  const options = [{ value: "", label: "全部回复人" },
    ...Array.from(latest, ([value, reply]) => ({ value, label: labelFor(reply) }))];
  return { options, labelFor };
}
