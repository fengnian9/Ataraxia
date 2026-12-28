import { useEffect, useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  MessagesSquare,
  FileText,
  Video,
  Plus,
  Check,
  X,
  RefreshCw,
  Link2,
  ChevronRight,
  BookOpen,
  RotateCcw,
} from "lucide-react";
import {
  UI,
  uid,
  Part,
  Source,
  formats,
  api,
  Entry,
  SearchMatch,
  project,
  Hit,
  findLink,
} from "./model";
import { Dialog, Wiki, TextDialog } from "./dialog";

const icons = {
  document: FileText,
  conversation: MessagesSquare,
  video: Video,
};
export function Resource({ s, ui, node }: { s: Source; ui: UI; node?: Entry }) {
  const Icon = icons[s.material.format];
  return (
    <button
      className="line resource"
      onClick={() => ui.read(s.id, node ? findLink(s, node.id) : 0)}
    >
      <span className={"tile " + s.material.format}>
        <Icon />
      </span>
      <span className="grow">
        {s.name}
        <small>
          {formats[s.material.format]}　·　{s.material.count} 段　·　
          {
            new Set(
              s.material.links.filter((l) => l.accepted).map((l) => l.concept),
            ).size
          }{" "}
          个概念
        </small>
      </span>
      <ChevronRight />
    </button>
  );
}
function Share({ s, ui, close }: { s: Source; ui: UI; close: () => void }) {
  const [ids, choose] = useState(s.parents);
  const [base] = useState(ui.data.revision);
  return (
    <Dialog title="关联项目" close={close}>
      <div className="form">
        <p>保留一份原文，共享已审核的知识关联。</p>
        <div className="options">
          {ui.data.nodes.filter(project).map((x) => (
            <label key={x.id}>
              <input
                type="checkbox"
                checked={ids.includes(x.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...ids, x.id]
                      : ids.filter((k) => k !== x.id),
                  )
                }
              />
              {x.name}
            </label>
          ))}
        </div>
      </div>
      <div className="actions">
        <button
          className="primary"
          disabled={!ids.length || ui.busy}
          onClick={async () => {
            if (
              await ui.save(
                "更新资料归属 · " + s.name,
                [{ id: s.id, action: "edit", parents: ids }],
                base,
              )
            )
              close();
          }}
        >
          保存关联
        </button>
      </div>
    </Dialog>
  );
}
function Inspector({ ui, part, s }: { ui: UI; part: Part; s: Source }) {
  const [q, type] = useState("");
  const [manual, toggle] = useState(false);
  const nodes = ui.data.nodes;
  function review(concept: string, result: string) {
    ui.save(
      ({ accept: "关联概念", reject: "忽略候选", reset: "重置审核" }[result] ||
        "审核") +
        " · " +
        s.name +
        " / " +
        part.locator,
      [
        {
          action: "review",
          id: s.id,
          position: part.position,
          concept,
          review: result,
        },
      ],
    );
  }
  const others = nodes.filter(
    (n) =>
      !project(n) &&
      !part.reviewed.some((l) => l.concept === n.id) &&
      [n.name, ...n.aliases].some((v) =>
        v.toLowerCase().includes(q.toLowerCase()),
      ),
  );
  const confirmed = part.reviewed.filter((l) => l.accepted),
    ignored = part.reviewed.filter((l) => !l.accepted);
  return (
    <section className="inspector">
      <small className="eyebrow">
        片段 {part.position + 1} / {s.material.count}
      </small>
      <h3>{part.locator}</h3>
      <p className="quote">
        {part.content.slice(0, 150)}
        {part.content.length > 150 ? "…" : ""}
      </p>
      <div className="bar">
        <h4>关联概念 · {confirmed.length}</h4>
        {ui.live && (
          <button
            className="icon"
            aria-label="手动关联"
            onClick={() => toggle(!manual)}
          >
            <Plus />
          </button>
        )}
      </div>
      {manual && ui.live && (
        <div>
          <input
            placeholder="搜索或输入新概念"
            value={q}
            onChange={(e) => type(e.target.value)}
          />
          <div className="options">
            {q.trim() &&
              !nodes.some(
                (n) =>
                  !project(n) &&
                  [n.name, ...n.aliases].some(
                    (name) => name.toLowerCase() === q.trim().toLowerCase(),
                  ),
              ) && (
                <button
                  disabled={ui.busy}
                  onClick={async () => {
                    const id = uid();
                    const ok = await ui.save("从片段创建概念 · " + q.trim(), [
                      {
                        action: "create",
                        kind: "concept",
                        id,
                        name: q.trim(),
                        parents: s.parents,
                      },
                      {
                        action: "review",
                        id: s.id,
                        position: part.position,
                        concept: id,
                        review: "accept",
                      },
                    ]);
                    if (ok) {
                      toggle(false);
                      type("");
                    }
                  }}
                >
                  <Plus />
                  创建并关联「{q.trim()}」
                </button>
              )}
            {others.map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  review(n.id, "accept");
                  toggle(false);
                }}
              >
                <Plus />
                {n.name}
                <small>{n.description || n.id}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {confirmed.map((l) => (
        <div className="bar" key={l.concept}>
          <button className="link" onClick={() => ui.open(l.concept)}>
            <Link2 />
            {nodes.find((n) => n.id === l.concept)?.name}
          </button>
          {ui.live && (
            <button
              className="icon"
              title="解除关联"
              onClick={() => review(l.concept, "reset")}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {!confirmed.length && !manual && <small>这段文字还没有确认的关联</small>}
      <hr />
      <h4>候选关联 · {part.candidates.length}</h4>
      {part.candidates.map((c) => {
        const n = nodes.find((n) => n.id === c.id)!;
        return (
          <div className="candidate" key={c.id}>
            <b>{c.name}</b>
            <small>
              {n.description ||
                n.parents
                  .map((k) => nodes.find((x) => x.id === k)?.name)
                  .join(" · ") ||
                n.id}
            </small>
            {ui.live && (
              <div className="inline">
                <button
                  className="primary"
                  disabled={ui.busy}
                  onClick={() => review(c.id, "accept")}
                >
                  <Check />
                  确认
                </button>
                <button
                  disabled={ui.busy}
                  onClick={() => review(c.id, "reject")}
                >
                  忽略
                </button>
              </div>
            )}
          </div>
        );
      })}
      {!part.candidates.length && <small>暂无待确认的匹配</small>}
      {ignored.length > 0 && (
        <details>
          <summary>已忽略 · {ignored.length}</summary>
          {ignored.map((l) => (
            <button
              key={l.concept}
              disabled={!ui.live}
              onClick={() => review(l.concept, "reset")}
            >
              <RotateCcw />
              {nodes.find((n) => n.id === l.concept)?.name}
            </button>
          ))}
        </details>
      )}
    </section>
  );
}
export function Reader({
  ui,
  s,
  position,
  back,
}: {
  ui: UI;
  s: Source;
  position: number;
  back: () => void;
}) {
  const [page, load] = useState<{
    revision: number;
    parts: Part[];
    next_offset: number | null;
    offset: number;
  }>();
  const [share, sharing] = useState(false);
  const [transcript, show] = useState<{ text: string; revision: number }>();
  const [reading, pending] = useState(false);
  async function showTranscript() {
    pending(true);
    try {
      const text = await api<string>("transcript", { id: s.id, at: rev });
      show({ text, revision: rev });
    } catch (e) {
      ui.warn(String(e));
    } finally {
      pending(false);
    }
  }
  const [locate, jump] = useState(position + 1);
  const scroll = useRef<HTMLDivElement>(null);
  const { count, format, uri } = s.material;
  const active = Math.max(0, Math.min(position, count - 1));
  const offset = Math.floor(active / 20) * 20;
  const rev = ui.data.revision;
  useEffect(() => {
    let alive = true;
    api<{ parts: Part[]; revision: number; next_offset: number | null }>("read_source", {
      id: s.id,
      offset,
      at: rev,
    })
      .then((r) => {
        if (alive) load({ ...r, offset });
      })
      .catch((e) => ui.warn(String(e)));
    return () => {
      alive = false;
    };
  }, [s.id, offset, rev]);
  const ready = page?.revision === rev && page.offset === offset;
  const part = page?.parts.find((p) => p.position === active);
  useEffect(() => {
    jump(active + 1);
    if (!part) return;
    const el = scroll.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [active, page?.offset, part?.locator]);
  const Icon = icons[format];
  return (
    <div className="reader">
      <div className="readerTop">
        <button onClick={back}>
          <ArrowLeft />
          返回
        </button>
        <span className={"tile " + format}>
          <Icon />
        </span>
        <div className="grow">
          <h2>{s.name}</h2>
          <small>
            {s.parents
              .map((id) => ui.data.nodes.find((n) => n.id === id)?.name)
              .join(" · ")}
            　/　{formats[format]}　·　{count} 个片段
          </small>
        </div>
        {format === "conversation" && (
          <button disabled={reading} onClick={showTranscript}>
            <MessagesSquare />
            {reading ? "读取中…" : "查看全文"}
          </button>
        )}
        {ui.live && (
          <>
            <button onClick={() => sharing(true)}>
              <Link2 />
              关联项目
            </button>
            <button onClick={() => ui.upload(undefined, s)}>
              <RefreshCw />
              更新资料
            </button>
          </>
        )}
      </div>
      <div className="reading">
        <div className="textpane" ref={scroll}>
          {uri && (
            <details className="uri">
              <summary>原始来源</summary>
              <code>{uri}</code>
            </details>
          )}
          {page?.parts.map((p) => (
            <section
              key={p.position}
              className={"excerpt " + format}
              data-active={p.position === active}
              role="button"
              tabIndex={0}
              onClick={() => ui.read(s.id, p.position)}
              onKeyDown={(e) => {
                if (e.key === "Enter") ui.read(s.id, p.position);
              }}
            >
              <div className="bar">
                <small>
                  {String(p.position + 1).padStart(2, "0")}　{p.locator}
                </small>
                {p.reviewed.some((l) => l.accepted) ? (
                  <span className="link">
                    <Link2 />
                    {p.reviewed.filter((l) => l.accepted).length}
                  </span>
                ) : (
                  p.candidates.length > 0 && (
                    <span className="pending">
                      {p.candidates.length} 个候选
                    </span>
                  )
                )}
              </div>
              {format === "document" ? (
                <Wiki text={p.content} />
              ) : (
                <p className="literal">{p.content}</p>
              )}
            </section>
          ))}
          {offset + 20 < count && (
            <button
              className="next"
              onClick={() => {
                ui.read(s.id, page?.next_offset ?? offset + 20);
                scroll.current?.scrollTo(0, 0);
              }}
            >
              下 20 段 <ArrowRight />
            </button>
          )}
        </div>
        <div className="readRail">
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              ui.read(s.id, Math.max(0, Math.min(count - 1, locate - 1)));
            }}
          >
            <button
              type="button"
              disabled={!active}
              onClick={() => ui.read(s.id, active - 1)}
              aria-label="上一段"
            >
              <ArrowLeft />
            </button>
            <input
              type="number"
              min={1}
              max={count}
              value={locate || ""}
              onChange={(e) => jump(+e.target.value)}
              aria-label="跳至片段"
            />
            <span>/ {count}</span>
            <button
              type="button"
              disabled={active >= count - 1}
              onClick={() => ui.read(s.id, active + 1)}
              aria-label="下一段"
            >
              <ArrowRight />
            </button>
          </form>
          {ready && part && (
            <Inspector part={part} s={s} ui={ui} key={active} />
          )}
        </div>
      </div>
      {transcript && (
        <TextDialog
          title="对话全文"
          hint={s.name + "　·　版本 #" + transcript.revision}
          initial={transcript.text}
          close={() => show(undefined)}
        />
      )}
      {share && <Share s={s} ui={ui} close={() => sharing(false)} />}
    </div>
  );
}

export function Library({ ui }: { ui: UI }) {
  const [parent, filter] = useState("");
  const sources = ui.data.sources.filter(
    (s) => !parent || s.parents.includes(parent),
  );
  return (
    <div className="page narrow">
      <div className="bar">
        <div>
          <h1>资料库</h1>
          <small>
            {sources.length} 份资料　·　
            {sources.reduce((a, s) => a + s.material.count, 0)} 个片段
          </small>
        </div>
        <div className="inline">
          <select value={parent} onChange={(e) => filter(e.target.value)}>
            <option value="">全部项目</option>
            {ui.data.nodes.filter(project).map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {sources.length ? (
        <section className="sheet">
          {sources.map((s) => (
            <Resource s={s} ui={ui} key={s.id} />
          ))}
        </section>
      ) : (
        <div className="blank">
          <BookOpen />
          <h3>第一份资料可以是一段笔记</h3>
          <p>导入讲义、对话或字幕，再把原文片段与概念关联。</p>
        </div>
      )}
    </div>
  );
}

const modes = { hybrid: "混合", keyword: "关键词", semantic: "语义" };
type Mode = keyof typeof modes;
type SearchResult = {
  results: (Pick<Entry, "name" | "id" | "description" | "kind"> &
    SearchMatch & { excerpt?: string })[];
  chunks: Hit[];
  semanticStatus: "disabled" | "exact" | "ready" | "indexing" | "unavailable";
  hasMore: boolean;
  next_offset: number | null;
};
function MatchLabel({ matchKind }: SearchMatch) {
  if (!matchKind || matchKind === "keyword") return null;
  return (
    <span className="pill search-match">
      {matchKind === "both" ? "关键词 + 语义" : "语义相关"}
    </span>
  );
}

export function Results({ ui, q }: { ui: UI; q: string }) {
  const [mode, setMode] = useState<Mode>(() => {
    const saved = localStorage.getItem("ataraxia.search.mode");
    return saved === "keyword" || saved === "semantic" ? saved : "hybrid";
  });
  const [items, set] = useState<SearchResult>();
  const [failed, fail] = useState(false);
  const [offset, change] = useState(0);
  useEffect(() => {
    change(0);
  }, [q, mode, ui.data.revision]);
  useEffect(() => {
    let valid = true;
    set(undefined);
    fail(false);
    const search = async () => {
      try {
        const r = await api<SearchResult>("search", {
          query: q,
          mode,
          offset,
          at: ui.data.revision,
        });
        if (!valid) return;
        set(r);
        if (r.semanticStatus === "indexing") t = setTimeout(search, 850);
      } catch (e) {
        if (valid) {
          fail(true);
          ui.warn(String(e));
        }
      }
    };
    let t = setTimeout(search, mode === "keyword" ? 140 : 260);
    return () => {
      valid = false;
      clearTimeout(t);
    };
  }, [q, ui.data.revision, offset, mode]);
  const status = items?.semanticStatus;
  const messages = {
    indexing: "正在准备本地语义索引，先显示关键词结果，完成后自动更新。",
    unavailable: "本地模型不可用，当前显示关键词结果。",
    exact: "已命中名称或别名。切换到语义搜索可查看相关内容。",
    ready: mode === "hybrid" ? "结合关键词与本地语义相似度排序" : "按本地语义相似度排序",
    disabled: "只匹配关键词，不调用模型",
  };
  return (
    <div className="page narrow search-results">
      <h1>搜索「{q}」</h1>
      <div className="tabs" role="group" aria-label="搜索方式">
        {(Object.keys(modes) as Mode[]).map((key) => (
          <button
            key={key}
            aria-pressed={mode === key}
            className={mode === key ? "selected" : ""}
            onClick={() => {
              setMode(key);
              localStorage.setItem("ataraxia.search.mode", key);
            }}
          >
            {modes[key]}
          </button>
        ))}
      </div>
      <small className="search-state" role="status">
        {failed
          ? "搜索失败，请检查查询内容或后台连接。"
          : !items
            ? "正在本机搜索…"
            : status ? messages[status] : "旧版后台仅支持关键词搜索，请重启后台。"}
      </small>
      {items && (
        <>
          <h3>条目 · {items.results.length}</h3>
          {items.results.length > 0 && (
            <div className="sheet">
              {items.results.map((n) => (
                <button
                  className="line"
                  key={n.id}
                  onClick={() =>
                    ui.data.sources.some((s) => s.id === n.id)
                      ? ui.read(n.id)
                      : ui.open(n.id)
                  }
                >
                  <span className="grow">
                    {n.name}
                    {(n.excerpt || n.description) && (
                      <small>{n.excerpt || n.description}</small>
                    )}
                  </span>
                  <MatchLabel {...n} />
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          <h3>原文片段</h3>
          {items.chunks.length ? (
            <div className="sheet">
              {items.chunks.map((h) => (
                <button
                  key={h.id + "-" + h.position}
                  className="line"
                  onClick={() => ui.read(h.id, h.position)}
                >
                  <span className="grow">
                    {h.name}　·　{h.locator}
                    <small>{h.excerpt}</small>
                  </span>
                  <MatchLabel {...h} />
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <p>没有匹配的片段</p>
          )}
          <div className="inline">
            {offset > 0 && (
              <button onClick={() => change(offset - 50)}>上一页</button>
            )}
            {(items.hasMore ?? items.chunks.length === 50) && (
              <button onClick={() => change(items.next_offset ?? offset + 50)}>下一页</button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
