/**
 * One live subscription per (client, name), however many views ask for it.
 *
 * The Bot stage and the Bot pages in Settings both need the Bot's data to stay current, and
 * either can be on screen without the other. Each view takes a hold; the subscription starts
 * with the first and ends with the last, so a notification is handled once, not once per view.
 */
interface Held {
  holds: number;
  readonly stop: () => void;
}

const live = new WeakMap<object, Map<string, Held>>();

export function holdSharedSubscription(owner: object, name: string, start: () => () => void): () => void {
  const byName = live.get(owner) ?? new Map<string, Held>();
  live.set(owner, byName);
  const held = byName.get(name) ?? { holds: 0, stop: start() };
  held.holds += 1;
  byName.set(name, held);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held.holds -= 1;
    if (held.holds > 0) return;
    held.stop();
    if (byName.get(name) === held) byName.delete(name);
  };
}
