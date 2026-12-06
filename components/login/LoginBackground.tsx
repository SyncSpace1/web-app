"use client";
// Animated scene in the theme's colors: soft drifting blobs, floating rounded event blocks,
// and three avatar bubbles that keep snapping together into a shared slot (a nod to syncing).
// All motion is disabled by prefers-reduced-motion (see globals.css).

const BLOCKS = [
  { x: 6, y: 12, w: 120, h: 44, c: "#7C9CF5", d: 14, r: -6 },
  { x: 78, y: 8, w: 90, h: 64, c: "#FF7A90", d: 18, r: 5 },
  { x: 12, y: 70, w: 140, h: 40, c: "#7BD389", d: 16, r: 4 },
  { x: 84, y: 64, w: 110, h: 52, c: "var(--primary)", d: 20, r: -4 },
  { x: 60, y: 86, w: 80, h: 36, c: "#FFD166", d: 13, r: 7 },
  { x: 30, y: 4, w: 70, h: 30, c: "#9B5DE5", d: 17, r: -8 },
  { x: 90, y: 36, w: 60, h: 88, c: "#7C9CF5", d: 22, r: 3 },
  { x: 2, y: 42, w: 64, h: 72, c: "#00BBF9", d: 19, r: -3 },
];

const BUBBLES = [
  { c: "#FF7A90", from: "translate(-160px,-110px)", l: "M" },
  { c: "#7C9CF5", from: "translate(170px,-60px)", l: "A" },
  { c: "#FFD166", from: "translate(-40px,150px)", l: "J" },
];

export function LoginBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <style>{`
        @keyframes ss-gather {
          0%, 12% { transform: var(--from) scale(.9); opacity: 0; }
          22% { opacity: 1; }
          45%, 70% { transform: var(--to) scale(1); opacity: 1; }
          85%, 100% { transform: var(--from) scale(.9); opacity: 0; }
        }
        @keyframes ss-slot {
          0%, 38% { opacity: .25; transform: scale(.96); box-shadow: none; }
          48% { opacity: 1; transform: scale(1.05); box-shadow: 0 0 0 6px rgb(var(--heat) / .25), 0 0 60px rgb(var(--heat) / .55); }
          55%, 70% { opacity: 1; transform: scale(1); box-shadow: 0 0 0 3px rgb(var(--heat) / .2), 0 0 40px rgb(var(--heat) / .35); }
          85%, 100% { opacity: .25; transform: scale(.96); box-shadow: none; }
        }
        @keyframes ss-check { 0%, 46% { stroke-dashoffset: 30; } 54%, 72% { stroke-dashoffset: 0; } 84%, 100% { stroke-dashoffset: 30; } }
      `}</style>

      {/* gradient blobs */}
      <div className="absolute -left-[10vw] -top-[15vh] h-[60vh] w-[60vh] rounded-full opacity-40 blur-3xl" style={{ background: "#7C9CF5", animation: "ss-blob 22s ease-in-out infinite" }} />
      <div className="absolute -bottom-[20vh] -right-[10vw] h-[70vh] w-[70vh] rounded-full opacity-30 blur-3xl" style={{ background: "#FF7A90", animation: "ss-blob 28s ease-in-out infinite reverse" }} />
      <div className="absolute left-[40vw] top-[55vh] h-[40vh] w-[40vh] rounded-full opacity-20 blur-3xl" style={{ background: "var(--primary)", animation: "ss-blob 25s ease-in-out infinite" }} />

      {/* faint calendar grid */}
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: "linear-gradient(var(--text) 1px, transparent 1px), linear-gradient(90deg, var(--text) 1px, transparent 1px)",
          backgroundSize: "88px 56px",
          maskImage: "radial-gradient(ellipse at center, black 30%, transparent 75%)",
        }}
      />

      {/* floating event blocks */}
      {BLOCKS.map((b, i) => (
        <div
          key={i}
          className="absolute rounded-[8px] opacity-[0.22]"
          style={
            {
              left: `${b.x}%`,
              top: `${b.y}%`,
              width: b.w,
              height: b.h,
              background: b.c,
              animation: `ss-drift ${b.d}s ease-in-out ${-i * 2.3}s infinite`,
              "--r": `${b.r}deg`,
              "--dx": `${(i % 2 ? 1 : -1) * (14 + i * 3)}px`,
              "--dy": `${(i % 3 ? -1 : 1) * (18 + i * 2)}px`,
            } as React.CSSProperties
          }
        >
          <div className="m-2 h-1.5 w-1/2 rounded-full bg-black/30" />
          <div className="mx-2 h-1.5 w-1/3 rounded-full bg-black/20" />
        </div>
      ))}

      {/* the "sync" moment: bubbles gather into one shared slot */}
      <div className="absolute right-[12%] top-[22%] hidden lg:block">
        <div className="relative h-[72px] w-[150px]">
          <div
            className="absolute inset-0 flex items-center justify-center rounded-[8px] border-2 border-dashed"
            style={{ borderColor: "rgb(var(--heat))", background: "rgb(var(--heat) / .18)", animation: "ss-slot 8s ease-in-out infinite" }}
          >
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--text)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="m5 12 5 5L20 7" strokeDasharray="30" style={{ animation: "ss-check 8s ease-in-out infinite" }} />
            </svg>
          </div>
          {BUBBLES.map((b, i) => (
            <div
              key={i}
              className="absolute left-1/2 top-1/2 -ml-4 -mt-4 flex h-8 w-8 items-center justify-center rounded-full text-xs font-extrabold text-[#111] shadow-lg"
              style={
                {
                  background: b.c,
                  "--from": b.from,
                  "--to": `translate(${(i - 1) * 34}px, -52px)`,
                  animation: `ss-gather 8s cubic-bezier(.34,1.4,.64,1) ${i * 0.15}s infinite`,
                } as React.CSSProperties
              }
            >
              {b.l}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
