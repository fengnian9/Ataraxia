import { useState, useRef, useEffect, ReactNode } from "react";
import { X, Check, Copy, Upload, Paperclip, ArrowRight } from "lucide-react";
import Markdown from "react-markdown";
import {
  UI,
  Entry,
  Source,
  api,
  formats,
  levels,
  project,
  states,
  uid,
} from "./model";
import { extract } from "./files";

export function Dialog({
  children,
  title,
  close,
  wide = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="bar">
        <h2>{title}</h2>
        <button aria-label="关闭" className="icon" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function TextDialog({
  title,
  hint,
  initial,
  close,
  editable = false,
}: {
  title: string;
  hint: string;
  initial: string;
  close: () => void;
  editable?: boolean;
}) {
  const [text, set] = useState(initial);
  const [copied, done] = useState(false);
  const [message, warn] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      done(true);
      warn("");
    } catch {
      area.current?.select();
      warn("系统暂时无法写入剪贴板，已选中全文，请按 Ctrl+C 复制。");
    }
  }
  return (
    <Dialog title={title} close={close} wide>
      <div className="form">
        <small>{hint}</small>
        <textarea
          ref={area}
          style={{ height: editable ? "46vh" : "56vh" }}
          aria-label={title + "正文"}
          readOnly={!editable}
          value={text}
          onChange={(e) => {
            done(false);
            set(e.target.value);
          }}
        />
        <small role="status">{message}</small>
      </div>
      <div className="actions">
        <button onClick={close}>关闭</button>
        <button className="primary" onClick={copy}>
          <Copy />
          {copied ? "已复制" : editable ? "复制 Markdown" : "复制全文"}
        </button>
      </div>
    </Dialog>
  );
}

export function Wiki({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown skipHtml unwrapDisallowed disallowedElements={["img", "a"]}>
        {text}
      </Markdown>
    </div>
  );
}
export function EditDialog({
  ui,
  target,
  owner,
  kind,
  close,
  finished,
}: {
  ui: UI;
  target?: Entry;
  owner?: Entry;
  kind: string;
  close: () => void;
  finished: (id: string) => void;
}) {
  const [id] = useState(() => target?.id ?? uid());
  const [revision] = useState(ui.data.revision);
  const [name, title] = useState(target?.name ?? "");
  const [desc, describe] = useState(target?.description ?? "");
  const [alias, aliases] = useState(target?.aliases.join(", ") ?? "");
  const [status, change] = useState(target?.status ?? 0);
  const [parents, link] = useState(
    target?.parents ?? (owner ? [owner.id] : []),
  );
  const [template, preset] = useState("default");
  const [wiki, write] = useState(target?.wiki ?? "");
  const [query, filter] = useState("");
  const isProj = kind === "project";
  const latest = ui.data.nodes.find((n) => n.id === target?.id);
  const conflict =
    target &&
    revision !== ui.data.revision &&
    JSON.stringify(latest) !== JSON.stringify(target);
  const header = (target ? "编辑" : "新建") + (isProj ? "项目" : "概念");
  async function submit() {
    const attrs = {
      name: name.trim(),
      description: desc,
      aliases: alias
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      parents,
      status,
      wiki,
    };
    if (
      await ui.save(
        header + " · " + name,
        [
          {
            id,
            ...attrs,
            ...(target
              ? { action: "edit" }
              : { action: "create", kind, ...(isProj ? { template } : {}) }),
          },
        ],
        conflict ? revision : ui.data.revision,
      )
    )
      finished(id);
  }
  return (
    <Dialog title={header} close={close} wide>
      <div className="form">
        {conflict && (
          <div role="alert">
            此条目已有新版本。你的草稿仍保留在这里，可以复制后重新打开编辑器。
            <details>
              <summary>查看当前版本</summary>
              <pre>{latest?.wiki || latest?.description || "条目已移除"}</pre>
            </details>
          </div>
        )}
        <div className="split">
          <label>
            名称
            <input
              autoFocus
              value={name}
              maxLength={128}
              onChange={(e) => title(e.target.value)}
              placeholder={isProj ? "课程或项目名称" : "知识点名称"}
            />
          </label>
          <label>
            {isProj ? "项目状态" : "学习状态"}
            <select value={status} onChange={(e) => change(+e.target.value)}>
              {(isProj ? states : levels).map((s, i) => (
                <option key={s} value={i}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          {!target && isProj && (
            <label>
              项目模板
              <select value={template} onChange={(e) => preset(e.target.value)}>
                <option value="default">通用</option>
                <option value="course">课程</option>
                <option value="software">软件工程</option>
                <option value="research">研究</option>
                <option value="blank">空白</option>
              </select>
            </label>
          )}
        </div>
        <div className="split">
          <label>
            {isProj ? "简介" : "定义"}
            <input value={desc} onChange={(e) => describe(e.target.value)} />
          </label>
          <label>
            别名
            <input
              value={alias}
              placeholder="用逗号分隔"
              onChange={(e) => aliases(e.target.value)}
            />
          </label>
        </div>
        <details>
          <summary>
            上级关联 ·{" "}
            {parents
              .map((id) => ui.data.nodes.find((x) => x.id === id)?.name)
              .join("、") || "选择所属项目或概念"}
          </summary>
          <input
            value={query}
            placeholder="筛选上级"
            onChange={(e) => filter(e.target.value)}
          />
          <div className="options">
            {ui.data.nodes
              .filter(
                (x) =>
                  x.id !== id &&
                  (!isProj || project(x)) &&
                  x.name.toLowerCase().includes(query.toLowerCase()),
              )
              .map((x) => (
                <label key={x.id}>
                  <input
                    type="checkbox"
                    checked={parents.includes(x.id)}
                    onChange={(e) =>
                      link(
                        e.target.checked
                          ? [...parents, x.id]
                          : parents.filter((p) => p !== x.id),
                      )
                    }
                  />
                  {x.name} <small>{x.description.slice(0, 30)}</small>
                </label>
              ))}
          </div>
        </details>
        <div className="columns">
          <label>
            个人 Wiki · Markdown
            <textarea
              value={wiki}
              placeholder="写下自己的理解…"
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div>
            <small>实时预览</small>
            <Wiki text={wiki || "输入内容后在这里预览"} />
          </div>
        </div>
      </div>
      <div className="actions">
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={!name.trim() || ui.busy}
          onClick={submit}
        >
          <Check />
          保存
        </button>
      </div>
    </Dialog>
  );
}

export function ImportDialog({
  ui,
  projectId,
  source,
  close,
  done,
}: {
  ui: UI;
  projectId?: string;
  source?: Source;
  close: () => void;
  done: (id: string) => void;
}) {
  const [revision] = useState(ui.data.revision);
  const [format, choose] = useState<keyof typeof formats>(
    source?.material.format ?? "document",
  );
  const [uri, path] = useState(source?.material.uri || "");
  const [title, name] = useState(source?.name || "");
  const [payload, set] = useState<{
    content?: string;
    parts?: { locator: string; content: string }[];
  }>({});
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [fileName, attach] = useState("");
  const projects = ui.data.nodes.filter(project);
  const [parent, own] = useState(
    projectId || source?.parents[0] || projects[0]?.id || "",
  );
  async function load(f: File) {
    lock(true);
    warn("");
    set({});
    attach("");
    try {
      const p = await extract(f);
      const isSub = /\.(vtt|srt)$/i.test(f.name);
      if (!source) {
        name(f.name.replace(/\.[^.]+$/, ""));
        if (isSub) choose("video");
      }
      attach(f.name);
      set(p);
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  async function submit() {
    lock(true);
    const id = source?.id || uid();
    try {
      await api("import_source", {
        id,
        revision,
        project: parent,
        title,
        format,
        uri,
        replace: !!source,
        ...payload,
      });
      done(id);
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <Dialog title={source ? "更新资料" : "导入资料"} close={close}>
      <div className="form">
        <div className="split">
          <label>
            所属项目
            <select
              value={parent}
              disabled={!!source}
              onChange={(e) => own(e.target.value)}
            >
              {projects.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            类型
            <select
              value={format}
              onChange={(e) => choose(e.target.value as keyof typeof formats)}
              disabled={!!source}
            >
              {Object.entries(formats).map(([id, n]) => (
                <option key={id} value={id}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy && e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
          }}
        >
          <Upload />
          {busy ? "正在处理…" : fileName || "选择或拖入文件"}
          <small>PDF · PPTX · TXT · Markdown · SRT · VTT</small>
          <input
            type="file"
            accept=".pdf,.pptx,.md,.markdown,.txt,.vtt,.srt"
            hidden
            disabled={busy}
            onChange={(e) => {
              if (e.target.files?.[0]) load(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </label>
        <label>
          标题
          <input
            value={title}
            placeholder="例如　缓存映射与替换策略"
            onChange={(e) => name(e.target.value)}
          />
        </label>
        <label>
          原始链接或路径（可选）
          <input
            value={uri}
            placeholder="仅记录地址，不自动下载"
            onChange={(e) => path(e.target.value)}
          />
        </label>
        {payload.parts ? (
          <div className="callout">
            <Paperclip />
            已提取 {payload.parts.length} 段文字 · {payload.parts[0].locator}
            <p>{payload.parts[0].content.slice(0, 95)}…</p>
            <button
              onClick={() => {
                set({});
                attach("");
              }}
            >
              重新选择
            </button>
          </div>
        ) : (
          <label>
            {format === "conversation" ? "完整对话" : "或粘贴正文"}
            <textarea
              value={payload.content ?? ""}
              onChange={(e) => {
                set({ content: e.target.value });
                attach("");
              }}
              placeholder={
                format === "conversation"
                  ? "用户：……\n助手：……"
                  : "支持纯文本和 Markdown，按标题和段落切分。"
              }
            />
          </label>
        )}
        <small>
          {source
            ? "更新对全部关联项目生效。内容有变化的片段需要重新审核。"
            : "文字保存在本机，可搜索和追溯，无需模型。"}
        </small>
        {error && <div role="alert">{error}</div>}
      </div>
      <div className="actions">
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            busy ||
            !title.trim() ||
            !parent ||
            !(payload.parts || payload.content?.trim())
          }
          onClick={submit}
        >
          {source ? "更新资料" : "导入并阅读"}
          <ArrowRight />
        </button>
      </div>
    </Dialog>
  );
}
