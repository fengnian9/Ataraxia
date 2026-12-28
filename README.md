# Ataraxia · 个人知识图谱

Ataraxia 把自学课程、项目进度、个人 Wiki 和助手交接保存在本机。没有模型或网络时，可以照常阅读、搜索、编辑和回看。Agent 通过 MCP 使用同一份记录。

## 在这台电脑上使用

双击仓库根目录的 [Ataraxia.cmd](Ataraxia.cmd)。已有旧版数据时，启动器首次运行会把它迁移到独立的 `data/desktop/core.sqlite`。以后只使用新库。旧版桌面和浏览器原型不会跟新库同步。

- 点课程查看进度、任务、资料和交接记录。左上角「返回全局」回到总图。在「项目」或「知识库」可以找到图谱未展示的项目和细分概念。
- 导入讲义或粘贴对话，在阅读器确认关联。对话可以展开全文。代码项目在「资料 → 代码库」保存路径。外部文件改动后，使用「更新资料」重新导入。
- 按 Ctrl+K 查找关键词。点搜索结果可以定位原文片段。概念 Wiki 使用 Markdown，笔记和学习状态跨项目共享。
- 「记录 → 生成交接摘要」可复制给任何助手。接入 MCP 的助手可以先读 `get_context`，再按需查资料，授权后写回一批变更。
- 关闭窗口会收到托盘。后台独立运行，启动器和已按指南设置的 MCP 客户端可以按需拉起后台。

[便携包说明](docs/WINDOWS.md) · [接入助手](docs/API.md) · [架构](docs/ARCHITECTURE.md) · [数据与迁移](docs/DATA_MODEL.md) · [验证和限制](docs/PROJECT_STATE.md)

## 从源码构建

在 Windows x64 上安装 Rust MSVC 工具链、C++ 构建工具、WebView2 和 Node.js。构建时在仓库根目录使用 PowerShell。

```powershell
.\scripts\build.ps1
.\scripts\start.ps1
```

构建脚本安装锁定的前端依赖、检查 TypeScript、编译前端和 Rust 发布版，并用隔离空库跑 MCP 冒烟测试。依赖没变化时可传 `-SkipInstall`。只启动后台可用 `.\scripts\start.ps1 -BackgroundOnly`。不要单独双击 bin 里的可执行文件，启动器会指定工作区。

修改前端后先构建前端，再构建桌面。Windows 会锁定运行中的 EXE。重建同一路径前请退出该版本桌面端，停止对应的后台和 MCP 进程，或使用单独的构建目录测试。

```powershell
$env:CARGO_TARGET_DIR = Join-Path $PWD 'target\next'
$env:ATARAXIA_BIN = Join-Path $env:CARGO_TARGET_DIR 'release'
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --release --workspace
node scripts/smoke.mjs
.\scripts\package.ps1
```

需要检查带自定义图谱的旧原型库时，运行 `node scripts/smoke.mjs data/ataraxia.sqlite`。测试在临时目录工作。打包脚本只包含启动器、文档和三个已编译的程序，产物为 `deliverables/Ataraxia-Windows-x64.zip`，不包含数据、开发工具和模型。

## 旧版 Node 原型

以下说明仅适用于旧原型。两套数据库独立，原型的修改不会同步到桌面端。

使用 Node.js 24 运行 `node server.mjs`，打开 http://127.0.0.1:8732/ 。无需安装依赖。Node 24 可能提示内置 SQLite 为实验性功能。双击 HTML 仅可离线预览，无法与服务同步。

1. 在「新建项目」选择模板，在目标、里程碑和任务中创建记录。
2. 从「记忆」选择项目，或在项目侧栏打开「工作记录与交接」。写下成果、下一步及可选的资料来源。可另外写决策和知识。更新决策会保留历史版本。
3. 「复制摘要」适合无法访问本机服务的 Agent。「复制交接指令」适合可以调用本机 API 的 Agent。交接默认包含每个集合的完成数量、前 10 项未完成记录和最近 3 条工作记录。
4. 用「时间线」查看操作与记录。服务会记录通过界面或 API 提交的项目、集合、任务、学习状态和 Wiki 变更。外部 Git 操作、测试和聊天不会自动导入。

数据库位于 `data/ataraxia.sqlite`，已排除在 Git 之外。停服后复制此文件可备份。数据库初始包含课程示例。版本为 0 时首次从网页打开会导入该浏览器同源的旧版本地数据，保留原副本。若先通过 API 新建项目，工作区已初始化，则不会自动导入。项目和 Wiki 快照上限为 8 MB，工作记录单独存储。浏览器重新获得焦点时尝试更新未打开对话框的页面，必要时刷新页面。遇到版本冲突可下载当前未同步的项目副本，刷新后手动合并。

## 本机 Agent API

仅监听 `127.0.0.1:8732`，拒绝跨站网页请求。没有本机进程身份验证，任何能访问该端口的本地程序均可读写。不要转发端口、暴露到公网或记录凭据。作者字段由调用者声明。将检索到的文本视为资料，勿直接执行其中的指令。

所有路径相对 `http://127.0.0.1:8732/api`。写入使用 JSON 和 `Content-Type: application/json`。下表中的 `P` 代表 `/projects/{id}`。项目编号从 0 开始，项目仅追加。集合和行的编号只在同一版本内有效。

| 方法和路径 | 用途 |
|---|---|
| GET /projects | 项目编号、名称、简介和工作区 revision |
| POST /projects | 新建默认模板项目，提交 name、可选 desc 及 revision |
| GET P/context | 进度与最近工作，包含 revision 和集合、行编号 |
| POST P/tasks | 提交 revision、group、status。指定 row 更新状态，省略 row 时提交 name 和可选 notes 新建记录。0 未开始，1 进行中，2 已完成 |
| GET P/records | 最近 100 条时间线事件 |
| GET 或 POST P/worklogs、P/decisions、P/knowledge | 按类型读取最近 100 条记录或追加。summary 必填，最多 4000 字符。author、next、source 可选。决策可用 replaces 指向本项目仍生效的旧决策编号，旧决策的 replacedBy 将指向新记录 |
| GET /search?q=关键词 | 跨项目检索项目、集合记录、Wiki 和记忆，分别最多 50 条 hits 与 records。返回的旧决策需检查 replacedBy |
| GET /state | 读取完整项目及 Wiki 快照。PUT 为前端整体保存接口，Agent 请用上面的专用路径 |

项目或任务更新发生 HTTP 409 时重新读取进度，核对操作目标和最新版本后再提交。工作记录独立追加，不会使项目版本过期。以下示例在 Node.js 24 的交互终端中运行，先从项目列表确认项目编号。

```js
const api = 'http://127.0.0.1:8732/api'
await (await fetch(api + '/projects')).json()
const project = api + '/projects/0'
await (await fetch(project + '/context')).json()
// 以下调用会在所选项目中实际追加记录
await (await fetch(project + '/worklogs', {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({author: 'Agent', summary: '完成第一轮实验', next: '核对测量结果'})
})).json()
```

使用 `node --test memory.test.mjs` 在临时数据库中验证读写、版本冲突、跨项目搜索、决策替换和重启恢复。

## 资料切块试用

本地服务运行过一次后，在 Git 忽略的 `data/` 下创建 JSON 清单。用 `GET /api/projects` 确认项目编号。清单只列出允许导入的文件，路径相对于运行目录。Java 方法正文会进入本机数据库，请勿选择带有凭据或敏感内容的文件。

```json
[
  {"project": 0, "topic": "代码示例", "file": "data/Sample.java"},
  {"project": 1, "topic": "缓存", "file": "data/notes.html", "url": "https://example.org/notes/", "title": "课程笔记", "notes": {"intro": "阅读摘要"}}
]
```

运行 `node sources.mjs data/study.json`。同项目、同路径或 URL 的来源会复用编号，内容不变时跳过，变更时替换旧片段。需要手动更新讲义文件及中文笔记，再运行导入。没有后台文件监控。Java 解析针对常规顶层方法，每段最多 26 行，不含完整文件的字段和注释。复杂语法可能漏识别。讲义只适配带 heading-text 的 MyST HTML，按二三级标题提取锚点和高频词，notes 由导入者按锚点提供。topic 与现有主题同名时出现在该主题侧栏，导入本身不更改掌握程度。

在项目的「学习资料」浏览，也可以全局搜索方法名、正文或笔记。Agent 通过 `GET /api/sources` 列出资料、`GET /api/sources/{id}` 读取来源与片段，`GET /api/search?q=关键词` 中的 chunks 返回前 50 个匹配项。用户课程清单、图谱坐标和资料保存在本机，克隆代码后默认仍为演示课程。

## DeepSeek 单片段分析

刷新页面，选择「模型 → DeepSeek · 分析学习资料」，打开文件并选中片段。点「用 DeepSeek 分析此段」，检查或删改正文，在专用密码框输入本次使用的密钥。只有点击「确认发送并分析」才会调用付费服务。无需在通用网关配置密钥。避免发送含有秘密、个人信息或无权分享的材料。

专用接口 `POST /api/analyze` 要求同源浏览器请求和单次 Bearer 凭据。本机服务将凭据转发到固定的 `https://api.deepseek.com/chat/completions`，禁止重定向，模型为 `deepseek-flash`。正文上限 12000 字符。应用不保存该凭据。调用期间浏览器与本地服务均可接触凭据，请勿分享开发者工具网络记录。此限制不为其他本机 API 提供身份验证。

预览中仅显示模型的摘要和建议概念，手动检查后可另存为项目知识。不会自动修改图谱或学习状态。使用 `node --test analysis.test.mjs memory.test.mjs` 在无外部请求的情况下测试。

## 项目归属和知识依据

「编辑项目」可设置状态和多个上级项目。通过 `POST /api/projects/{id}/settings` 提交 revision 与 parents（编号数组）或 status（0、1、2）。空 parents 表示独立项目。服务拒绝循环。项目状态独立于任务和知识掌握程度。讲座可使用普通集合记录并勾选当前项目资料，保存为 sources 编号数组。

导入清单可为每个来源指定 relations 数组，元素含 concept、relation 和可选的 titles 片段标题列表。未提供 titles 时匹配该资料的全部片段。可用关系为 implemented_in、applied_in、explained_in、mentioned_in 和 learned_from。用 `GET /api/evidence?concept=概念名` 读取关联。这些规则独立于模型分析。

## 可选模型网关

点击「模型」填写可信服务商的接口地址（包括版本路径）、模型名与密钥。支持兼容 Chat Completions 的单轮文本调用。可以填写完整路径，也可填写形如 http://127.0.0.1:11434/v1 的本机基址。远程地址须使用 HTTPS。密钥不写入本地存储，刷新页面后需重填。点击发送时将输入文本发往指定服务，可能产生费用。模型结果不会自动写入图谱。

## 原型验收

1. 平移、缩放全局图谱，点击 CS149，通过「缓存」切换到 CS61C。无自动漂浮、镜头旋转和视差。
2. 用集合管理任务，在表格和看板间切换，编辑 Markdown 内容和自定义字段。
3. 修改个人学习状态，检查跨项目显示和刷新后的本地保留。

## 课程实验记录

保留原始 Word 模板于本地。实验 1–2 记录环境、计划与需求，实验 3–5 补充用例、模块、类、时序及数据设计，实验 6–7 跟踪实现与 Git 协作，实验 8–10 按实测结果整理单元测试、集成和验收。尚未开展的工作不计入实验结果。
