import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Folder,
  Undo2,
  Layers3,
  UserRound,
  Boxes,
} from "lucide-react";
import {
  UI,
  Change,
  Entry,
  api,
  project,
  progress,
  statusName,
  levels,
  bySource,
} from "./model";
import { nodeColor } from "./layout";

// A project's knowledge also includes concepts under its subprojects and topics.
function descendants(nodes: Entry[], root: string) {
  const children = new Map<string, string[]>();
  for (const n of nodes)
    for (const parent of n.parents) {
      const items = children.get(parent) ?? [];
      items.push(n.id);
      children.set(parent, items);
    }
  const ids = new Set<string>([root]);
  for (const id of ids)
    for (const child of children.get(id) ?? []) ids.add(child);
  ids.delete(root);
  return ids;
}

export function IndexView({ ui, projects }: { ui: UI; projects: boolean }) {
  const [status, set] = useState(-1);
  const [parent, scope] = useState("");
  const all = ui.data.nodes.filter((n) => project(n) === projects);
  const scopeIds = parent ? descendants(ui.data.nodes, parent) : undefined;
  const listing = all.filter(
    (n) =>
      (status < 0 || n.status === status) && (!scopeIds || scopeIds.has(n.id)),
  );
  return (
    <div className={"page " + (projects ? "" : "narrow")}>
      <div className="bar">
        <div>
          <h1>{projects ? "项目" : "知识库"}</h1>
          <small>
            {projects
              ? "共 " +
                all.length +
                " 个项目，含 " +
                all.filter((n) => n.parents.length).length +
                " 个子项目"
              : all.length +
                " 个概念　·　" +
                all.filter((x) => x.status === 2).length +
                " 个已掌握"}
          </small>
        </div>
        <div className="inline">
          <select value={parent} onChange={(e) => scope(e.target.value)}>
            <option value="">全部项目</option>
            {ui.data.nodes.filter(project).map((n) => (
              <option value={n.id} key={n.id}>
                {n.name}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => set(+e.target.value)}>
            <option value={-1}>全部状态</option>
            {(projects ? ["未开始", "进行中", "已完成"] : levels).map(
              (l, i) => (
                <option key={i} value={i}>
                  {l}
                </option>
              ),
            )}
          </select>
        </div>
      </div>
      {listing.length === 0 && (
        <div className="blank">
          <Layers3 />
          <p>没有符合条件的{projects ? "项目" : "概念"}</p>
        </div>
      )}
      {projects ? (
        <div className="cards">
          {listing.map((n) => {
            const { done, total } = progress(n);
            const color = nodeColor(n);
            return (
              <button key={n.id} className="card" onClick={() => ui.open(n.id)}>
                <span className="bar">
                  <span
                    className="folder"
                    style={{ color, backgroundColor: color + "12" }}
                  >
                    <Folder />
                  </span>
                  <ArrowUpRight />
                </span>
                <b>{n.name}</b>
                <small className="grow">{n.description || statusName(n)}</small>
                <div className="meter">
                  <div
                    style={{
                      width: (total ? (100 * done) / total : 0) + "%",
                      background: color,
                    }}
                  />
                </div>
                <div className="bar">
                  <small>
                    {done} / {total} 条记录
                  </small>
                  <small>
                    {
                      ui.data.sources.filter((s) => s.parents.includes(n.id))
                        .length
                    }{" "}
                    份资料
                  </small>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="sheet">
          {listing.map((n) => (
            <button className="line" key={n.id} onClick={() => ui.open(n.id)}>
              <i style={{ background: nodeColor(n) }} />
              <span className="grow">
                {n.name}{" "}
                <small>
                  {n.parents
                    .map((k) => ui.data.nodes.find((x) => x.id === k)?.name)
                    .join(" · ") || n.description}
                </small>
              </span>
              <small>
                {ui.data.sources.filter((s) => bySource(s, n.id)).length} 份资料
              </small>
              <span>{statusName(n)}</span>
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function Diff({ rev }: { rev: number }) {
  const [changes, load] = useState<string[]>();
  const [show, toggle] = useState(false);
  return (
    <>
      <button
        className="quiet"
        onClick={async () => {
          toggle(!show);
          if (!changes) {
            try {
              const delta = await api<Record<string, Entry>[]>("changes", {
                at: rev,
              });
              load(
                Object.entries(delta[0]).map(
                  ([id, n]) => n?.name || "已移除 " + id,
                ),
              );
            } catch {
              load(["暂时无法读取变更"]);
            }
          }
        }}
      >
        <ChevronDown />
        变更条目
      </button>
      {show && changes && (
        <small className="delta">{changes.join(" · ")}</small>
      )}
    </>
  );
}
export function Timeline({
  ui,
  items,
  older,
  travel,
  undo,
}: {
  ui: UI;
  items: Change[];
  older: () => void;
  travel: (rev: number) => void;
  undo: () => void;
}) {
  const [confirm, ask] = useState(-1);
  return (
    <div className="page narrow">
      <div className="bar">
        <div>
          <h1>时间线</h1>
          <small>选择一次修改，回看当时的知识图谱。</small>
        </div>
        <span className="pill">当前版本　#{items[0]?.revision ?? 0}</span>
      </div>
      <div className="sheet timeline">
        {!items.length && <p>还没有记录。创建项目后，修改会出现在这里。</p>}
        {items.map((h, i) => (
          <div className="line" key={h.revision}>
            <span className={"tile " + h.actor}>
              {h.actor === "mcp" ? (
                <Boxes />
              ) : h.actor === "import" ? (
                <Layers3 />
              ) : (
                <UserRound />
              )}
            </span>
            <div className="grow">
              <small>
                #{h.revision}　
                {h.actor === "mcp"
                  ? "Agent · MCP"
                  : h.actor === "import"
                    ? "原型导入"
                    : "桌面端"}
                　/　{new Date(h.time).toLocaleString("zh-CN")}
              </small>
              <b>{h.label}</b>
              <Diff rev={h.revision} />
            </div>
            {!i && h.actor !== "import" && ui.live && (
              <button
                disabled={ui.busy}
                onClick={() => {
                  if (confirm === h.revision) {
                    ask(-1);
                    undo();
                  } else ask(h.revision);
                }}
              >
                <Undo2 />
                {confirm === h.revision ? "确认撤销" : "撤销"}
              </button>
            )}
            <button onClick={() => travel(h.revision)}>
              查看图谱
              <ArrowRight />
            </button>
          </div>
        ))}
        {items.length > 0 && items[items.length - 1].revision > 1 && (
          <button className="dotted" onClick={older}>
            查看更早记录
          </button>
        )}
      </div>
    </div>
  );
}
