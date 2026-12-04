// Ideas → Map: ideas grouped into one cluster per category, each dot sized by
// impact, with lines for the connections. Hover (or focus) a dot to light up
// what it's linked to; drag to pan, scroll / pinch / buttons to zoom; tap a dot
// to open it. Labels show for "Now" ideas, then big-impact ideas and finally
// everything as you zoom in, so the map stays readable with 100+ ideas.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ideaColor } from '../lib/constants';
import type { Idea, IdeaLink } from '../lib/types';

type Pt = { x: number; y: number };
type Group = { name: string; color: string; cx: number; cy: number; r: number; count: number };
type Layout = { pts: Pt[]; edges: [number, number][]; groups: Group[]; bounds: { x0: number; y0: number; x1: number; y1: number } };

const NO_CAT = 'Uncategorized';
const PRIORITY_RANK: Record<string, number> = { Now: 0, Next: 1, Later: 2, Someday: 3 };
const radiusOf = (i: Idea) => 6 + (i.impact ?? 2) * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function layout(ideas: Idea[], links: IdeaLink[]): Layout {
  const idx = new Map(ideas.map((i, n) => [i.id, n]));
  const seen = new Set<string>();
  const edges = (links
    .map((l) => [idx.get(l.a_id), idx.get(l.b_id)])
    .filter(([a, b]) => a !== undefined && b !== undefined && a !== b) as [number, number][])
    .map(([a, b]) => (a < b ? [a, b] : [b, a]) as [number, number])
    .filter(([a, b]) => { const k = `${a}-${b}`; if (seen.has(k)) return false; seen.add(k); return true; });

  // One group per category, biggest first
  const byCat = new Map<string, number[]>();
  ideas.forEach((i, n) => {
    const c = i.category || NO_CAT;
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(n);
  });
  const cats = [...byCat.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  const pts: Pt[] = ideas.map(() => ({ x: 0, y: 0 }));
  const groups: Group[] = [];

  // Lay each cluster out around (0,0) first, then pack the clusters in rows.
  const local = cats.map(([name, members]) => {
    // Most important ideas in the middle: Now first, then higher impact
    const order = [...members].sort((a, b) =>
      (PRIORITY_RANK[ideas[a].priority ?? ''] ?? 4) - (PRIORITY_RANK[ideas[b].priority ?? ''] ?? 4) ||
      (ideas[b].impact ?? 0) - (ideas[a].impact ?? 0) || ideas[a].title.localeCompare(ideas[b].title));
    const p = new Map<number, Pt & { vx: number; vy: number }>();
    order.forEach((n, k) => {
      const d = 26 * Math.sqrt(k + 0.5); // sunflower spiral: even spacing, deterministic
      p.set(n, { x: Math.cos(k * GOLDEN) * d, y: Math.sin(k * GOLDEN) * d, vx: 0, vy: 0 });
    });
    const inside = edges.filter(([a, b]) => p.has(a) && p.has(b));
    const list = [...p.entries()];
    for (let step = 0; step < 180; step++) {
      const cool = 1 - step / 180;
      for (const [a, b] of inside) { // linked ideas sit near each other
        const A = p.get(a)!, B = p.get(b)!;
        const dx = B.x - A.x, dy = B.y - A.y, d = Math.max(Math.hypot(dx, dy), 1);
        const f = (d - 52) * 0.02;
        A.vx += (dx / d) * f; A.vy += (dy / d) * f; B.vx -= (dx / d) * f; B.vy -= (dy / d) * f;
      }
      for (let i = 0; i < list.length; i++) { // no overlaps, room for a short label
        for (let j = i + 1; j < list.length; j++) {
          const [na, A] = list[i], [nb, B] = list[j];
          const dx = B.x - A.x, dy = B.y - A.y, d = Math.max(Math.hypot(dx, dy), 0.1);
          const min = radiusOf(ideas[na]) + radiusOf(ideas[nb]) + 20;
          if (d < min) {
            const push = (min - d) / 2;
            A.x -= (dx / d) * push; A.y -= (dy / d) * push; B.x += (dx / d) * push; B.y += (dy / d) * push;
          }
        }
      }
      for (const [, P] of list) { // gentle pull to the cluster center
        P.vx -= P.x * 0.01; P.vy -= P.y * 0.01;
        P.x += Math.max(-6, Math.min(6, P.vx)) * cool; P.y += Math.max(-6, Math.min(6, P.vy)) * cool;
        P.vx *= 0.55; P.vy *= 0.55;
      }
    }
    let r = 30;
    for (const [n, P] of list) r = Math.max(r, Math.hypot(P.x, P.y) + radiusOf(ideas[n]) + 12);
    return { name, members, p, r };
  });

  // Pack clusters into rows, wide rather than tall
  const totalW = local.reduce((s, g) => s + g.r * 2 + 70, 0);
  const rowTarget = Math.max(560, totalW / Math.max(1, Math.round(Math.sqrt(local.length / 1.6))));
  let x = 0, y = 0, rowH = 0;
  const placed: { g: (typeof local)[number]; cx: number; cy: number }[] = [];
  let row: typeof placed = [];
  const flush = () => {
    for (const it of row) it.cy = y + rowH / 2;
    placed.push(...row); row = [];
    y += rowH + 60; x = 0; rowH = 0;
  };
  for (const g of local) {
    const w = g.r * 2;
    if (x > 0 && x + w > rowTarget) flush();
    row.push({ g, cx: x + g.r, cy: 0 });
    x += w + 70; rowH = Math.max(rowH, w + 28); // + room for the cluster title
  }
  if (row.length) flush();

  for (const { g, cx, cy } of placed) {
    const ccy = cy + 14;
    for (const [n, P] of g.p) pts[n] = { x: cx + P.x, y: ccy + P.y };
    groups.push({ name: g.name, color: g.name === NO_CAT ? '#A8A29E' : ideaColor(g.name), cx, cy: ccy, r: g.r, count: g.members.length });
  }

  const x0 = Math.min(...groups.map((g) => g.cx - g.r)) - 20, x1 = Math.max(...groups.map((g) => g.cx + g.r)) + 20;
  const y0 = Math.min(...groups.map((g) => g.cy - g.r)) - 40, y1 = Math.max(...groups.map((g) => g.cy + g.r)) + 30;
  return { pts, edges, groups, bounds: { x0, y0, x1, y1 } };
}

type View = { x: number; y: number; k: number }; // screen = (world - {x,y}) * k

export default function IdeaMap({ ideas, links, onOpen }: { ideas: Idea[]; links: IdeaLink[]; onOpen: (id: string) => void }) {
  const { pts, edges, groups, bounds } = useMemo(() => layout(ideas, links), [ideas, links]);
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 560 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [focus, setFocus] = useState<number | null>(null);
  const [allLabels, setAllLabels] = useState(false);
  const fitted = useRef<string>('');

  // Track the box size
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = () => {
    const bw = bounds.x1 - bounds.x0, bh = bounds.y1 - bounds.y0;
    const k = Math.min(size.w / bw, size.h / bh, 2);
    setView({ k, x: bounds.x0 - (size.w / k - bw) / 2, y: bounds.y0 - (size.h / k - bh) / 2 });
  };
  // Fit when the set of ideas or the box size changes (not on every re-render)
  const fitKey = `${ideas.length}:${groups.length}:${Math.round(size.w)}x${Math.round(size.h)}`;
  useEffect(() => { if (fitted.current !== fitKey) { fitted.current = fitKey; fit(); } }); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (factor: number, sx = size.w / 2, sy = size.h / 2) => setView((v) => {
    const k = Math.max(0.2, Math.min(5, v.k * factor));
    const wx = v.x + sx / v.k, wy = v.y + sy / v.k;
    return { k, x: wx - sx / k, y: wy - sy / k };
  });

  // Wheel zoom needs a non-passive listener to stop the page from scrolling
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Drag to pan, two fingers to pinch. A press that barely moves counts as a tap.
  const pointers = useRef(new Map<number, Pt>());
  const moved = useRef(0);
  const pinch = useRef<{ d: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = 0;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = wrap.current!.getBoundingClientRect();
      zoomAt(d / pinch.current.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      pinch.current.d = d; moved.current += 10;
      return;
    }
    const dx = cur.x - prev.x, dy = cur.y - prev.y;
    moved.current += Math.abs(dx) + Math.abs(dy);
    // Capture only once it's really a drag, so a plain tap still reaches the dot's click
    if (moved.current > 4 && !wrap.current!.hasPointerCapture(e.pointerId)) wrap.current!.setPointerCapture(e.pointerId);
    if (moved.current > 4) setView((v) => ({ ...v, x: v.x - dx / v.k, y: v.y - dy / v.k }));
  };
  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const neighbors = useMemo(() => {
    const m = new Map<number, Set<number>>();
    for (const [a, b] of edges) {
      if (!m.has(a)) m.set(a, new Set()); if (!m.has(b)) m.set(b, new Set());
      m.get(a)!.add(b); m.get(b)!.add(a);
    }
    return m;
  }, [edges]);
  const reasonFor = (a: number, b: number) => links.find((l) =>
    (l.a_id === ideas[a].id && l.b_id === ideas[b].id) || (l.a_id === ideas[b].id && l.b_id === ideas[a].id))?.reason;

  const near = focus === null ? null : new Set([focus, ...(neighbors.get(focus) ?? [])]);
  const showLabel = (n: number) => {
    const i = ideas[n];
    if (near) return near.has(n);
    return allLabels || view.k >= 1.6 || i.priority === 'Now' || (view.k >= 1.1 && (i.impact ?? 0) >= 5);
  };
  const sameGroup = (a: number, b: number) => (ideas[a].category || NO_CAT) === (ideas[b].category || NO_CAT);
  const fontPx = 12 / Math.max(view.k, 0.6); // keep labels readable when zoomed out

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 flex-wrap text-xs font-semibold">
        <button type="button" className="btn btn-ghost !px-2.5 !py-1" onClick={() => zoomAt(1.3)} aria-label="Zoom in">+</button>
        <button type="button" className="btn btn-ghost !px-2.5 !py-1" onClick={() => zoomAt(1 / 1.3)} aria-label="Zoom out">−</button>
        <button type="button" className="btn btn-ghost !px-2.5 !py-1" onClick={fit}>Fit</button>
        <label className="flex items-center gap-1.5 ml-1 text-stone-600 cursor-pointer">
          <input type="checkbox" checked={allLabels} onChange={(e) => setAllLabels(e.target.checked)} />All labels
        </label>
        <span className="ml-auto flex items-center gap-3 text-stone-500 font-normal">
          <span className="flex items-center gap-1"><svg width="16" height="16"><circle cx="8" cy="8" r="5" fill="#A8A29E" stroke="#2563EB" strokeWidth="2.5" /></svg>Now</span>
          <span className="flex items-center gap-1"><svg width="22" height="10"><line x1="1" y1="5" x2="21" y2="5" stroke="#0B0B0C" strokeOpacity=".35" strokeWidth="2" /></svg>linked</span>
        </span>
      </div>

      <div ref={wrap}
        className="card overflow-hidden relative touch-none select-none bg-[radial-gradient(circle,#E4DCCB_1px,transparent_1px)] [background-size:22px_22px] h-[min(72vh,700px)] min-h-[420px] cursor-grab active:cursor-grabbing"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <svg width={size.w} height={size.h} className="block" role="img" aria-label="Map of ideas grouped by category, with their connections">
          <g transform={`scale(${view.k}) translate(${-view.x} ${-view.y})`}>
            {/* Cluster backgrounds + titles */}
            {groups.map((g) => (
              <g key={g.name}>
                <circle cx={g.cx} cy={g.cy} r={g.r} fill={g.color} fillOpacity={near ? 0.03 : 0.07} stroke={g.color} strokeOpacity={0.25} strokeDasharray="4 6" />
                <text x={g.cx} y={g.cy - g.r - 8 / view.k} textAnchor="middle" fontSize={16 / view.k} fontWeight={800}
                  fill={g.color} stroke="#F8F2E6" strokeWidth={4 / view.k} paintOrder="stroke" style={{ fontFamily: 'Montserrat, system-ui, sans-serif' }}>
                  {g.name} · {g.count}
                </text>
              </g>
            ))}

            {/* Connections: inside a cluster straight, across clusters a soft curve */}
            {edges.map(([a, b]) => {
              const lit = near ? near.has(a) && near.has(b) && (a === focus || b === focus) : false;
              const A = pts[a], B = pts[b];
              const inGroup = sameGroup(a, b);
              const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
              const dx = B.x - A.x, dy = B.y - A.y;
              const bend = inGroup ? 0 : 0.18;
              const d = `M${A.x},${A.y} Q${mx - dy * bend},${my + dx * bend} ${B.x},${B.y}`;
              return (
                <path key={`${a}-${b}`} d={d} fill="none"
                  stroke={lit ? '#2563EB' : '#0B0B0C'}
                  strokeOpacity={near ? (lit ? 0.85 : 0.04) : inGroup ? 0.28 : 0.13}
                  strokeWidth={(lit ? 2.5 : 1.6) / Math.max(view.k, 0.7)}>
                  <title>{`${ideas[a].title} ↔ ${ideas[b].title}${reasonFor(a, b) ? `: ${reasonFor(a, b)}` : ''}`}</title>
                </path>
              );
            })}

            {/* Ideas */}
            {ideas.map((i, n) => {
              const r = radiusOf(i);
              const dim = near && !near.has(n);
              const label = i.title.length > 30 ? `${i.title.slice(0, 29)}…` : i.title;
              const color = i.category ? ideaColor(i.category) : '#A8A29E';
              return (
                <g key={i.id} transform={`translate(${pts[n].x} ${pts[n].y})`} className="cursor-pointer" tabIndex={0} role="button"
                  aria-label={`${i.title}${i.priority ? `, ${i.priority}` : ''}`} opacity={dim ? 0.18 : i.status === 'Done' || i.status === 'Parked' ? 0.5 : 1}
                  onPointerEnter={(e) => { if (e.pointerType === 'mouse') setFocus(n); }}
                  onPointerLeave={(e) => { if (e.pointerType === 'mouse') setFocus((f) => (f === n ? null : f)); }}
                  onFocus={() => setFocus(n)} onBlur={() => setFocus((f) => (f === n ? null : f))}
                  onClick={() => { if (moved.current <= 4) onOpen(i.id); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(i.id); } }}>
                  {i.priority === 'Now' && <circle r={r + 4} fill="none" stroke="#2563EB" strokeWidth={3} />}
                  <circle r={r} fill={color} stroke="white" strokeWidth={2} />
                  {showLabel(n) && (
                    <text y={r + fontPx + 2} textAnchor="middle" fontSize={fontPx} fontWeight={n === focus ? 800 : 600} fill="#0B0B0C"
                      stroke="#F8F2E6" strokeWidth={fontPx / 3} paintOrder="stroke" style={{ fontFamily: 'Montserrat, system-ui, sans-serif', pointerEvents: 'none' }}>
                      {n === focus ? i.title : label}
                    </text>
                  )}
                  <title>{`${i.title}${i.priority ? ` · ${i.priority}` : ''}${i.impact ? ` · impact ${i.impact}` : ''}${i.effort ? ` · effort ${i.effort}` : ''}`}</title>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
