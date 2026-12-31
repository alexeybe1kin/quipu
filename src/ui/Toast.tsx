/* Toast: one line of what just happened, with Undo when it can be taken back. */
import { undo } from "../state/actions";
import { cx } from "../state/selectors";
import { useStore } from "../state/store";
import { LEAVE_MS, useLinger } from "./motion";

export function Toast() {
  const { shown: toast, phase } = useLinger(useStore().toast, LEAVE_MS);
  if (!toast) return null;
  return (
    <div key={toast.id} className={cx("toast glass", phase)} role="status">
      {toast.text}{toast.undo ? <button onClick={undo}>Undo</button> : null}
    </div>
  );
}
