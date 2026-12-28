import { Data, Entry, project, colors, progress, shortName } from "./model";
const palette = [
  "#267c77",
  "#b36731",
  "#5a6faa",
  "#965997",
  "#96543e",
  "#367aca",
];
const clamp = (v: number, low: number, high: number) =>
  Math.max(low, Math.min(v, high));
export function hash(s: string) {
  let n = 0;
  for (const c of s) n = (31 * n + c.charCodeAt(0)) >>> 0;
  return n;
}
export const nodeColor = (n: Entry) =>
  project(n)
    ? /^#[0-9a-f]{6}$/i.test(n.color)
      ? n.color
      : palette[hash(n.id) % palette.length]
    : colors[n.status];
export type Point = { x: number; y: number };
export type Vertex = Point & {
  n: Entry;
  r: number;
  c: string;
  level: number;
  text: string;
  above: boolean;
};
export type MapLayout = Map<string, Vertex>;
const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const width = (s: string) =>
  Array.from(s).reduce((v, c) => v + (c.charCodeAt(0) > 255 ? 13 : 7.6), 0);
function caption(v: Vertex) {
  return v.level < 2 && !project(v.n) ? width(v.text) / 2 : 0;
}
function metrics(data: Data) {
  const activity = new Map<string, number>();
  for (const s of data.sources) {
    for (const id of s.parents)
      activity.set(id, (activity.get(id) || 0) + s.material.count);
    for (const link of s.material.links)
      if (link.accepted)
        activity.set(link.concept, (activity.get(link.concept) || 0) + 1);
  }
  const rows = data.nodes.map((n) => [
    activity.get(n.id) || 0,
    n.records.filter((r) => r.kind !== "activity").length + progress(n).done,
    n.wiki.length / 180,
    Math.max(0, n.parents.length - 1),
  ]);
  const weights = [0.3, 0.35, 0.22, 0.13];
  const maxima = weights.map((_, i) =>
    Math.log1p(Math.max(1, ...rows.map((r) => r[i]))),
  );
  return new Map(
    data.nodes.map((n, i) => [
      n.id,
      weights.reduce(
        (sum, w, j) => sum + (w * Math.log1p(rows[i][j])) / maxima[j],
        0,
      ),
    ]),
  );
}
export function layout(
  data: Data,
  focus: Entry | undefined,
  w: number,
  h: number,
  prev?: MapLayout,
): MapLayout {
  const { nodes } = data,
    points: MapLayout = new Map();
  const scores = metrics(data);
  const score = (n: Entry) => scores.get(n.id) || 0;
  const roots = focus ? [focus] : nodes.filter((n) => !n.parents.length);
  const scale = clamp(Math.min(w / 1270, h / 740), 0.74, 1.27);
  const pad = focus ? 72 : 84;
  const W = w / 2 - pad,
    H = h / 2 - pad;
  function add(n: Entry, x: number, y: number, level: number) {
    const r = project(n)
      ? focus === n
        ? 57
        : level === 0
          ? 36 + score(n) * 17
          : 29 + score(n) * 9
      : level === 2
        ? 5
        : level === 0
          ? 28
          : focus
            ? 15
            : 10 + score(n) * 9;
    let text = project(n) ? shortName(n.name) : n.name;
    while (width(text) > (project(n) ? r * 1.85 : 120) && text.length > 3)
      text = text.slice(0, -2) + "…";
    const v = {
      x,
      y,
      level,
      n,
      r: r * scale,
      c: nodeColor(n),
      above: false,
      text,
    };
    points.set(n.id, v);
    return v;
  }
  const density = roots.length;
  const marginX = Math.max(48, W - 70 * scale),
    marginY = Math.max(42, H - 40 * scale);
  // Preserve imported spatial anchors. Place unpositioned projects in open areas.
  for (const n of roots) {
    if (focus || density === 1) add(n, 0, 0, 0);
    else if (n.position)
      add(
        n,
        (n.position[0] / 450) * marginX,
        ((n.position[1] - 25) / 222) * marginY,
        0,
      );
  }
  for (const n of roots)
    if (!points.has(n.id)) {
      let target = { x: 0, y: 0 },
        best = -Infinity;
      for (let i = 0; i < 150; i++) {
        const a = i * 2.399,
          rad = Math.sqrt(i / 150);
        const p = {
          x: marginX * Math.cos(a) * rad,
          y: marginY * Math.sin(a) * rad,
        };
        const value =
          Math.min(
            ...Array.from(points.values(), (v) => length(p, v)),
            Math.min(w, h) * 0.6,
          ) -
          rad * 38;
        if (value > best) {
          best = value;
          target = p;
        }
      }
      add(n, target.x, target.y, 0);
    }
  function inherited(id: string) {
    if (!focus) return;
    const p = prev?.get(id),
      origin = prev?.get(focus.id);
    if (p && origin) return Math.atan2(p.y - origin.y, p.x - origin.x);
  }
  const children = new Map<string, Entry[]>();
  for (const n of nodes)
    for (const id of n.parents) {
      if (!children.has(id)) children.set(id, []);
      children.get(id)!.push(n);
    }
  const radius = focus
    ? Math.max(110, Math.min(w * 0.31, h * 0.34))
    : scale * 133;
  if (focus) {
    focus.parents
      .map((id) => nodes.find((n) => n.id === id)!)
      .filter(Boolean)
      .forEach((n, i, parents) => {
        const a =
          inherited(n.id) ??
          -Math.PI / 2 + (i - (parents.length - 1) / 2) * 1.1;
        add(n, Math.cos(a) * radius, Math.sin(a) * radius, 1);
      });
  }
  let layer = roots;
  const maxDepth = focus?.parents.length ? 1 : 2;
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next = new Set<Entry>();
    for (const parent of layer) {
      const cap = focus
        ? depth === 1
          ? 22
          : 5
        : depth === 1
          ? 6
          : density > 14
            ? 0
            : 3;
      const list = (children.get(parent.id) || []).sort(
        (a, b) => score(b) - score(a),
      );
      for (const child of list.slice(0, cap))
        if (!points.has(child.id)) next.add(child);
    }
    const ordered = [...next].sort(
      (a, b) => b.parents.length - a.parents.length,
    );
    for (const n of ordered) {
      const ps = n.parents
        .map((id) => points.get(id))
        .filter((p): p is Vertex => !!p);
      const p = ps[0];
      if (ps.length > 1 && !focus) {
        const x = ps.reduce((s, v) => s + v.x, 0) / ps.length,
          y = ps.reduce((s, v) => s + v.y, 0) / ps.length;
        const side = length(p, { x, y }) || 1;
        const old = [...points.values()].find(
          (v) =>
            v.n.parents.includes(ps[0].n.id) &&
            v.n.parents.includes(ps[1].n.id),
        );
        const offset = (old ? -1 : 1) * Math.min(53, side * 0.45);
        add(
          n,
          x + ((p.y - y) * offset) / side,
          y - ((p.x - x) * offset) / side,
          depth,
        );
        continue;
      }
      const base = depth === 1 ? inherited(n.id) : undefined;
      const parent = p.n.parents.map((k) => points.get(k)).find(Boolean);
      const ideal = parent
        ? Math.atan2(p.y - parent.y, p.x - parent.x)
        : (hash(n.id) % 271) * 0.15;
      let best = -Infinity;
      let pick = { x: p.x, y: p.y };
      const r = depth === 1 ? radius : (focus ? 83 : 56) * scale;
      for (let i = 0; i < 40; i++) {
        const a =
          base === undefined
            ? ideal + i * 2.39996
            : base + (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 0.048;
        const d = r * (0.94 + ((hash(n.id) + i * 5) % 12) * 0.011);
        const target = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
        const wall =
          Math.max(0, Math.abs(target.x) - W - 25) +
          Math.max(0, Math.abs(target.y) - H - 5);
        let space = depth === 2 ? 52 : 162;
        for (const v of points.values()) {
          if (v === p) continue;
          space = Math.min(space, length(target, v) - v.r);
        }
        const cost =
          space -
          wall * 2 +
          (parent ? Math.cos(a - ideal) * 18 : 0) -
          (base === undefined ? 0 : Math.abs(a - base) * 99);
        if (cost > best) {
          best = cost;
          pick = target;
        }
        if (base !== undefined && i >= 22) break;
      }
      add(n, pick.x, pick.y, depth);
    }
    layer = ordered;
  }
  const a = [...points.values()];
  // Keep captions on a fixed side. Label boxes participate in collision resolution.
  for (const v of a) {
    if (!caption(v)) continue;
    const nearby = a.filter(
      (p) =>
        p !== v &&
        Math.abs(p.x - v.x) < caption(v) + p.r + 5 &&
        Math.abs(p.y - v.y) < v.r + p.r + 33,
    );
    v.above =
      nearby.filter((other) => other.y > v.y).length >
      nearby.filter((other) => other.y < v.y).length;
  }
  for (let iter = 0; iter < 52; iter++) {
    for (let i = 0; i < a.length; i++) {
      const v = a[i],
        vr = v.r + (project(v.n) ? 13 : 4),
        vw = caption(v),
        vy = v.y + (v.above ? -1 : 1) * (v.r + 14);
      for (let j = 0; j < a.length; j++) {
        const b = a[j];
        if (v === b) continue;
        const dx = v.x - b.x || 0.1,
          dy = v.y - b.y || 0.1,
          d = Math.hypot(dx, dy);
        const overlap = vr + b.r + (project(b.n) ? 21 : 9) - d;
        if (overlap > 0) {
          const step = ((v.level === 0 ? 0.09 : 0.44) * overlap) / d;
          v.x += dx * step;
          v.y += dy * step;
        }
        if (vw && Math.abs(dx) < vw + b.r + 7) {
          const delta = b.y - vy,
            need = b.r + 15 - Math.abs(delta);
          if (need > 0) {
            const shift = Math.sign(delta || 1) * need * 0.35;
            b.y += shift;
            v.y -= shift * 0.8;
          }
          if (caption(b) && Math.abs(dx) < vw + caption(b) + 10) {
            const gap = vy - b.y - (b.above ? -1 : 1) * (b.r + 14);
            if (Math.abs(gap) < 22)
              v.y += Math.sign(gap || 1) * (22 - Math.abs(gap)) * 0.43;
          }
        }
      }
      // Repel a leaf and its label from unrelated edges.
      if (iter < 22 && v.level !== 0)
        for (const id of v.n.parents) {
          const origin = points.get(id);
          if (!origin) continue;
          const dx = v.x - origin.x,
            dy = v.y - origin.y,
            d2 = dx * dx + dy * dy || 1;
          for (const b of a) {
            if (b === v || b === origin) continue;
            const u = ((b.x - origin.x) * dx + (b.y - origin.y) * dy) / d2;
            if (u < 0.08 || u > 0.92) continue;
            const ex = b.x - origin.x - u * dx,
              ey = b.y - origin.y - u * dy;
            const dist = Math.hypot(ex, ey) || 0.2,
              need = b.r + 11 - dist;
            if (need > 0) {
              const s = (0.22 * need) / dist;
              v.x -= s * ex;
              v.y -= s * ey;
              if (b.level > 0) {
                b.x += s * ex;
                b.y += s * ey;
              }
            }
          }
        }
      v.x = clamp(
        v.x,
        -w / 2 + Math.max(vr, vw) + 14,
        w / 2 - Math.max(vr, vw) - 14,
      );
      v.y = clamp(v.y, -h / 2 + vr + 39, h / 2 - vr - 54);
    }
  }
  return points;
}
