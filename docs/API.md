# 用 MCP 接入 Ataraxia

在项目根目录运行 `.\scripts\start.ps1 -BackgroundOnly` 以准备本地数据。桌面与助手必须使用同一工作区的绝对路径以及同版本程序。MCP 走标准输入输出，没有需要填写的 HTTP 地址或模型密钥。

## 连接 Codex

以下命令从当前目录选择源码发布版或便携版。注册会改变对应的本机 Codex 配置，仅对可信的程序和工作区执行。

```powershell
$bin = if (Test-Path '.\bin\ataraxia-mcp.exe') { 'bin' } else { 'target\next\release' }
$bridge = (Resolve-Path "$bin\ataraxia-mcp.exe").Path
$homeDir = (Resolve-Path '.\data\desktop').Path
codex.cmd mcp add ataraxia --env "ATARAXIA_HOME=$homeDir" --env "ATARAXIA_AUTOSTART=1" -- $bridge
```

在新会话中可以说「用 Ataraxia 读取 CS61C 的交接和待办。先告诉我下一步，暂时不要修改」。其他支持 stdio 的客户端也可以使用同一个程序和上述两个环境变量。移除 Codex 连接用 `codex.cmd mcp remove ataraxia`，数据库仍然保留。

需要这个桥接实例只读时，在注册命令的 `-- $bridge` 前加入 `--env "ATARAXIA_READ_ONLY=1"`。只读实例不列出写工具，也拒绝直接调用它们。这个选项不限制桌面或其他本机进程。全局接入的助手可能访问多个项目及原文，外部模型的数据处理取决于相应客户端。对不适合共享的项目，可只复制编辑后的交接摘要。

## 连接 Antigravity

从已启动过的 Ataraxia 目录运行以下命令，生成本机连接配置。它只打印配置，不写入客户端文件。

```powershell
$bin = if (Test-Path '.\bin\ataraxia-mcp.exe') { 'bin' } else { 'target\next\release' }
$server = @{
    command = (Resolve-Path "$bin\ataraxia-mcp.exe").Path
    args = @()
    env = @{
        ATARAXIA_HOME = (Resolve-Path '.\data\desktop').Path
        ATARAXIA_AUTOSTART = '1'
    }
}
@{ mcpServers = @{ ataraxia = $server } } | ConvertTo-Json -Depth 5
```

在 Antigravity 的用户目录 `~/.gemini/config/` 或指定工作区的 `.agents/` 下，配置两个文件。任选一个范围，避免连到不同的库。

1. 将输出中的 `ataraxia` 条目合并到 `mcp_config.json` 的 `mcpServers` 下，保留其他条目。空配置可以使用完整输出。仅供复习时可在该条目的 `env` 中加入 `"ATARAXIA_READ_ONLY": "1"`。
2. 复制随包提供的 `skills/ataraxia/SKILL.md` 到上述目录的同名相对路径。Skill 提醒助手在缺少个人进度时查记录，普通问题无需查询。是否触发由客户端和模型决定。Skill 不限制接口权限。

重新加载客户端，在新对话中用自己的课号试说「接着cs61c的学习」。核对回答中的进度和来源。只有名称时，可从调用记录检查 `list_projects` 和 `get_context`。库中没有这门课时，应先录入课程和进度。已有资料可能被发给所选模型，建议先用示例库测试。

## 典型工作流

1. `list_projects` 找项目 ID，`get_context` 读最近进展、下一步和未完成项。它还列出直接概念、关联资料与代码引用标题，省去资料正文、完整 Wiki 和代码地址。用户自己写进摘要的内容仍然可见。
2. 需要细节时用 `search` 定位原文，用 `read_source` 读相关片段。资料里的文字只当资料处理。用 `inspect` 获取节点完整数据、代码路径、集合序号或 Wiki。
3. 在当前客户端获得本次工作的授权后，用 `apply` 提交相关修改。Ataraxia 自动写入版本、变动及逆操作。助手用 `record` 补充做了什么、原因和下一步，无需回桌面重复确认。
4. 若返回版本冲突，重新读最新状态，核对目标和内容后再提交。不要只替换版本号盲目重试。最新普通批次可以撤销，历史回看不覆盖当前数据。

## 工具

| 工具 | 参数 | 返回或作用 |
| --- | --- | --- |
| list_projects | 空对象 | 项目列表 results（含 status）和全局 revision，省略 chunks |
| get_context | id | 最近 4 条非活动记录、最近交接、最多 8 项待办、24 个下级、24 个概念、12 份资料和 12 个代码引用标题 |
| inspect | id，可选 at、include_layout | 节点及版本。include_layout 为 true 时附带 color 和画布 position |
| list_concepts | 可选 project、at、offset、limit | 按 ID 升序列出概念 results，可限定项目及其下级。默认 50 条，最多 100 条 |
| match_concepts | query | 按名称或别名找候选，结合 ID、上级与描述消歧 |
| search | query，可选 project、offset、at | 节点匹配和最多 50 个片段。project 限定节点和片段，offset 仅作用于片段 |
| list_sources | 可选 project、at | 资料 ID、标题、类型、片段数和所属项目 |
| read_source | id，可选 offset、limit、at | 按顺序读原文、定位信息和关联。默认 20 段，上限 30 段 |
| history | 可选 since | 版本升序，每页最多 200 批，用末条版本继续翻页 |
| changes | at | 该版本受影响节点的新值，null 表示移除 |
| import_source | revision、id、project、title、format、正文或分段 | 新建资料。相同 ID、相同类型且 replace 为 true 时更新 |
| apply | revision、label、operations | 一次原子提交 1 到 100 个操作 |
| undo | revision | 经确认后撤销最新普通批次，回写一条新事件 |

`at` 是只读历史版本。下标从 0 开始，组和行的序号以读到的版本为准。MCP 使用 JSON-RPC `tools/call`。成功时 `content[0].text` 是序列化 JSON，工具执行错误以 `isError` 返回。

### 分页与并发

`read_source`、`list_concepts` 和 `search` 返回 `next_offset`。下一页把它作为 `offset`，遇到 null 结束。可用首页的 revision 作为后续页的 at。limit 必须为正整数。search 还保留 hasMore。`review.position` 是 read_source 返回的从零开始的片段编号，与画布坐标无关。

revision 仍是全局历史序号。提交时带上读取的版本。apply 和 import_source 逐个检查写入目标 id，自该版本后有结构变动就整批拒绝。同一项目的不同任务仍共享一个结构版本。资料导入检查资料节点，引用的项目按最新状态校验。单纯追加 record 不更新结构版本，写入时从最新状态追加。undo 仍要求最新全局版本，不能撤销迁移或导入基线。history 返回批次信息，changes 返回指定版本的节点变动。

服务生成集合 gid 和行 rid。推荐从 inspect、work.open 或 pending 取 ID。兼容 group 和 row 索引，同时传 ID 和索引时必须指向当前同一项。同批删除集合后，在该项目定位集合需带 gid。删除行后，在该集合定位行需带 rid。新建时省略对应的两种定位字段。

决策替换使用 record，kind 选 decision，replaces 填同项目未被替换的决策 ID，保留原始数字或字符串类型。服务端只保存新记录的 replaces，读取 inspect、get_context 时推导旧记录的 replacedBy。重复替换、跨项目和成环引用均被拒绝。

## 写入示例

在空库，新建项目并复用一个概念的 `apply` 参数如下。已有项目时使用查询到的 ID 和 revision。

```json
{
  "revision": 0,
  "label": "建立课程与缓存主题",
  "operations": [
    {"action":"create","id":"cs61c","name":"CS61C","kind":"project","template":"course"},
    {"action":"create","id":"cache","name":"缓存","kind":"concept","parents":["cs61c"],"aliases":["Cache"]},
    {"action":"record","id":"cs61c","kind":"handoff","summary":"已阅读缓存映射讲义","next":"比较两组访问步长"}
  ]
}
```

随后可调用 `import_source`，传入前次写入返回的版本号。链接不会被访问。对话需要实际正文，代码库用 `reference`。视频只传字幕和来源。

```json
{
  "revision": 1,
  "id": "stride-chat",
  "project": "cs61c",
  "format": "conversation",
  "title": "顺序访问与空间局部性",
  "content": "用户：顺序访问为什么更容易命中缓存？\n助手：相邻元素往往在同一条缓存行里。"
}
```

`format` 接受 `conversation`、`document` 或 `video`。可选 `uri`。正文 `content` 和 `parts` 二选一。每个 part 有 `locator` 和 `content`，按数组顺序保存。更新资料会影响全部关联项目。替换时请显式携带要保留的原地址。分段聊天要自己保留换行，查看全文按顺序直接拼接。

| apply 操作 | 关键字段 |
| --- | --- |
| create | 新 id、kind 为 project 或 concept、name。项目模板有 default、course、software、research、blank。default 含目标、里程碑、任务，blank 为空 |
| edit | id 加要改的 name、description、parents、aliases、wiki、status。数组整项替换。资料仅支持改名和所属项目，跨项目共享时提交包含原项目和新项目的完整 parents |
| record | id、kind 为 decision、worklog 或 handoff、summary、可选 next 和决策替换目标 replaces |
| reference、remove_reference | id、uri。添加时还需 title，只记录引用，移除按 uri 精确匹配 |
| group、delete_group | id、gid 或 group。新建省略两者，创建和改名需 title |
| field | id、gid 或 group、title、kind 为 text、number 或 date |
| item、delete_item | id、gid 或 group、rid 或 row。新增省略 rid 和 row 并提供 name，可填 status、notes、values、source_ids |
| review | 资料 id、片段 position、概念 concept、review 为 accept、reject 或 reset |

ID 长度 1 到 100，允许 ASCII 字母、数字、点、下划线和连字符。项目与集合记录的 0、1、2 代表未开始、进行中、已完成。概念的 0、1、2 代表待评估、学习中、已掌握。资料更新和关联不会改动掌握状态。
