/* The Quipu mark: a round chat bubble whose square corner is the Q's tail, with a reply bubble as its hole.
   Same shape as assets/logo/quipu.svg; drawn in the text colour so it follows light and dark. */
const MARK = "M256 96A160 160 0 0 0 96 256A160 160 0 0 0 256 416H416V256A160 160 0 0 0 256 96Z"
  + "M256 172A84 84 0 0 1 340 256A84 84 0 0 1 256 340A84 84 0 0 1 172 256V172Z";

export function Logo({ size = 28, cls = "" }: { size?: number; cls?: string }) {
  return (
    <svg className={cls} width={size} height={size} viewBox="96 96 320 320" aria-hidden="true">
      <path d={MARK} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
