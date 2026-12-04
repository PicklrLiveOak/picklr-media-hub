// Ideas → Map: every idea as a dot, colored by category and sized by impact,
// with lines for the connections. A small force layout pulls linked ideas and
// same-category ideas together so clusters show up on their own.
import { useMemo } from 'react';
import { ideaColor } from '../lib/constants';
import type { Idea, IdeaLink } from '../lib/types';

const W = 800, H = 560;

function layout(ideas: Idea[], links: IdeaLink[]) {
  const cats = [...new Set(ideas.map((i) => i.category ?? ''))];
  const idx = new Map(ideas.map((i, n) => [i.id, n]));
  // Start each category in its own slice of a circle (deterministic, no jumping between renders)
  const pos = ideas.map((i, n) => {
    const c = cats.indexOf(i.category ?? '');
    const a = (c / Math.max(cats.length, 1)) * Math.PI * 2 + (n % 7) * 0.18;
    const r = 140 + (n % 5) * 22;
    return { x: W / 2 + Math.cos(a) * r, y: H / 2 + Math.sin(a) * r * 0.75, vx: 0, vy: 0 };
  });
  const edges = links.map((l) => [idx.get(l.a_id), idx.get(l.b_id)]).filter(([a, b]) => a !== undefined && b !== undefined) as [number, number][];

  for (let step = 0; step < 260; step++) {
    const cool = 1 - step / 260;
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        const dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        const d2 = Math.max(dx * dx + dy * dy, 25);
        const same = ideas[i].category && ideas[i].category === ideas[j].category;
        const f = 1800 / d2 - (same ? 0.0009 * Math.sqrt(d2) : 0);
        const d = Math.sqrt(d2);
        pos[i].vx -= (dx / d) * f; pos[i].vy -= (dy / d) * f;
        pos[j].vx += (dx / d) * f; pos[j].vy += (dy / d) * f;
      }
    }
    for (const [a, b] of edges) {
      const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y;
      const d = Math.max(Math.hypot(dx, dy), 1);
      const f = (d - 95) * 0.03;
      pos[a].vx += (dx / d) * f; pos[a].vy += (dy / d) * f;
      pos[b].vx -= (dx / d) * f; pos[b].vy -= (dy / d) * f;
    }
    for (const p of pos) {
      p.vx += (W / 2 - p.x) * 0.004; p.vy += (H / 2 - p.y) * 0.006;
      p.x += Math.max(-12, Math.min(12, p.vx)) * cool; p.y += Math.max(-12, Math.min(12, p.vy)) * cool;
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
  // Fit into the frame
  const pad = 50;
  const xs = pos.map((p) => p.x), ys = pos.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min((W - pad * 2) / Math.max(x1 - x0, 1), (H - pad * 2) / Math.max(y1 - y0, 1), 1.6);
  const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  return { pts: pos.map((p) => ({ x: (p.x - x0) * s + ox, y: (p.y - y0) * s + oy })), edges };
}

export default function IdeaMap({ ideas, links, onOpen }: { ideas: Idea[]; links: IdeaLink[]; onOpen: (id: string) => void }) {
  const { pts, edges } = useMemo(() => layout(ideas, links), [ideas, links]);
  const linkFor = (a: number, b: number) => links.find((l) => (l.a_id === ideas[a].id && l.b_id === ideas[b].id) || (l.a_id === ideas[b].id && l.b_id === ideas[a].id));
  const connected = new Set(edges.flat());

  return (
    <div className="card overflow-hidden bg-[radial-gradient(circle,#E4DCCB_1px,transparent_1px)] [background-size:22px_22px]">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label="Map of ideas and their connections">
        {edges.map(([a, b]) => (
          <line key={`${a}-${b}`} x1={pts[a].x} y1={pts[a].y} x2={pts[b].x} y2={pts[b].y} stroke="#0B0B0C" strokeOpacity={0.22} strokeWidth={2}>
            <title>{`${ideas[a].title} ↔ ${ideas[b].title}${linkFor(a, b)?.reason ? `: ${linkFor(a, b)!.reason}` : ''}`}</title>
          </line>
        ))}
        {ideas.map((i, n) => {
          const r = 7 + (i.impact ?? 2) * 2.4;
          const label = i.title.length > 24 ? `${i.title.slice(0, 23)}…` : i.title;
          return (
            <g key={i.id} transform={`translate(${pts[n].x} ${pts[n].y})`} className="cursor-pointer" tabIndex={0} role="button"
              aria-label={i.title} onClick={() => onOpen(i.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(i.id); }}>
              <circle r={r + 4} fill={ideaColor(i.category)} opacity={i.priority === 'Now' ? 0.25 : 0} />
              <circle r={r} fill={ideaColor(i.category)} stroke="white" strokeWidth={2.5} opacity={connected.has(n) ? 1 : 0.8} />
              <text y={r + 14} textAnchor="middle" fontSize={12} fontWeight={600} fill="#0B0B0C"
                stroke="#F8F2E6" strokeWidth={4} paintOrder="stroke" style={{ fontFamily: 'Montserrat, system-ui, sans-serif' }}>{label}</text>
              <title>{i.title}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
