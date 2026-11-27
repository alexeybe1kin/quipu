/* Toast: one line of what just happened, with Undo when it can be taken back. */
import { undo } from "../state/actions";
import { useStore } from "../state/store";

export function Toast() {
  const { toast } = useStore();
  if (!toast) return null;
  return (
    <div key={toast.id} className="toast glass" role="status">
      {toast.text}{toast.undo ? <button onClick={undo}>Undo</button> : null}
    </div>
  );
}
