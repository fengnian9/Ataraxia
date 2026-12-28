import { invoke } from "@tauri-apps/api/core";
export const api = <T>(method: string, args: object = {}) =>
  invoke<T>("call", { method, args });
export const levels = ["待评估", "学习中", "已掌握"];
export const states = ["未开始", "进行中", "已完成"];
export const colors = ["#879298", "#3678c5", "#12886f"];
export const formats = {
  document: "讲义与文档",
  conversation: "对话",
  video: "视频字幕",
};
export type RecordKind = "handoff" | "decision" | "worklog";
export const recordNames: Record<string, string> = {
  handoff: "交接",
  decision: "决策",
  decisions: "决策",
  worklog: "工作记录",
  worklogs: "工作记录",
  activity: "活动",
  knowledge: "知识",
};
export type Row = {
  rid?: string;
  kind?: "lecture" | "task";
  name: string;
  status: number;
  notes: string;
  values: string[];
  sources?: number[];
  source_ids?: string[];
};
export type Group = {
  gid?: string;
  title: string;
  rows: Row[];
  fields: { title: string; type: "text" | "date" | "number" }[];
};
export type Entry = {
  id: string;
  name: string;
  description: string;
  kind: "project" | "concept";
  wiki: string;
  status: number;
  parents: string[];
  aliases: string[];
  position?: [number, number];
  color: string;
  groups: Group[];
  records: {
    id?: number | string;
    replaces?: number | string | null;
    replacedBy?: number | string;
    kind: string;
    summary: string;
    next: string | null;
    created?: string;
    author: string;
  }[];
  refs: { uri: string; title: string; kind: string }[];
};
export type Link = { position: number; concept: string; accepted: boolean };
export type Source = {
  id: string;
  name: string;
  parents: string[];
  material: {
    format: keyof typeof formats;
    uri: string;
    digest: string;
    count: number;
    links: Link[];
  };
};
export type Part = {
  position: number;
  content: string;
  locator: string;
  candidates: { name: string; id: string }[];
  reviewed: Link[];
};
export type Data = {
  revision: number;
  nodes: Entry[];
  sources: Source[];
  pending?: {
    project: string;
    gid?: string;
    rid?: string;
    group: number;
    row: number;
    name: string;
    code: "missing_source" | "missing_concepts";
    source_ids: string[];
  }[];
};
export type Change = {
  revision: number;
  label: string;
  time: string;
  actor: string;
};
export type SearchMatch = {
  matchKind: "keyword" | "semantic" | "both";
  score?: number;
};
export type Hit = SearchMatch & {
  id: string;
  name: string;
  position: number;
  locator: string;
  excerpt: string;
};
export type Operation = { action: string; id: string; [key: string]: unknown };
export type Save = (
  label: string,
  operations: Operation[],
  revision?: number,
) => Promise<boolean>;
export type ReaderTarget = { id: string; position: number };
export type UI = {
  data: Data;
  live: boolean;
  busy: boolean;
  save: Save;
  open: (id: string) => void;
  read: (id: string, position?: number) => void;
  edit: (kind: string, target?: Entry, owner?: Entry) => void;
  upload: (project?: string, source?: Source) => void;
  warn: (s: string) => void;
};
export const project = (x: Entry) => x.kind === "project";
export const statusName = (x: Entry) =>
  (project(x) ? states : levels)[x.status];
export const progress = (x: Entry) => {
  const rows = x.groups.flatMap((g) => g.rows);
  return {
    done: rows.filter((r) => r.status === 2).length,
    total: rows.length,
  };
};
export const shortName = (name: string) => {
  const words = name.trim().split(/\s+/);
  if (name.length > 15 && words.length > 1)
    return words
      .map((s) => s[0])
      .join("")
      .slice(0, 6);
  return name === "Cryptography I" ? "Crypto I" : name;
};
export const date = (s?: string) =>
  s
    ? new Date(s).toLocaleString("zh-CN", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
export const bySource = (s: Source, id: string) =>
  s.parents.includes(id) ||
  s.material.links.some((l) => l.accepted && l.concept === id);
export const findLink = (s: Source, id: string) =>
  s.material.links.find((l) => l.accepted && l.concept === id)?.position ?? 0;
export const uid = () => crypto.randomUUID();
