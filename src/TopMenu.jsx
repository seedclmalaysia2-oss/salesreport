import { useEffect, useId, useRef, useState } from "react";

// A button in the top bar that opens a panel under it: the app switcher on the
// left and the account menu on the right (GM, 2026-12-03, same standard as HR).
// Closes on a click outside or Escape, not on a click inside, so a dialog
// opened from the panel (Install app) keeps working.
export default function TopMenu({ button, label, className, panelClass, children }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="tm" ref={box}>
      <button type="button" className={className} aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen(o => !o)}>
        {button}
      </button>
      <div id={id} className={`tm-panel ${panelClass}`} hidden={!open}>{children}</div>
    </div>
  );
}
