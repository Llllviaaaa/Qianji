/**
 * The session events still in effect: each `rewind` drops everything after its
 * `toSeq`. The Host builds model context from this and the renderer builds the
 * transcript from it, so they must agree.
 */
export function currentBranch<E extends { seq: number; type: string; data: unknown }>(events: readonly E[]): E[] {
  let branch: E[] = [];
  for (const event of events) {
    if (event.type === "rewind") {
      const toSeq = (event.data as { toSeq?: number }).toSeq ?? 0;
      branch = branch.filter((kept) => kept.seq <= toSeq);
    } else {
      branch.push(event);
    }
  }
  return branch;
}
