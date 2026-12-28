// Run against the compiled binaries and an isolated empty home.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const home = mkdtempSync(join(tmpdir(), "ataraxia-"));
const env = {
  ...process.env,
  ATARAXIA_HOME: home,
  ATARAXIA_AUTOSTART: "0",
  ATARAXIA_READ_ONLY: "0",
};
const exe = (name) =>
  resolve(
    (process.env.ATARAXIA_BIN || "target/debug") +
      "/ataraxia-" +
      name +
      (process.platform === "win32" ? ".exe" : ""),
  );
const modelTest = process.argv[2] === "--model";
const db = modelTest ? undefined : process.argv[2];
let server, mcp;
const timer = setTimeout(() => {
  server?.kill();
  mcp?.kill();
  process.exitCode = 1;
}, modelTest ? 45000 : 15000);
try {
  if (db) {
    const r = spawnSync(exe("daemon"), ["--import", db], {
      env,
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    console.log(r.stdout.trim());
  }
  server = spawn(exe("daemon"), [], { env, stdio: "inherit" });
  mcp = spawn(exe("mcp"), [], { env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params = {}) {
    mcp.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
    );
    const response = JSON.parse((await lines.next()).value);
    assert.equal(response.id, id);
    assert(!response.error);
    return response.result;
  }
  const call = (name, args = {}) =>
    rpc("tools/call", { name, arguments: args });
  const parse = (r) => {
    assert.equal(r.isError, false, r.content[0].text.slice(0, 80));
    return JSON.parse(r.content[0].text);
  };
  assert.equal(
    (await rpc("initialize", { protocolVersion: "2025-06-18" })).serverInfo
      .name,
    "ataraxia",
  );
  mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal((await rpc("tools/list")).tools.length, 13);
  const writes = ["apply", "undo", "import_source"];
  const probes = [
    { method: "tools/list" },
    ...writes.map((name) => ({
      method: "tools/call",
      params: { name, arguments: {} },
    })),
  ].map((p, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, ...p }));
  const readOnly = spawnSync(exe("mcp"), [], {
    encoding: "utf8",
    env: { ...env, ATARAXIA_READ_ONLY: "1" },
    input: probes.join("\n") + "\n",
    timeout: 5000,
  });
  assert.equal(readOnly.status, 0, readOnly.stderr);
  const [listing, ...denied] = readOnly.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(listing.result.tools.length, 10);
  assert(!listing.result.tools.some((t) => writes.includes(t.name)));
  assert.equal(denied.length, writes.length);
  assert(denied.every((reply) => reply.error?.code === -32602));
  console.log("read-only bridge rejects all writes");
  let res;
  for (let i = 0; i < 25; i++) {
    res = await call("list_projects");
    if (!res.isError) break;
    await delay(80);
  }
  const { revision, results } = parse(res);
  console.log(results.length, "projects");
  if (db) assert(results.length > 0);
  const batch = {
    revision,
    label: "测试",
    operations: [
      { action: "create", id: "smoke", name: "测试", kind: "project" },
      {
        action: "create",
        id: "leaf",
        name: "缓存",
        kind: "concept",
        parents: ["smoke"],
        aliases: ["Cache"],
      },
      { action: "record", id: "smoke", kind: "handoff", summary: "继续" },
    ],
  };
  parse(await call("apply", batch));
  assert((await call("apply", batch)).isError);
  assert.equal(
    parse(await call("get_context", { id: "smoke" })).recent[0].summary,
    "继续",
  );
  assert(
    parse(await call("match_concepts", { query: "cache" })).results.some(
      (n) => n.id === "leaf",
    ),
  );
  const search = async (query, args = {}) =>
    parse(await call("search", { query, ...args }));
  const exact = await search("Cache");
  assert.equal(exact.semanticStatus, "exact");
  assert.equal(exact.results[0].id, "leaf");
  assert.equal((await search("练习", { mode: "keyword" })).mode, "keyword");
  assert(!existsSync(join(home, "search.sqlite")));
  const src = {
    revision: revision + 1,
    id: "lesson",
    project: "smoke",
    title: "课程记录",
    content: "User: Cache\nAssistant: 缓存映射",
    format: "conversation",
  };
  parse(await call("import_source", src));
  assert.equal(
    parse(await call("list_sources", { project: "smoke" })).sources.length,
    1,
  );
  const parts = parse(await call("read_source", { id: "lesson" })).parts;
  assert.equal(parts.map((p) => p.content).join(""), src.content);
  assert(parts[0].candidates.some((c) => c.id === "leaf"));
  parse(
    await call("apply", {
      revision: revision + 2,
      label: "审核",
      operations: [
        {
          action: "review",
          id: "lesson",
          concept: "leaf",
          position: 0,
          review: "accept",
        },
        { action: "item", id: "smoke", group: 2, name: "练习" },
      ],
    }),
  );
  assert.equal(
    parse(await call("search", { query: "映射" })).chunks.some(
      (c) => c.id === "lesson",
    ),
    true,
  );
  assert.equal(
    parse(await call("get_context", { id: "smoke" })).work.open[0].name,
    "练习",
  );
  parse(await call("undo", { revision: revision + 3 }));
  assert.equal(
    parse(await call("read_source", { id: "lesson" })).parts[0].reviewed.length,
    0,
  );
  assert.equal(
    parse(await call("inspect", { id: "leaf", at: revision + 1 })).node.name,
    "缓存",
  );
  console.log("MCP + IPC + undo + replay OK");
  const projects = parse(await call("list_projects"));
  assert(!("chunks" in projects));
  assert.equal(projects.results.find((p) => p.id === "smoke").status, 0);
  const page = parse(await call("list_concepts", { project: "smoke", limit: 1 }));
  assert.equal(page.results[0].id, "leaf");
  assert.equal(page.next_offset, null);
  assert((await call("read_source", { id: "lesson", limit: 0 })).isError);
  const inspect = async (args) => parse(await call("inspect", { id: "smoke", ...args })).node;
  assert(!("color" in await inspect({})));
  assert("position" in await inspect({ include_layout: true }));
  assert.equal(exact.next_offset, null);
  console.log("Concepts + layout + pagination OK");
  const prior = parse(await call("list_projects")).revision;
  const lecture = parse(await call("apply", {
    revision: prior,
    label: "记录讲次",
    operations: [
      { action: "reference", id: "smoke", title: "课程主页", uri: "https://example.org/course" },
      { action: "item", id: "smoke", kind: "lecture", group: 2, name: "第二课", status: 2 },
    ],
  }));
  assert.equal(lecture.pending[0].code, "missing_source");
  const context = parse(await call("get_context", { id: "smoke" }));
  assert.equal(context.refs[0].kind, "website");
  assert.deepEqual(context.pending, lecture.pending);
  const restored = parse(await call("undo", { revision: lecture.revision }));
  assert.deepEqual(restored.pending, []);
  console.log("Reference type + pending lecture evidence + undo OK");
  if (modelTest) {
    const doc = {
      revision: restored.revision,
      id: "systems",
      project: "smoke",
      title: "Lecture 3",
      format: "document",
      parts: [
        { locator: "p1", content: "TCP manages congestion in a network." },
        { locator: "p2", content: "A virtual address is translated to a physical address using page tables." },
        { locator: "p3", content: "Cache lines exploit spatial locality in array traversal." },
      ],
    };
    const { revision: saved } = parse(await call("import_source", doc));
    const query = "虚拟地址如何转换为物理地址";
    const scoped = { project: "smoke" };
    const lexical = await search(query, { ...scoped, mode: "keyword" });
    assert.equal(lexical.chunks.length, 0);
    const hybrid = await search(query, scoped);
    assert.equal(hybrid.semanticStatus, "ready");
    assert.equal(hybrid.mode, "hybrid");
    const first = hybrid.chunks[0];
    assert.equal(first.matchKind, "semantic");
    assert.equal(first.locator, "p2");
    assert.equal(first.position, 1);
    assert(first.score > 0 && first.score <= 1.001);
    assert.equal((await search(query, { project: "other" })).chunks.length, 0);
    assert.deepEqual((await search("Cache", { project: "other" })).results, []);
    assert((await search("Cache", scoped)).results.some((n) => n.id === "leaf"));
    const phrase = await search("page tables", scoped);
    assert.equal(phrase.chunks.filter((h) => h.locator === "p2").length, 1);
    assert.equal((await search(query, { mode: "semantic" })).mode, "semantic");
    assert(existsSync(join(home, "search.sqlite")));
    const { revision: changed } = parse(await call("import_source", {
      ...doc, revision: saved, replace: true, parts: [doc.parts[0], doc.parts[2]],
    }));
    assert(!(await search(query)).chunks.some((h) => h.locator === "p2"));
    assert.equal((await search(query, { at: saved })).chunks[0].locator, "p2");
    parse(await call("undo", { revision: changed }));
    assert.equal((await search(query)).chunks[0].locator, "p2");
    assert.equal(parse(await call("inspect", { id: "leaf" })).node.status, 0);
    assert.deepEqual(parse(await call("inspect", { id: "systems" })).node.material.links, []);
    console.log("Local model + cross-language retrieval + revision isolation OK");
  }
} finally {
  clearTimeout(timer);
  for (const p of [mcp, server])
    if (p && p.exitCode === null && p.signalCode === null) {
      const exit = once(p, "exit");
      p.kill();
      await exit;
    }
  rmSync(home, { recursive: true, force: true });
}
