import { useState, useLayoutEffect, useMemo, useRef } from "react";
import {
  ArrowLeft,
  Maximize,
  Minus,
  Pause,
  Play,
  Plus,
  MoveHorizontal,
} from "lucide-react";
import { Data, Entry, project, levels, colors } from "./model";
import { MapLayout, layout, hash, Vertex } from "./layout";
const TAU = Math.PI * 2;

function ProjectDisk({ p }: { p: Vertex }) {
  const { r, c, n, text } = p;
  const spokes = 12 + (hash(n.id) % 8);
  const size = Math.min(
    r * 0.43,
    (1.65 * r) /
      Array.from(text).reduce(
        (s, ch) => s + (ch.charCodeAt(0) > 255 ? 1 : 0.59),
        0,
      ),
  );
  const key = "glow_" + n.id;
  return (
    <>
      <defs>
        <radialGradient id={key} cx="35%" cy="24%" r="89%">
          <stop offset="0%" stopColor={c} stopOpacity=".75" />
          <stop offset=".68" stopColor={c} />
          <stop offset="1" stopColor={c} />
        </radialGradient>
      </defs>
      <circle r={r + 14} fill={c} opacity=".048" />
      <circle r={r + 7} stroke={c} opacity=".33" fill="none" strokeWidth=".8" />
      <circle
        r={r + 3}
        stroke={c}
        opacity=".48"
        fill="none"
        strokeWidth="1"
        strokeDasharray="1 4"
      />
      {Array.from({ length: spokes }, (_, i) => {
        const a = ((i + 0.07) * TAU) / spokes,
          t = Math.sin(i * 4.7 + hash(n.id)) * 0.5 + 0.5;
        const d = r + 6 + t * 10;
        return (
          <g
            key={i}
            transform={"rotate(" + (a * 360) / TAU + ")"}
            stroke={c}
            opacity=".65"
            strokeWidth=".75"
            fill={c}
          >
            <path
              d={"M " + (r + 2) + " 0 Q " + (d - 4) + " -1 " + d + " -2"}
              fill="none"
            />
            <circle cx={d} cy="-2" r={0.5 + t * 0.9} />
            {t > 0.47 && (
              <>
                <path d={"M " + (d - 6) + " 0l4 3"} />
                <circle cx={d - 2} cy="3" r=".7" />
              </>
            )}
          </g>
        );
      })}
      <circle r={r} fill="#fffff9" />
      <circle
        r={r}
        fill={"url(#" + key + ")"}
        stroke="white"
        strokeWidth="2.5"
      />
      <circle r={r - 5} stroke="white" fill="none" strokeOpacity=".27" />
      <text fill="white" fontWeight="680" y={size * 0.35} fontSize={size}>
        {text}
      </text>
    </>
  );
}

function ConceptDot({ p }: { p: Vertex }) {
  const { r, c, n } = p;
  return (
    <>
      <circle
        r={r + 2}
        fill="#fffef9"
        stroke={c}
        strokeWidth={r < 7 ? 1 : 1.4}
        strokeOpacity=".9"
      />
      {!n.status ? (
        <>
          <circle
            r={r * 0.64}
            stroke={c}
            fill="none"
            strokeDasharray="1.4 2.6"
          />
          <circle r={r * 0.23} fill={c} />
        </>
      ) : (
        <>
          <circle
            r={r * 0.7}
            fill="none"
            stroke={c}
            strokeWidth={r * 0.46}
            strokeDasharray={
              n.status === 1 ? r * 2.88 + " " + r * 4 : undefined
            }
            transform="rotate(-90)"
          />
          <circle r={r * 0.34} fill={c} />
        </>
      )}
      {p.level < 2 && (
        <text
          className="node-label"
          fontSize={p.level === 0 ? 17 : 13}
          y={p.above ? -r - 9 : r + 19}
        >
          {p.text}
        </text>
      )}
    </>
  );
}
type Motion = { x: number; y: number; r: number };
// Smooth acceleration and deceleration, independent of the display refresh rate.
function ease(elapsed: number, duration: number) {
  const t = Math.min(1, elapsed / duration);
  return t * t * (3 - 2 * t);
}

type Drag = {
  id: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  moved: boolean;
};
export function Graph({
  data,
  focus,
  open,
}: {
  data: Data;
  focus?: Entry;
  open: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null);
  const [size, resize] = useState([1120, 700]),
    [zoom, setZoom] = useState(1);
  const [paused, pause] = useState(
    () => matchMedia("(prefers-reduced-motion:reduce)").matches,
  );
  const [redraw, update] = useState(0);
  const [hover, highlight] = useState("");
  const previous = useRef<MapLayout>(new Map()),
    motion = useRef(new Map<string, Motion>()),
    camera = useRef<Motion | undefined>(undefined);
  const drag = useRef<Drag | undefined>(undefined),
    pan = useRef({ x: 0, y: 0 }),
    clock = useRef(0),
    stopped = useRef(paused);
  const [w, h] = size;
  useLayoutEffect(() => {
    const root = frame.current!;
    const observer = new ResizeObserver(() => {
      if (root.clientWidth && root.clientHeight)
        resize([root.clientWidth, root.clientHeight]);
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const points = useMemo(() => {
    const map = layout(data, focus, w, h, previous.current);
    return map;
  }, [data, focus, w, h]);
  const list = Array.from(points.values());
  const edges = list.flatMap((v) =>
    v.n.parents
      .filter((id) => points.has(id))
      .map((id) => ({ p: points.get(id)!, v })),
  );
  const nearby = new Set([
    hover,
    ...edges.flatMap(({ p, v }) =>
      p.n.id === hover ? [v.n.id] : v.n.id === hover ? [p.n.id] : [],
    ),
  ]);
  useLayoutEffect(() => {
    pan.current = { x: 0, y: 0 };
    setZoom(1);
    highlight("");
  }, [focus?.id]);
  useLayoutEffect(() => {
    stopped.current = paused;
  }, [paused]);
  useLayoutEffect(() => {
    const el = svg.current!;
    const old = motion.current;
    const origin = focus && old.get(focus.id);
    const view = camera.current ?? { x: w / 2, y: h / 2, r: zoom };
    camera.current = view;
    const startView = { ...view };
    const viewport = el.querySelector("#viewport")!;
    const bends = edges.map(({ p, v }) => hash(p.n.id + ":" + v.n.id) % 628);
    const groups = Array.from(el.querySelectorAll<SVGGElement>("[data-node]"));
    const lines = Array.from(
      el.querySelectorAll<SVGPathElement>("[data-edge]"),
    );
    const items = list.map((p, i) => {
      const parent = p.n.parents.map((k) => old.get(k)).find(Boolean);
      const from = old.get(p.n.id) || parent || origin;
      const m = from
        ? { x: from.x, y: from.y, r: old.has(p.n.id) ? from.r : 0.2 }
        : { x: p.x, y: p.y, r: old.size ? 0.2 : p.r };
      return {
        p, g: groups[i], m, start: { ...m },
        phase: (hash(p.n.id) % 535) * 0.1,
      };
    });
    const coords = new Map(items.map(({ p, m }) => [p.n.id, m]));
    motion.current = coords;
    previous.current = points;
    let raf = 0,
      last = performance.now(),
      born = last;
    let elapsed = 0;
    function animate(now: number) {
      const dt = Math.max(0, Math.min(60, now - last));
      last = now;
      if (!stopped.current) clock.current += dt;
      const t = clock.current * 0.00059;
      const active = drag.current;
      const blend = stopped.current ? 1 : 1 - Math.exp(-dt * 0.011);
      const local = active?.id ? points.get(active.id) : null;
      // Avoid skipping the whole transition after an expensive frame.
      elapsed = active?.moved || stopped.current ? 480 : elapsed + Math.min(dt, 40);
      const travel = ease(elapsed, 480);
      const zoomBlend = ease(elapsed, 260);
      view.x = startView.x + (w / 2 + pan.current.x - startView.x) * travel;
      view.y = startView.y + (h / 2 + pan.current.y - startView.y) * travel;
      view.r = startView.r + (zoom - startView.r) * zoomBlend;
      for (const { p, m, g, start, phase } of items) {
        let x = p.x + Math.sin(t + phase) * (p.level + 1) * 1.42,
          y = p.y + Math.sin(t * 0.82 + phase * 0.67) * (p.level + 1) * 1.13;
        if (local && local !== p) {
          const dx = x - local.x,
            dy = y - local.y,
            dist = Math.hypot(dx, dy) || 1;
          const bump = Math.max(0, p.r + local.r + 37 - dist);
          x += (dx * bump) / dist;
          y += (dy * bump) / dist;
        }
        if (travel < 1) {
          m.x = start.x + (x - start.x) * travel;
          m.y = start.y + (y - start.y) * travel;
          m.r = start.r + (p.r - start.r) * travel;
        } else {
          const k = local === p ? 1 : blend;
          m.x += (x - m.x) * k;
          m.y += (y - m.y) * k;
          m.r += (p.r - m.r) * k;
        }
        const scale = (m.r / p.r) * (1 + Math.sin(t * 1.5 + phase) * 0.012);
        g.setAttribute(
          "transform",
          "translate(" + m.x + "," + m.y + ") scale(" + scale + ")",
        );
      }
      edges.forEach(({ p, v }, i) => {
        const a = coords.get(p.n.id)!,
          b = coords.get(v.n.id)!;
        const dx = b.x - a.x,
          dy = b.y - a.y;
        const phase = bends[i] / 100;
        const bend = 0.062 * Math.sin(phase) + 0.018 * Math.sin(t + phase);
        lines[i].setAttribute(
          "d",
          "M " +
            a.x +
            " " +
            a.y +
            " Q " +
            ((a.x + b.x) / 2 - dy * bend) +
            " " +
            ((a.y + b.y) / 2 + dx * bend) +
            " " +
            b.x +
            " " +
            b.y,
        );
      });
      viewport.setAttribute(
        "transform",
        "translate(" + view.x + " " + view.y + ") scale(" + view.r + ")",
      );
      if (!stopped.current || active || now - born < 120 || dt === 0)
        raf = requestAnimationFrame(animate);
    }
    animate(born);
    return () => cancelAnimationFrame(raf);
  }, [points, zoom, paused, redraw]);
  function changeZoom(z: number) {
    setZoom(Math.min(3, Math.max(0.55, z)));
  }
  function down(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const id =
      (e.target as Element).closest("[data-node]")?.getAttribute("data-node") ||
      "";
    const p = motion.current.get(id) || pan.current;
    drag.current = {
      id,
      x: e.clientX,
      y: e.clientY,
      dx: p.x,
      dy: p.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const x = e.clientX - d.x,
      y = e.clientY - d.y;
    if (!d.moved && Math.hypot(x, y) < 4) return;
    d.moved = true;
    const p = points.get(d.id) || pan.current;
    p.x = d.dx + x / (d.id ? zoom : 1);
    p.y = d.dy + y / (d.id ? zoom : 1);
    if (paused) update((v) => v + 1);
  }
  function up() {
    if (paused) update((v) => v + 1);
    const d = drag.current;
    drag.current = undefined;
    if (d?.id && !d.moved) open(d.id);
  }
  return (
    <div className="map" ref={frame}>
      <svg
        ref={svg}
        className="atlas"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (drag.current = undefined)}
        onWheel={(e) => changeZoom(zoom * Math.exp(-e.deltaY * 0.0014))}
      >
        <g id="viewport">
          {edges.map(({ p, v }) => (
            <path
              key={p.n.id + "-" + v.n.id}
              data-edge=""
              stroke={project(p.n) ? p.c : v.c}
              strokeWidth={v.level > 1 ? 1.05 : 1.65}
              opacity={
                hover
                  ? hover === v.n.id || hover === p.n.id
                    ? 1
                    : 0.11
                  : v.level === 2
                    ? 0.43
                    : 0.38
              }
              fill="none"
            />
          ))}
          {list.map((p) => (
            <g
              key={p.n.id}
              data-node={p.n.id}
              role="button"
              aria-label={p.n.name}
              tabIndex={0}
              onClick={(e) => {
                if (e.detail === 0) open(p.n.id);
              }}
              opacity={!hover || nearby.has(p.n.id) ? 1 : 0.48}
              onMouseEnter={() => {
                if (!drag.current) highlight(p.n.id);
              }}
              onMouseLeave={() => highlight("")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open(p.n.id);
                }
              }}
            >
              <title>{p.n.name}</title>
              <circle
                r={p.r + 10}
                fill={p.c}
                fillOpacity={hover === p.n.id ? 0.12 : 0}
              />
              {project(p.n) ? <ProjectDisk p={p} /> : <ConceptDot p={p} />}
              {hover === p.n.id && p.level === 2 && (
                <text className="node-label" y={23} fontSize={13}>
                  {p.n.name}
                </text>
              )}
            </g>
          ))}
        </g>
      </svg>
      <div className="map-corner">
        {focus ? (
          <button onClick={() => open("")}>
            <ArrowLeft />
            返回全局
          </button>
        ) : (
          <span>
            {data.nodes.filter(project).length} 个项目　 /　
            {data.nodes.filter((n) => !project(n)).length} 个概念
          </span>
        )}
      </div>
      <div className="map-bottom">
        {!focus && (
          <div className="legend">
            {levels.map((l, i) => (
              <span key={l}>
                <i style={{ background: colors[i] }} />
                {l}
              </span>
            ))}
          </div>
        )}
        <div className="mapbar">
          <button aria-label="缩小" onClick={() => changeZoom(zoom - 0.15)}>
            <Minus />
          </button>
          <button onClick={() => changeZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label="放大" onClick={() => changeZoom(zoom + 0.15)}>
            <Plus />
          </button>
          <button
            aria-label="重置视图"
            onClick={() => {
              pan.current = { x: 0, y: 0 };
              changeZoom(1);
              resize([...size]);
            }}
          >
            <Maximize />
          </button>
          <button
            aria-label={paused ? "继续动画" : "暂停动画"}
            onClick={() => pause(!paused)}
          >
            {paused ? <Play /> : <Pause />}
          </button>
        </div>
        {!focus && (
          <span className="drag-tip">
            <MoveHorizontal />
            拖动节点 · 滚轮缩放
          </span>
        )}
      </div>
    </div>
  );
}
