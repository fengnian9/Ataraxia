import { useState } from "react";
import {
  X,
  Plus,
  ChevronRight,
  Copy,
  Code2,
  Link2,
  PencilLine,
  Trash2,
  Maximize2,
  Minimize2,
  Check,
  Upload,
  BookOpen,
} from "lucide-react";
import {
  UI,
  Entry,
  Row,
  recordNames,
  project,
  statusName,
  progress,
  colors,
  states,
  bySource,
  date,
  Operation,
} from "./model";
import { Dialog, Wiki, TextDialog } from "./dialog";
import { Resource } from "./Library";
import { nodeColor } from "./layout";

const refTypes: Record<string, string> = {
  website: "网页",
  document: "文档",
  codebase: "代码库",
  video: "视频",
  other: "其他",
};

const taskSources = (row?: Row) =>
  // Historical revisions can still contain numeric prototype links.
  row?.source_ids ?? row?.sources?.map((id) => "doc-" + id) ?? [];
type Prompt = {
  action: "group" | "item" | "field" | "record" | "reference";
  group?: number;
  row?: number;
};
function Form({
  ui,
  node,
  spec,
  close,
}: {
  ui: UI;
  node: Entry;
  spec: Prompt;
  close: () => void;
}) {
  const [base] = useState(ui.data.revision);
  const { group, row, action } = spec;
  const g = group == null ? undefined : node.groups[group],
    r = row == null ? undefined : g?.rows[row];
  const [name, title] = useState(
    action === "group" ? g?.title || "" : r?.name || "",
  );
  const [notes, write] = useState(r?.notes || "");
  const [extra, setExtra] = useState("");
  const sources = ui.data.sources.filter((s) => s.parents.includes(node.id));
  const [linked, toggle] = useState(() =>
    taskSources(r).filter((id) => sources.some((s) => s.id === id)),
  );
  const [values, assign] = useState(r?.values || []);
  const [status, setStatus] = useState(r?.status || 0);
  const [itemKind, setItemKind] = useState<string>(r?.kind ?? "");
  const [kind, pick] = useState(
    action === "reference" ? "website" : action === "field" ? "text" : "handoff",
  );
  const [confirm, ask] = useState(false);
  const header = {
    group: g ? "编辑集合" : "新建集合",
    item: r ? "编辑记录" : "添加记录",
    field: "添加字段",
    record: "记录进展",
    reference: "添加引用",
  }[action];
  async function finish(remove = false) {
    const op: Operation = {
      ...spec,
      gid: g?.gid,
      rid: r?.rid,
      id: node.id,
      action: remove ? "delete_" + action : action,
    };
    if (!remove)
      switch (action) {
        case "item":
          Object.assign(op, {
            name,
            ...(itemKind ? { kind: itemKind } : {}),
            status,
            notes,
            source_ids: linked,
            values: g?.fields.map((_, i) => values[i] || ""),
          });
          break;
        case "field":
          Object.assign(op, { title: name, kind });
          break;
        case "group":
          op.title = name;
          break;
        case "record":
          Object.assign(op, { kind, summary: notes, next: extra });
          break;
        case "reference":
          Object.assign(op, { title: name, uri: extra, kind });
          break;
      }
    if (
      await ui.save(
        (remove ? "删除 " + name : header) + " · " + node.name,
        [op],
        base,
      )
    )
      close();
  }
  return (
    <Dialog title={header} close={close}>
      <div className="form">
        {action !== "record" && (
          <label>
            名称
            <input
              autoFocus
              value={name}
              placeholder={action === "reference" ? "例如课程官网" : undefined}
              onChange={(e) => title(e.target.value)}
            />
          </label>
        )}
        {action === "item" && (
          <>
            <label>
              记录类型
              <select value={itemKind} onChange={(e) => setItemKind(e.target.value)}>
                {!r?.kind && <option value="">根据集合和名称识别</option>}
                <option value="lecture">课程讲次</option>
                <option value="task">普通任务</option>
              </select>
            </label>
            <label>
              状态
              <select
                value={status}
                onChange={(e) => setStatus(+e.target.value)}
              >
                {states.map((v, i) => (
                  <option key={v} value={i}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {g?.fields.map((f, i) => (
              <label key={i}>
                {f.title}
                <input
                  type={f.type}
                  value={values[i] ?? ""}
                  onChange={(e) => {
                    const updated = [...values];
                    updated[i] = e.target.value;
                    assign(updated);
                  }}
                />
              </label>
            ))}
            {sources.length > 0 && (
              <details>
                <summary>关联资料 · {linked.length}</summary>
                <div className="options">
                  {sources.map((s) => (
                    <label key={s.id}>
                      <input
                        type="checkbox"
                        checked={linked.includes(s.id)}
                        onChange={(e) =>
                          toggle(
                            e.target.checked
                              ? [...linked, s.id]
                              : linked.filter((k) => k !== s.id),
                          )
                        }
                      />
                      {s.name}
                    </label>
                  ))}
                </div>
              </details>
            )}
            <label>
              备注
              <textarea value={notes} onChange={(e) => write(e.target.value)} />
            </label>
          </>
        )}
        {action === "field" && (
          <label>
            字段类型
            <select value={kind} onChange={(e) => pick(e.target.value)}>
              <option value="text">文本</option>
              <option value="date">日期</option>
              <option value="number">数字</option>
            </select>
          </label>
        )}
        {action === "record" && (
          <>
            <label>
              记录类型
              <select value={kind} onChange={(e) => pick(e.target.value)}>
                {["handoff", "decision", "worklog"].map((s) => (
                  <option key={s} value={s}>
                    {recordNames[s]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              内容
              <textarea
                autoFocus
                value={notes}
                placeholder="已经做了什么，为什么这样决定？"
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <label>
              下一步
              <input
                placeholder="留给下次继续，选填"
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
              />
            </label>
          </>
        )}
        {action === "reference" && (
          <>
            <label>
              引用类型
              <select value={kind} onChange={(e) => pick(e.target.value)}>
                {Object.entries(refTypes).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              网址或本地路径
              <input value={extra} onChange={(e) => setExtra(e.target.value)} />
              <small>只保存地址。要检索正文，请使用「导入资料」。</small>
            </label>
          </>
        )}
      </div>
      <div className="actions">
        {((action === "group" && g) || r) && (
          <button
            className="danger"
            onClick={() => (confirm ? finish(true) : ask(true))}
          >
            <Trash2 />
            {confirm
              ? "确定删除" + (action === "group" ? "整个集合" : "记录")
              : "删除"}
          </button>
        )}
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            ui.busy ||
            !(action === "record" ? notes : name).trim() ||
            (action === "reference" && !extra.trim())
          }
          onClick={() => finish()}
        >
          <Check />
          保存
        </button>
      </div>
    </Dialog>
  );
}

export function Workspace({
  ui,
  n,
  wide,
  expand,
}: {
  ui: UI;
  n: Entry;
  wide: boolean;
  expand: (v: boolean) => void;
}) {
  const [tab, select] = useState("概览");
  const [handover, preview] = useState(false);
  const [spec, ask] = useState<Prompt>();
  const [confirm, remove] = useState("");
  const { nodes, sources } = ui.data;
  const docs = sources.filter((s) => bySource(s, n.id));
  const pending = ui.data.pending?.filter((gap) => gap.project === n.id) ?? [];
  const children = nodes.filter((x) => x.parents.includes(n.id));
  const parents = nodes.filter((x) => n.parents.includes(x.id));
  const { done, total } = progress(n);
  const groups = project(n);
  const tabs = groups
    ? ["概览", "集合", "资料", "记录"]
    : ["概览", "资料", "记录"];
  const active = tab === "概览";
  function related(label: string, entries: Entry[]) {
    return (
      entries.length > 0 && (
        <section>
          <h4>
            {label} · {entries.length}
          </h4>
          {entries.map((item) => (
            <button
              className="line"
              key={item.id}
              onClick={() => ui.open(item.id)}
            >
              <i style={{ background: nodeColor(item) }} />
              {item.name}
              <small className="push">{statusName(item)}</small>
              <ChevronRight />
            </button>
          ))}
        </section>
      )
    );
  }
  const last =
    [...n.records].reverse().find((r) => r.kind !== "activity") ??
    n.records.at(-1);
  const handoff = [...n.records].reverse().find((r) => r.kind === "handoff");
  const current = handoff || last;
  const todo = n.groups
    .flatMap((g, group) => g.rows.map((r, row) => ({ r, row, group })))
    .filter((x) => x.r.status !== 2);
  function task(r: Row, group: number, row: number) {
    return (
      <div key={group + "-" + row} className="task">
        <button
          className={"tick status" + r.status}
          disabled={!ui.live || ui.busy}
          aria-label={(r.status === 2 ? "重新打开 " : "完成 ") + r.name}
          onClick={() =>
            ui.save((r.status === 2 ? "重开" : "完成") + " · " + r.name, [
              {
                action: "item",
                id: n.id,
                group,
                gid: n.groups[group].gid,
                row,
                rid: r.rid,
                status: r.status === 2 ? 0 : 2,
              },
            ])
          }
        >
          {r.status === 2 && <Check />}
        </button>
        <button
          className="line grow"
          disabled={!ui.live}
          onClick={() => ask({ action: "item", group, row })}
        >
          <span className="grow">
            {r.name}
            {r.values.length > 0 && (
              <small>
                {r.values
                  .map((v, i) =>
                    v ? n.groups[group].fields[i]?.title + " " + v : "",
                  )
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            )}
            {r.notes && tab === "集合" && (
              <small className="cut">{r.notes}</small>
            )}
          </span>
          <small>{active ? n.groups[group].title : states[r.status]}</small>
        </button>
        {docs
          .filter((s) => taskSources(r).includes(s.id))
          .map((s) => (
            <button
              className="icon"
              title={"阅读 " + s.name}
              key={s.id}
              onClick={() => ui.read(s.id)}
            >
              <BookOpen />
            </button>
          ))}
      </div>
    );
  }
  return (
    <aside className={"workspace " + (wide ? "expanded" : "")}>
      {handover && <Handoff ui={ui} node={n} close={() => preview(false)} />}
      <div className="bar pane-head">
        <span className="eyebrow">
          <i style={{ background: nodeColor(n) }} />
          {groups ? "项目" : "概念"}
        </span>
        <div className="inline">
          {ui.live && (
            <button onClick={() => ui.edit(n.kind, n)}>
              <PencilLine />
              编辑
            </button>
          )}
          <button
            className="icon"
            title={wide ? "收起" : "展开工作区"}
            onClick={() => expand(!wide)}
          >
            {wide ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button className="icon" title="关闭" onClick={() => ui.open("")}>
            <X />
          </button>
        </div>
      </div>
      <div className="pane-title">
        <h2>{n.name}</h2>
        <span className="pill">
          <i style={{ background: groups ? nodeColor(n) : colors[n.status] }} />
          {statusName(n)}
        </span>
      </div>
      {n.description && <div className="desc">{n.description}</div>}
      {n.aliases.length > 0 && <small>{n.aliases.join(" · ")}</small>}
      <div className="tabs">
        {tabs.map((s) => (
          <button
            key={s}
            className={tab === s ? "selected" : ""}
            onClick={() => select(s)}
          >
            {s}
            {s === "资料" && docs.length > 0 ? " " + docs.length : ""}
          </button>
        ))}
      </div>
      <div className="pane-body" key={tab}>
        {active && (
          <>
            {current && (
              <div className="callout">
                <small>
                  {[
                    recordNames[current.kind] || "工作记录",
                    date(current.created),
                  ]
                    .filter(Boolean)
                    .join("　·　")}
                </small>
                <p>{current.summary}</p>
                {current.next && (
                  <p className="next-step">下一步　{current.next}</p>
                )}
              </div>
            )}
            {groups && (
              <section>
                <div className="bar">
                  <h4>完成进度</h4>
                  <button className="quiet" onClick={() => select("集合")}>
                    {done} / {total} 条记录
                    <ChevronRight />
                  </button>
                </div>
                {total > 0 && (
                  <div className="meter">
                    <div style={{ width: (done * 100) / total + "%" }} />
                  </div>
                )}
                {todo.slice(0, 3).map((t) => task(t.r, t.group, t.row))}
                {pending.length > 0 && (
                  <>
                    <h4>已完成 · 待补知识</h4>
                    {pending.map((gap) => (
                      <button
                        className="line"
                        key={gap.group + "-" + gap.row}
                        disabled={!ui.live && !gap.source_ids.length}
                        onClick={() =>
                          gap.source_ids.length
                            ? ui.read(gap.source_ids[0])
                            : ask({ action: "item", group: gap.group, row: gap.row })
                        }
                      >
                        <span className="grow">
                          {gap.name}
                          <small>
                            {gap.code === "missing_source"
                              ? "请关联讲义。若尚未导入，请先到「资料」导入。"
                              : "打开讲义，确认原文片段与概念的关联。"}
                          </small>
                        </span>
                        <ChevronRight />
                      </button>
                    ))}
                  </>
                )}
                {!total && (
                  <button className="dotted" onClick={() => select("集合")}>
                    打开集合，管理目标和任务
                  </button>
                )}
              </section>
            )}
            {(!groups || n.wiki) && (
              <section>
                <div className="bar">
                  <h4>个人 Wiki</h4>
                  {ui.live && (
                    <button
                      className="quiet"
                      onClick={() => ui.edit(n.kind, n)}
                    >
                      <PencilLine />
                      写笔记
                    </button>
                  )}
                </div>
                <Wiki text={n.wiki || "还没有笔记"} />
              </section>
            )}
            {docs.length > 0 && (
              <section>
                <div className="bar">
                  <h4>学习资料</h4>
                  <button className="quiet" onClick={() => select("资料")}>
                    查看全部
                    <ChevronRight />
                  </button>
                </div>
                {docs.slice(0, 3).map((s) => (
                  <Resource key={s.id} ui={ui} s={s} node={n} />
                ))}
              </section>
            )}
            {related("相关项目", parents.filter(project))}
            {related(
              "上级概念",
              parents.filter((x) => !project(x)),
            )}
            {related("子项目", children.filter(project))}
            {related(
              groups ? "关联概念" : "细分概念",
              children.filter((x) => !project(x)),
            )}
            {ui.live && (
              <div className="chips">
                <button onClick={() => ui.edit("concept", undefined, n)}>
                  <Plus />
                  {groups ? "概念" : "细分概念"}
                </button>
                {groups && (
                  <>
                    <button onClick={() => ui.edit("project", undefined, n)}>
                      <Plus />
                      子项目
                    </button>
                    <button onClick={() => ui.upload(n.id)}>
                      <Upload />
                      导入
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {tab === "集合" && (
          <>
            {n.groups.map((g, i) => (
              <section key={i}>
                <div className="bar">
                  <h4>
                    {g.title} · {g.rows.filter((r) => r.status === 2).length}/
                    {g.rows.length}
                  </h4>
                  {ui.live && (
                    <div className="inline">
                      <button
                        className="icon"
                        title="编辑集合"
                        onClick={() => ask({ action: "group", group: i })}
                      >
                        <PencilLine />
                      </button>
                      <button
                        className="quiet"
                        onClick={() => ask({ action: "field", group: i })}
                      >
                        添加字段
                      </button>
                    </div>
                  )}
                </div>
                {g.rows.map((r, j) => task(r, i, j))}
                {ui.live && (
                  <button
                    className="quiet"
                    onClick={() => ask({ action: "item", group: i })}
                  >
                    <Plus />
                    添加记录
                  </button>
                )}
              </section>
            ))}
            {ui.live && (
              <button
                className="dotted"
                onClick={() => ask({ action: "group" })}
              >
                <Plus />
                新建集合
              </button>
            )}
          </>
        )}
        {tab === "资料" && (
          <>
            {ui.live && groups && (
              <div className="chips">
                <button className="primary" onClick={() => ui.upload(n.id)}>
                  <Upload />
                  导入资料
                </button>
                <button onClick={() => ask({ action: "reference" })}>
                  <Link2 />
                  添加引用
                </button>
              </div>
            )}
            {docs.map((s) => (
              <Resource key={s.id} s={s} ui={ui} node={n} />
            ))}
            {!groups && docs.length === 0 && (
              <p>还没有已确认的原文。打开资料库，选择片段进行关联。</p>
            )}
            {n.refs.length > 0 && <h4>实践与引用</h4>}
            {n.refs.map((ref) => (
              <div className="line" key={ref.uri}>
                {ref.kind === "codebase" ? <Code2 /> : <Link2 />}
                <span className="grow">
                  {ref.title}
                  <small>{refTypes[ref.kind] ?? "其他"} · {ref.uri}</small>
                </span>
                {ui.live && (
                  <button
                    className="quiet"
                    onClick={() =>
                      confirm === ref.uri
                        ? ui.save("移除引用 · " + ref.title, [
                            {
                              id: n.id,
                              action: "remove_reference",
                              uri: ref.uri,
                            },
                          ])
                        : remove(ref.uri)
                    }
                  >
                    {confirm === ref.uri ? "确认移除" : "移除"}
                  </button>
                )}
              </div>
            ))}
          </>
        )}
        {tab === "记录" && (
          <>
            {ui.live && (
              <button
                className="dotted"
                onClick={() => ask({ action: "record" })}
              >
                <Plus />
                记录进展或交接
              </button>
            )}
            <button className="quiet" onClick={() => preview(true)}>
              <Copy />
              生成交接摘要
            </button>
            {n.records
              .slice()
              .reverse()
              .map((r, i) => (
                <section key={i} className="entry">
                  <small>
                    {[
                      recordNames[r.kind] || r.kind,
                      r.author === "mcp"
                        ? "Agent"
                        : r.author === "desktop"
                          ? "桌面端"
                          : r.author,
                      date(r.created),
                    ]
                      .filter(Boolean)
                      .join("　·　")}
                  </small>
                  <p>{r.summary}</p>
                  {r.next && <p className="next-step">下一步　{r.next}</p>}
                </section>
              ))}
          </>
        )}
      </div>
      {spec && (
        <Form ui={ui} node={n} spec={spec} close={() => ask(undefined)} />
      )}
    </aside>
  );
}

function Handoff({
  node,
  ui,
  close,
}: {
  node: Entry;
  ui: UI;
  close: () => void;
}) {
  const [text] = useState(() => {
    const recent = node.records
      .filter((r) => r.kind !== "activity")
      .slice(-4)
      .reverse();
    const tasks = node.groups
      .flatMap((g) =>
        g.rows
          .filter((r) => r.status !== 2)
          .map((r) => "- [ ] " + g.title + " · " + r.name),
      )
      .slice(0, 10);
    const notes = recent.map(
      (r) =>
        "- " +
        (recordNames[r.kind] || r.kind) +
        " · " +
        r.summary +
        (r.next ? "\n  下一步　" + r.next : ""),
    );
    const children = ui.data.nodes
      .filter((n) => n.parents.includes(node.id))
      .map((n) => "- " + n.name + " · " + statusName(n));
    const docs = ui.data.sources
      .filter((s) => bySource(s, node.id))
      .map((s) => "- " + s.name + " · " + s.material.count + " 段");
    return [
      "# " + node.name + " · " + statusName(node),
      node.description,
      "Ataraxia · " + node.id + " / #" + ui.data.revision,
      ...(notes.length ? ["## 最近记录", ...notes] : []),
      ...(tasks.length ? ["## 待办", ...tasks] : []),
      ...(children.length ? ["## 关联内容", ...children] : []),
      ...(docs.length ? ["## 资料索引", ...docs] : []),
    ]
      .filter(Boolean)
      .join("\n");
  });

  return (
    <TextDialog
      title="交接摘要"
      initial={text}
      editable
      hint="可在复制前调整内容。默认省略代码路径、资料正文和聊天原文。"
      close={close}
    />
  );
}
