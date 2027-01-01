/* A list whose rows slide to their new places when the order changes (a chat that gets a message rises to the top, the
   gap of an archived one closes). A class, because only getSnapshotBeforeUpdate sees where the rows were just before. */
import { Component, createRef } from "react";
import type { ReactNode } from "react";
import { toCss } from "../state/uiSize";
import { calm, play, visible } from "./motion";

const MOVE_MS = 300;

interface Props {
  /** The rows' ids in order. */
  order: string;
  /** What the list shows (filter, search). When this changes too, it is another list and nothing slides. */
  scope: string;
  children: ReactNode;
}
type Tops = Map<Element, number>;

export class Reorder extends Component<Props> {
  private box = createRef<HTMLDivElement>();

  private tops(): Tops {
    return new Map([...(this.box.current?.children ?? [])].map(el => [el, el.getBoundingClientRect().top]));
  }

  getSnapshotBeforeUpdate(prev: Props): Tops | null {
    if (prev.order === this.props.order || prev.scope !== this.props.scope || calm() || !visible(this.box.current)) return null;
    return this.tops();
  }

  componentDidUpdate(_prev: Props, _state: unknown, was: Tops | null): void {
    if (!was) return;
    const h = window.innerHeight;
    const on = (y: number) => y > -100 && y < h;
    this.tops().forEach((top, el) => {
      const old = was.get(el);
      if (old === undefined) { if (on(top)) play(el, { opacity: [0, 1] }, MOVE_MS); return; }
      if (old === top || (!on(top) && !on(old))) return;
      const dy = toCss(Math.max(-h, Math.min(h, old - top)));
      const z = dy > 0 ? 1 : 0; // the row that rises passes over the others
      play(el, [{ transform: `translateY(${dy}px)`, zIndex: z }, { transform: "none", zIndex: z }], MOVE_MS);
    });
  }

  render() { return <div ref={this.box}>{this.props.children}</div>; }
}
