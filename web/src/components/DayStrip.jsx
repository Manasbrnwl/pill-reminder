import { useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { fromMinutes } from "../lib/time";
import { KIND_LABEL } from "./doses";

// The day as a 24-hour line, each dose a capsule at its time.
// Every kind of dose has its own mark, and the legend swatch is that mark.
// Hex rather than CSS variables: Motion interpolates these SVG attributes.
// They match the tokens in styles.css.
const MARK = {
  taken: { fill: "#1b6e66", stroke: "#1b6e66" },
  due: { fill: "#e3efed", stroke: "#1b6e66", width: 2 },
  later: { fill: "#ffffff", stroke: "#1f201d" },
  overdue: { fill: "#fffbeb", stroke: "#92400e" },
  missed: { fill: "url(#hatch)", stroke: "#b42318" },
  snoozed: { fill: "#ffffff", stroke: "#5e605c", dash: "3 2" },
};
const ORDER = ["taken", "due", "overdue", "later", "snoozed", "missed"];

const CAP_W = 26;
const CAP_H = 12;
const LANE = 18;
const PAD_X = 16;
const TOP = 28; // room for the "Now" label

function lanesFor(doses, x) {
  const lanes = [];
  return doses.map((d) => {
    const cx = x(d.minute);
    let lane = lanes.findIndex((end) => cx - end > CAP_W + 4);
    if (lane === -1) lane = lanes.length;
    lanes[lane] = cx;
    return { ...d, cx, lane };
  });
}

export function Capsule({ kind, x = 0, y = 0, w = CAP_W, h = CAP_H }) {
  const m = MARK[kind] || MARK.later;
  return (
    <motion.rect
      x={x - w / 2}
      y={y - h / 2}
      width={w}
      height={h}
      rx={h / 2}
      initial={false}
      animate={{ fill: m.fill, stroke: m.stroke }}
      strokeWidth={m.width || 1.5}
      strokeDasharray={m.dash}
      transition={{ duration: 0.3 }}
    />
  );
}

function Hatch() {
  return (
    <defs>
      <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="4" height="4" fill="var(--pill-negative-bg)" />
        <line x1="0" y1="0" x2="0" y2="4" stroke="var(--negative)" strokeWidth="1.2" />
      </pattern>
    </defs>
  );
}

export function Legend({ kinds }) {
  const shown = ORDER.filter((k) => kinds.includes(k));
  return (
    <div className="strip-legend" aria-hidden="true">
      {shown.map((k) => (
        <span key={k}>
          <svg width="22" height="12" viewBox="-11 -6 22 12" style={{ overflow: "visible" }}>
            <Hatch />
            <Capsule kind={k} w={18} h={10} />
          </svg>
          {KIND_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

export default function DayStrip({ doses, nowMinutes, label = "Today's doses on a 24-hour line" }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(720);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const x = (minute) => PAD_X + (minute / 1440) * (width - PAD_X * 2);
  const placed = lanesFor(doses, x);
  const laneCount = Math.max(1, ...placed.map((d) => d.lane + 1));
  const trackY = TOP + 10 + ((laneCount - 1) * LANE) / 2;
  const height = TOP + 20 + (laneCount - 1) * LANE + 30;
  const ticks = (width < 480 ? [0, 6, 12, 18, 24] : [0, 4, 8, 12, 16, 20, 24]).map((h) => h * 60);
  // No now-line on a day that is not today.
  const showNow = nowMinutes != null;
  const nowX = showNow ? x(nowMinutes) : 0;
  const nowAnchor = nowX > width - 90 ? "end" : "start";

  return (
    <div className="strip" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        <Hatch />
        {/* 2px track for the day, hour ticks under it */}
        <line x1={x(0)} x2={x(1440)} y1={trackY} y2={trackY} stroke="var(--border)" strokeWidth="2" />
        {ticks.map((t, i) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={trackY + 4} y2={trackY + 8} stroke="var(--control)" />
            <text
              x={x(t)}
              y={height - 6}
              fontSize="12"
              fill="var(--muted)"
              textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {fromMinutes(t === 1440 ? 0 : t)}
            </text>
          </g>
        ))}

        {/* Now: 1px line in the one hue, its time in ink */}
        {showNow && (
          <>
            <line x1={nowX} x2={nowX} y1={TOP - 8} y2={height - 24} stroke="var(--accent)" strokeWidth="1" />
            <text x={nowAnchor === "start" ? nowX + 6 : nowX - 6} y={TOP - 10} fontSize="12" fill="var(--text)" textAnchor={nowAnchor} style={{ fontVariantNumeric: "tabular-nums" }}>
              Now {fromMinutes(nowMinutes)}
            </text>
          </>
        )}

        {placed.map((d) => (
          <g key={d.id}>
            <title>{`${d.time} ${d.name}: ${KIND_LABEL[d.kind]}`}</title>
            <Capsule kind={d.kind} x={d.cx} y={TOP + 10 + d.lane * LANE} />
          </g>
        ))}
      </svg>
    </div>
  );
}
