/* Settings > Interface size (page body): smaller or bigger, seen at once in the whole app and on a sample chat. */
import { UI_MAX, UI_MIN, UI_STEP, setUiSize, useUiSize } from "../state/uiSize";
import { Icon } from "./Icons";

export function SizePage() {
  const size = useUiSize();
  return (
    <>
      <div className="grp usz">
        <button className="usz-b press" disabled={size <= UI_MIN} onClick={() => setUiSize(size - UI_STEP)} aria-label="Smaller"><Icon n="minus" /></button>
        <output className="usz-n" aria-live="polite" aria-label="Interface size">{size}%</output>
        <button className="usz-b press" disabled={size >= UI_MAX} onClick={() => setUiSize(size + UI_STEP)} aria-label="Bigger"><Icon n="plus" /></button>
      </div>
      <div className="grp usz-chat" aria-hidden="true">
        <div className="m last">Is this easy to read?</div>
        <div className="m me last">Yes, and more fits on the screen</div>
      </div>
      <button className="done" disabled={size === 100} onClick={() => setUiSize(100)}>Back to 100%</button>
      <p className="emnote">Scales everything in Quipu on this device. Your other devices keep their own size.</p>
    </>
  );
}
