/* Poll arithmetic shared by the app and the mock backend. */
import type { Poll } from "./types";

/** The poll after the owner's answers replace their old ones (counts and voters follow). */
export function withVote(p: Poll, answers: string[]): Poll {
  const had = p.opts.some(o => o.me);
  const opts = p.opts.map(o => {
    const me = answers.includes(o.id);
    const others = (o.who ?? []).filter(w => w !== "You");
    return { ...o, me, n: Math.max(0, o.n - (o.me ? 1 : 0) + (me ? 1 : 0)), who: me ? ["You", ...others] : others };
  });
  return { ...p, opts, voters: Math.max(0, p.voters - (had ? 1 : 0) + (answers.length ? 1 : 0)) };
}
