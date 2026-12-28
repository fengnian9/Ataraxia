import { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import {
  Waypoints,
  History,
  Plus,
  BookOpen,
  FolderKanban,
  Search,
  LibraryBig,
  X,
  RefreshCw,
  CheckCircle2,
} from "lucide-react";
import {
  Data,
  api,
  ReaderTarget,
  Source,
  UI,
  Change,
  Entry,
  project,
  Save,
} from "./model";
import { Graph } from "./Graph";
import { ImportDialog, EditDialog } from "./dialog";
import { Workspace } from "./Workspace";
import { IndexView, Timeline } from "./IndexViews";
import { Reader, Results, Library } from "./Library";
import "./style.css";

const tabs = ["图谱", "项目", "知识库", "资料", "时间线"];
const icons = [Waypoints, FolderKanban, BookOpen, LibraryBig, History];
function App() {
  const [data, set] = useState<Data>({ revision: -1, nodes: [], sources: [] });
  const [at, travel] = useState<number>();
  const [history, events] = useState<Change[]>([]);
  const [id, focus] = useState("");
  const [q, search] = useState("");
  const [tab, go] = useState(0);
  const [error, warn] = useState("");
  const [toast, notify] = useState("");
  const [draft, edit] = useState<{
    target?: Entry;
    owner?: Entry;
    kind: string;
  }>();
  const [upload, importing] = useState<{
    projectId?: string;
    source?: Source;
  }>();
  const [read, reader] = useState<ReaderTarget>();
  const [wide, expand] = useState(false);
  const [busy, lock] = useState(false);
  const [tick, refresh] = useState(0);
  const [disconnected, lost] = useState(false);
  const mutex = useRef(false);
  const find = useRef<HTMLInputElement>(null);
  const latest = history[0]?.revision ?? 0;
  const n = data.nodes.find((x) => x.id === id),
    source = data.sources.find((x) => x.id === read?.id);
  const live = !disconnected && at === undefined && latest === data.revision;
  function again() {
    refresh((t) => t + 1);
  }
  function navigate(next: number) {
    focus("");
    expand(false);
    go(next);
    search("");
    reader(undefined);
    warn("");
  }
  function open(key: string) {
    navigate(0);
    focus(key);
  }
  useEffect(() => {
    let closed = false,
      loading = false,
      seen = -1;
    async function update() {
      if (closed || loading) return;
      loading = true;
      try {
        const rev = await api<number>("revision");
        if (rev !== seen) {
          const [d, h] = await Promise.all([
            api<Data>("state", { at }),
            api<Change[]>("history", { since: Math.max(0, rev - 200) }),
          ]);
          if (!closed) {
            set(d);
            events(h.reverse());
            lost(false);
            seen = rev;
          }
        }
      } catch (e) {
        if (!closed) {
          seen = -1;
          lost(true);
        }
      } finally {
        loading = false;
      }
    }
    update();
    const t = setInterval(() => {
      if (!document.hidden) update();
    }, 1800);
    document.addEventListener("visibilitychange", update);
    return () => {
      closed = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", update);
    };
  }, [at, tick]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.ctrlKey && e.key === "k") {
        e.preventDefault();
        find.current?.focus();
        find.current?.select();
      }
      if (e.key === "Escape") {
        if (read) reader(undefined);
        else if (q) search("");
        else if (id) open("");
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => notify(""), 2300);
      return () => clearTimeout(t);
    }
  }, [toast]);
  async function older() {
    const end = history[history.length - 1]?.revision;
    try {
      const chunk = await api<Change[]>("history", {
        since: Math.max(0, end - 201),
      });
      events((old) =>
        old.at(-1)?.revision === end
          ? [...old, ...chunk.filter((x) => x.revision < end).reverse()]
          : old,
      );
    } catch (e) {
      warn(String(e));
    }
  }
  async function write(method: string, args: object) {
    if (mutex.current || !live) return false;
    mutex.current = true;
    lock(true);
    warn("");
    try {
      const out = await api<{ revision: number }>(method, args);
      notify((method === "undo" ? "已撤销" : "已保存") + " · #" + out.revision);
      again();
      return true;
    } catch (e) {
      if (String(e).includes("版本冲突")) again();
      warn(String(e));
      return false;
    } finally {
      mutex.current = false;
      lock(false);
    }
  }
  const save: Save = (label, operations, revision = data.revision) =>
    write("apply", { label, operations, revision });
  const ui: UI = {
    data,
    live,
    busy,
    save,
    open,
    warn,
    read: (id, position = 0) => reader({ id, position }),
    edit: (kind, target, owner) => {
      warn("");
      edit({ kind, target, owner });
    },
    upload: (projectId, source) => {
      if (!data.nodes.some(project)) {
        warn("请先新建一个项目，再导入资料");
        return;
      }
      importing({ projectId, source });
    },
  };
  const place = document.querySelector("dialog[open]") || document.body;
  return (
    <>
      <header>
        <button className="brand" onClick={() => navigate(0)}>
          <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
            <circle cx="20" cy="20" r="19" fill="#174941" />
            <path
              d="M10 29L20 9L30 29M14 21L22 27"
              stroke="#fffdf6"
              strokeWidth="2"
              fill="none"
              strokeLinecap="round"
            />
            <circle cx="22" cy="27" r="3" fill="#a9dfc8" />
          </svg>
          <strong>Ataraxia</strong>
          <span>知识图谱</span>
        </button>
        <nav>
          {tabs.map((s, i) => {
            const Icon = icons[i];
            return (
              <button
                key={s}
                className={
                  tab === i && !q.trim() && (!source || i === 3) ? "active" : ""
                }
                onClick={() => navigate(i)}
              >
                <Icon />
                {s}
              </button>
            );
          })}
        </nav>
        <div className="tools">
          <div className="search">
            <Search />
            <input
              aria-label="全局搜索"
              ref={find}
              value={q}
              onChange={(e) => {
                reader(undefined);
                search(e.target.value);
              }}
              placeholder="搜索"
            />
            {q ? (
              <button aria-label="清除搜索" onClick={() => search("")}>
                <X />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </div>
          {live && (
            <button
              className="primary add"
              onClick={() =>
                tab === 3
                  ? ui.upload()
                  : ui.edit(tab === 2 ? "concept" : "project")
              }
            >
              <Plus />
              {tab === 3 ? "导入资料" : tab === 2 ? "新建概念" : "新建项目"}
            </button>
          )}
        </div>
      </header>
      {disconnected && (
        <div className="notice">
          后台连接中断，修改已暂停{" "}
          <button onClick={again}>
            <RefreshCw />
            重新连接
          </button>
        </div>
      )}
      {at !== undefined && (
        <div className="notice">
          历史回放 · #{at}　只读{" "}
          <button
            onClick={() => {
              travel(undefined);
              navigate(0);
            }}
          >
            回到现在
          </button>
        </div>
      )}
      <main>
        {data.revision < 0 || (at !== undefined && at !== data.revision) ? (
          <div className="blank">正在读取本地知识库…</div>
        ) : read && source ? (
          <Reader
            key={source.id}
            s={source}
            ui={ui}
            position={read.position}
            back={() => reader(undefined)}
          />
        ) : q.trim() ? (
          <Results ui={ui} q={q.trim()} />
        ) : tab === 4 ? (
          <Timeline
            ui={ui}
            items={history}
            older={older}
            travel={(r) => {
              travel(r);
              navigate(0);
            }}
            undo={() => write("undo", { revision: data.revision })}
          />
        ) : tab === 3 ? (
          <Library ui={ui} />
        ) : tab ? (
          <IndexView ui={ui} projects={tab === 1} />
        ) : (
          <div className={"canvas " + (wide && n ? "full" : "")}>
            <Graph data={data} focus={n} open={open} />
            {n && (
              <Workspace ui={ui} key={id} n={n} wide={wide} expand={expand} />
            )}
            {!data.nodes.length && live && (
              <div className="empty-start">
                <h2>从一个项目开始</h2>
                <button className="primary" onClick={() => ui.edit("project")}>
                  <Plus />
                  新建项目
                </button>
              </div>
            )}
          </div>
        )}
      </main>
      {toast && !error && (
        <div role="status" className="toast">
          <CheckCircle2 />
          {toast}
        </div>
      )}
      {draft && (
        <EditDialog
          ui={ui}
          {...draft}
          close={() => {
            edit(undefined);
            warn("");
          }}
          finished={(id) => {
            edit(undefined);
            open(id);
          }}
        />
      )}
      {upload && (
        <ImportDialog
          ui={ui}
          {...upload}
          close={() => importing(undefined)}
          done={(id) => {
            importing(undefined);
            again();
            ui.read(id);
            notify("已保存到本地资料库");
          }}
        />
      )}
      {error &&
        createPortal(
          <button
            className="toast problem"
            role="alert"
            onClick={() => warn("")}
          >
            {error}
            <X />
          </button>,
          place,
        )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
