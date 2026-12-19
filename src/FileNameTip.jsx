import { useEffect, useId, useRef, useState } from "react";
import { FILE_GUIDE, fileTitle } from "./lib/fileGuide.js";

const WIDTH = 340;

// A file type's title with the sample file name on hover (mouse), focus
// (keyboard) or a tap on the "i" (phone). The panel is position: fixed because
// the file table scrolls sideways and would cut off anything inside it.
export default function FileNameTip({ kind, color }) {
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const id = useId();
  const guide = FILE_GUIDE[kind];

  const show = () => {
    const r = ref.current.getBoundingClientRect();
    const width = Math.min(WIDTH, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    // Open upwards when there isn't room below.
    setPos(window.innerHeight - r.bottom < 230 && r.top > 230
      ? { left, width, bottom: window.innerHeight - r.top + 6 }
      : { left, width, top: r.bottom + 6 });
  };
  const hide = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e) => { if (e.key === "Escape") hide(); };
    const onDown = (e) => { if (!ref.current?.contains(e.target)) hide(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [pos]);

  const row = (label, text) => (
    <div style={{ marginTop: 8 }}>
      <span style={{ display: "block", fontSize: 11, color: "rgba(var(--tint),0.67)" }}>{label}</span>
      <span>{text}</span>
    </div>
  );

  return (
    <span
      ref={ref}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") show(); }}
      onPointerLeave={(e) => { if (e.pointerType === "mouse") hide(); }}
      style={{ display: "inline-flex", alignItems: "center", gap: 4, color }}
    >
      {fileTitle(kind)}
      <button
        type="button"
        aria-label={`File name to use for FILE ${guide.no}`}
        aria-describedby={pos ? id : undefined}
        // The whole row opens the group; the "i" only shows the name.
        onClick={(e) => { e.stopPropagation(); if (pos) hide(); else show(); }}
        onFocus={(e) => { if (e.target.matches(":focus-visible")) show(); }}
        onBlur={hide}
        style={{
          width: 28, height: 28, padding: 0, border: "none", background: "transparent", color, cursor: "help",
          display: "inline-flex", alignItems: "center", justifyContent: "center",
        }}
      >
        <span aria-hidden="true" style={{
          width: 16, height: 16, borderRadius: "50%", border: "1px solid currentColor",
          fontSize: 11, lineHeight: "14px", textAlign: "center", fontWeight: 700,
        }}>i</span>
      </button>
      {pos && (
        <span
          id={id}
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "fixed", zIndex: 200, ...pos, boxSizing: "border-box", cursor: "auto",
            background: "var(--bg)", color: "var(--text)", border: "1px solid rgba(var(--tint),0.25)",
            borderRadius: 8, padding: "12px 14px", boxShadow: "0 6px 18px rgba(0,0,0,0.28)",
            fontSize: 12, fontWeight: 400, lineHeight: 1.45, whiteSpace: "normal",
          }}
        >
          <span style={{ display: "block", fontSize: 11, color: "rgba(var(--tint),0.67)" }}>File name to use</span>
          <span style={{ display: "block", fontSize: 13, fontWeight: 700, overflowWrap: "anywhere" }}>{guide.sample(new Date())}</span>
          {row("Dates to export", guide.dates)}
          {row("Autocount report", guide.report)}
          {guide.note && row("Note", guide.note)}
        </span>
      )}
    </span>
  );
}
