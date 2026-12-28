use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

mod embedding;
pub mod ipc;
pub mod legacy;
mod migration;
mod records;
mod search;
mod semantic;
pub mod source;
mod work;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub description: String,
    pub parents: Vec<String>,
    pub wiki: String,
    pub status: u8,
    pub aliases: Vec<String>,
    pub groups: Vec<Value>,
    pub records: Vec<Value>,
    pub refs: Vec<Value>,
    pub position: Option<[f64; 2]>,
    pub color: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub material: Option<source::Material>,
}
pub type State = BTreeMap<String, Node>;

fn validate(nodes: &State) -> Result<()> {
    let mut degrees = BTreeMap::new();
    let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for n in nodes.values() {
        ensure!(
            matches!(n.kind.as_str(), "project" | "concept" | "source") && n.status <= 2,
            "类型或状态无效"
        );
        ensure!(
            !n.name.trim().is_empty() && n.name.chars().count() <= 128,
            "名称应为 1–128 个字符"
        );
        ensure!(
            !n.id.is_empty()
                && n.id.len() <= 100
                && n.id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)),
            "无效 ID"
        );
        ensure!(
            n.parents.iter().collect::<BTreeSet<_>>().len() == n.parents.len(),
            "重复关联"
        );
        ensure!(
            n.aliases.iter().collect::<BTreeSet<_>>().len() == n.aliases.len(),
            "重复别名"
        );
        ensure!((n.kind == "source") == n.material.is_some(), "无效的资料");
        if let Some(mat) = &n.material {
            ensure!(!n.parents.is_empty(), "资料至少需要一个项目");
            for link in &mat.links {
                ensure!(
                    link.position < mat.count
                        && nodes
                            .get(&link.concept)
                            .is_some_and(|c| c.kind == "concept"),
                    "无效的片段关联"
                );
            }
        }
        ensure!(
            n.aliases
                .iter()
                .all(|s| !s.trim().is_empty() && s.chars().count() <= 128),
            "别名无效"
        );
        for g in &n.groups {
            for row in g["rows"].as_array().into_iter().flatten() {
                if let Some(links) = row.get("source_ids") {
                    let ids: Vec<String> = serde_json::from_value(links.clone())?;
                    ensure!(
                        ids.iter().collect::<BTreeSet<_>>().len() == ids.len(),
                        "重复的资料链接"
                    );
                    for id in ids {
                        ensure!(
                            nodes
                                .get(&id)
                                .is_some_and(|x| x.kind == "source" && x.parents.contains(&n.id)),
                            "记录只能关联本项目的资料，请先移除不再使用的链接"
                        );
                    }
                }
            }
        }
        degrees.insert(n.id.as_str(), n.parents.len());
        for id in &n.parents {
            let p = nodes.get(id).context("上级不存在")?;
            ensure!(
                p.kind == "project" || p.kind == "concept" && n.kind == "concept",
                "项目不能属于概念"
            );
            children.entry(id).or_default().push(&n.id);
        }
    }
    let mut roots: Vec<_> = degrees
        .iter()
        .filter(|(_, v)| **v == 0)
        .map(|(&k, _)| k)
        .collect();
    let mut seen = 0;
    while let Some(id) = roots.pop() {
        seen += 1;
        for child in children.get(id).into_iter().flatten() {
            let d = degrees.get_mut(child).unwrap();
            *d -= 1;
            if *d == 0 {
                roots.push(child);
            }
        }
    }
    ensure!(seen == nodes.len(), "不能循环嵌套");
    Ok(())
}

pub fn init(db: &Connection) -> Result<()> {
    let version: i64 = db.query_row("pragma user_version", [], |r| r.get(0))?;
    ensure!(version <= 3, "数据库版本过新");
    if version == 0 {
        db.execute_batch(include_str!("../migrations/001.sql"))?;
    }
    if version < 2 {
        db.execute_batch(include_str!("../migrations/002.sql"))?;
    }
    if version < 3 {
        migration::upgrade(db)?;
    }
    Ok(())
}

fn new_id(db: &Connection) -> Result<Value> {
    Ok(json!(db.query_row(
        "SELECT lower(hex(randomblob(16)))",
        [],
        |r| r.get::<_, String>(0)
    )?))
}

fn read(db: &Connection, sql: &str, args: impl rusqlite::Params) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map(args, |r| r.get::<_, String>(0))?;
    rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}
fn revision(db: &Connection) -> Result<i64> {
    Ok(db.query_row("SELECT coalesce(max(seq),0) FROM events", [], |r| r.get(0))?)
}
fn current(db: &Connection) -> Result<State> {
    let mut state = State::new();
    for v in read(db, "SELECT body FROM nodes", [])? {
        let n: Node = serde_json::from_value(v)?;
        state.insert(n.id.clone(), n);
    }
    Ok(state)
}
fn restore(state: &mut State, delta: Value) -> Result<()> {
    for (k, v) in delta.as_object().context("事件损坏")? {
        if v.is_null() {
            state.remove(k);
        } else {
            state.insert(k.clone(), serde_json::from_value(v.clone())?);
        }
    }
    Ok(())
}

fn replay(db: &Connection, to: i64) -> Result<State> {
    let (start, mut state) = db
        .query_row(
            "SELECT seq,state FROM snapshots WHERE seq<=? ORDER BY seq DESC LIMIT 1",
            [to],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
        .map(|(i, s)| -> Result<_> { Ok((i, serde_json::from_str::<State>(&s)?)) })
        .transpose()?
        .unwrap_or_default();
    for delta in read(
        db,
        "SELECT changes FROM events WHERE seq>? AND seq<=? ORDER BY seq",
        [start, to],
    )? {
        restore(&mut state, delta)?;
    }
    Ok(state)
}

// Rebuild once from old events, then index only the newly committed delta.
// Validated ASCII node IDs can contain dots, so quote the JSON path component.
fn index_structure(db: &Connection, from: i64) -> Result<()> {
    db.execute(
        r#"INSERT OR REPLACE INTO structural_versions(id,seq)
        SELECT change.key, max(e.seq) FROM events e, json_each(e.changes) change
        WHERE e.seq >= ? AND json_remove(change.value,'$.records') IS NOT
          json_remove(json_extract(e.inverse,'$."' || change.key || '"'),'$.records')
        GROUP BY change.key"#,
        [from],
    )?;
    Ok(())
}

fn check_structure(db: &Connection, cmd: &Value, expected: i64) -> Result<()> {
    let id = string(cmd, "id")?;
    let stale: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM structural_versions WHERE id=? AND seq>?)",
        params![id, expected],
        |r| r.get(0),
    )?;
    ensure!(!stale, "版本冲突，请重新读取 {id}");
    Ok(())
}

fn commit(
    tx: rusqlite::Transaction,
    before: &State,
    after: &State,
    expected: i64,
    actor: &str,
    label: &str,
) -> Result<Value> {
    let result = write_event(&tx, before, after, expected, actor, label)?;
    tx.commit()?;
    Ok(result)
}

fn write_event(
    tx: &rusqlite::Transaction,
    before: &State,
    after: &State,
    expected: i64,
    actor: &str,
    label: &str,
) -> Result<Value> {
    validate(after)?;
    ensure!(!label.trim().is_empty() && label.len() <= 512, "请简述修改");
    ensure!(revision(tx)? == expected, "版本冲突，请重新读取");
    let mut delta = json!({});
    let mut inverse = json!({});
    for id in before.keys().chain(after.keys()).collect::<BTreeSet<_>>() {
        if before.get(id) == after.get(id) {
            continue;
        }
        delta[id] = json!(after.get(id));
        inverse[id] = json!(before.get(id));
        if let Some(node) = after.get(id) {
            tx.execute(
                "INSERT OR REPLACE INTO nodes VALUES(?,?)",
                params![id, serde_json::to_string(node)?],
            )?;
        } else {
            tx.execute("DELETE FROM nodes WHERE id=?", [id])?;
        }
    }
    ensure!(delta != json!({}), "没有变化");
    // A projection must fit in one IPC frame until state queries are paginated.
    let bytes: i64 = tx.query_row(
        "SELECT COALESCE(sum(length(CAST(body AS BLOB))),0) FROM nodes",
        [],
        |r| r.get(0),
    )?;
    ensure!(
        bytes <= 12 * 1024 * 1024,
        "项目与知识元数据超过 12 MiB，请把长文作为资料导入"
    );
    tx.execute(
        "INSERT INTO events(actor,label,changes,inverse) VALUES(?,?,?,?)",
        params![actor, label, delta.to_string(), inverse.to_string()],
    )?;
    let seq = tx.last_insert_rowid();
    index_structure(tx, seq)?;
    if seq % 100 == 0 {
        tx.execute(
            "INSERT INTO snapshots VALUES(?,?)",
            params![seq, serde_json::to_string(after)?],
        )?;
    }
    Ok(json!({"revision":seq,"changed":delta.as_object().unwrap().keys().collect::<Vec<_>>() }))
}

fn string<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .with_context(|| format!("缺少 {key}"))
}
fn apply(
    db: &Connection,
    nodes: &mut State,
    op: &Value,
    actor: &str,
    removed: &mut work::Deletions,
) -> Result<()> {
    let id = string(op, "id")?;
    let action = string(op, "action")?;
    if action == "import_source" {
        return source::import(db, nodes, op);
    }
    if action == "review" {
        return source::link(nodes, op);
    }
    if action == "create" {
        let kind = string(op, "kind")?;
        ensure!(matches!(kind, "project" | "concept"), "无效类型");
        let groups = if kind == "project" {
            work::template(db, op["template"].as_str().unwrap_or("default"))?
        } else {
            vec![]
        };
        ensure!(!nodes.contains_key(id), "ID 已存在");
        nodes.insert(
            id.into(),
            Node {
                id: id.into(),
                kind: kind.into(),
                groups,
                ..Default::default()
            },
        );
    }
    let n = nodes.get_mut(id).context("未找到项目或概念")?;
    if n.kind == "source" {
        ensure!(
            action == "edit"
                && op
                    .as_object()
                    .unwrap()
                    .keys()
                    .all(|k| matches!(k.as_str(), "parents" | "name" | "id" | "action")),
            "仅支持编辑资料标题和所属项目"
        )
    }
    match action {
        "group" | "field" | "delete_group" | "item" | "delete_item" => {
            work::apply(db, n, op, removed)?
        }
        "create" | "edit" => {
            let mut v = json!(n);
            for (k, val) in op.as_object().unwrap() {
                match k.as_str() {
                    "action" | "id" => (),
                    "template" if action == "create" && n.kind == "project" => (),
                    "kind" if action == "create" => (),
                    "name" | "description" | "status" | "parents" | "wiki" | "aliases" => {
                        v[k] = val.clone()
                    }
                    _ => bail!("不支持的字段 {k}"),
                }
            }
            *n = serde_json::from_value(v)?;
        }
        "record" => records::append(db, n, op, actor)?,
        "remove_reference" => {
            let uri = string(op, "uri")?;
            n.refs.retain(|r| r["uri"] != uri);
        }
        "reference" => {
            let uri = string(op, "uri")?.trim();
            let kind = match op.get("kind") {
                Some(_) => string(op, "kind")?,
                None if uri.to_ascii_lowercase().starts_with("https://")
                    || uri.to_ascii_lowercase().starts_with("http://") =>
                {
                    "website"
                }
                None => "other",
            };
            ensure!(
                matches!(
                    kind,
                    "website" | "document" | "codebase" | "video" | "other"
                ),
                "无效引用类型"
            );
            ensure!(!n.refs.iter().any(|r| r["uri"] == uri), "重复引用");
            n.refs
                .push(json!({"uri":uri,"title":string(op,"title")?,"kind":kind}));
        }
        _ => bail!("未知操作"),
    }
    Ok(())
}

// Keep the handoff small. Reading a transcript, the full Wiki or repository paths
// is a separate, intentional request.
fn context(nodes: &State, id: &str, revision: i64) -> Result<Value> {
    let n = nodes.get(id).context("未找到")?;
    let mut children = Vec::new();
    let mut knowledge = Vec::new();
    let mut sources = Vec::new();
    for child in nodes.values() {
        let direct = child.parents.iter().any(|p| p == id);
        if let Some(m) = &child.material {
            if direct || m.links.iter().any(|l| l.accepted && l.concept == id) {
                sources.push(
                    json!({"id":child.id, "title":child.name, "format":m.format, "count":m.count}),
                );
            }
        } else if direct {
            children.push(json!([child.id, child.name]));
            if child.kind == "concept" {
                knowledge.push(json!({"id":child.id,"name":child.name,"status":child.status}));
            }
        }
    }
    let counts = json!({"children":children.len(),"knowledge":knowledge.len(),"sources":sources.len(),"refs":n.refs.len()});
    children.truncate(24);
    knowledge.truncate(24);
    sources.truncate(12);
    let refs: Vec<_> = n
        .refs
        .iter()
        .take(12)
        .map(|r| json!({"kind":r["kind"],"title":r["title"]}))
        .collect();
    let as_note = |r: &Value| {
        json!({
            "id":r["id"], "replaces":r["replaces"], "replacedBy":r["replacedBy"],
            "kind":r["kind"], "summary":r["summary"], "next":r["next"],
            "author":r["author"], "created":r["created"]
        })
    };
    let handoff = n
        .records
        .iter()
        .rev()
        .find(|r| r["kind"] == "handoff")
        .map(as_note);
    let recent: Vec<_> = n
        .records
        .iter()
        .rev()
        .filter(|r| r["kind"] != "activity")
        .take(4)
        .map(as_note)
        .collect();
    Ok(json!({
        "revision":revision, "id":n.id, "name":n.name, "description":n.description,
        "status":n.status, "parents":n.parents, "children":children, "knowledge":knowledge,
        "sources":sources, "refs":refs, "counts":counts, "work":work::summary(n),
        "handoff":handoff, "recent":recent, "pending":work::pending(n, nodes)
    }))
}

fn page_number(p: &Value, key: &str, default: usize) -> Result<usize> {
    let Some(v) = p.get(key) else {
        return Ok(default);
    };
    let num = usize::try_from(v.as_u64().context("无效分页参数")?)?;
    ensure!(key != "limit" || num > 0, "limit 必须大于零");
    Ok(num)
}

pub fn execute(db: &mut Connection, req: Value, actor: &str) -> Result<Value> {
    execute_with_search(db, req, actor, semantic::Outcome::Unavailable)
}

fn execute_with_search(
    db: &mut Connection,
    req: Value,
    actor: &str,
    semantic: semantic::Outcome,
) -> Result<Value> {
    let op = string(&req, "method")?;
    let writing = matches!(op, "apply" | "import_source" | "undo");
    let tx = db.transaction_with_behavior(if writing {
        rusqlite::TransactionBehavior::Immediate
    } else {
        rusqlite::TransactionBehavior::Deferred
    })?;
    let db = &*tx;
    let rev = revision(db)?;
    let p = &req["args"];
    let at = if p["at"].is_null() {
        rev
    } else {
        p["at"].as_i64().context("无效版本")?
    };
    ensure!((0..=rev).contains(&at), "无效版本");
    match op {
        "revision" => return Ok(json!(rev)),
        "history" => {
            return Ok(json!(read(
                db,
                "SELECT json_object('revision',seq,'actor',actor,'label',label,'time',created) FROM events WHERE seq>? ORDER BY seq LIMIT 200",
                [p["since"].as_i64().unwrap_or(0)]
            )?));
        }
        "changes" => {
            return Ok(json!(read(
                db,
                "SELECT changes FROM events WHERE seq=?",
                [at]
            )?));
        }
        _ => (),
    }
    let mut nodes = if at == rev {
        current(db)?
    } else {
        replay(db, at)?
    };
    if matches!(op, "inspect" | "get_context" | "state") {
        for n in nodes.values_mut() {
            records::project(n);
        }
    }
    let rows: Vec<_> = nodes.values().collect();
    match op {
        "state" => Ok(
            json!({"revision":at,"nodes":rows.iter().filter(|n|n.kind!="source").collect::<Vec<_>>(),"sources":rows.iter().filter(|n|n.kind=="source").collect::<Vec<_>>(),
                "pending":rows.iter().flat_map(|n|work::pending(n,&nodes)).collect::<Vec<_>>()}),
        ),
        "read_source" => source::page(db, &nodes, p, at),
        "list_sources" => Ok(
            json!({"revision":at,"sources":rows.iter().filter(|n|n.kind=="source"&&p["project"].as_str().is_none_or(|id|n.parents.iter().any(|k|k==id))).map(|n|json!({"id":n.id,"title":n.name,"format":n.material.as_ref().unwrap().format,"count":n.material.as_ref().unwrap().count,"parents":n.parents})).collect::<Vec<_>>()}),
        ),
        "get_context" => context(&nodes, string(p, "id")?, at),
        "transcript" => source::transcript(db, &nodes, string(p, "id")?),
        "inspect" => {
            let n = nodes.get(string(p, "id")?).context("未找到")?;
            let mut node = json!(n);
            if p["include_layout"] != true {
                let fields = node.as_object_mut().unwrap();
                fields.remove("position");
                fields.remove("color");
            }
            Ok(json!({"revision":at,"node":node,"pending":work::pending(n,&nodes)}))
        }
        "search" => search::run(db, &nodes, p, at, semantic),
        "list_projects" | "list_concepts" | "match_concepts" => {
            let q = if op == "match_concepts" {
                string(p, "query")?.trim().to_lowercase()
            } else {
                String::new()
            };
            ensure!(q.len() <= 512 && !q.contains('\0'), "查询过长或无效");
            let paged = op == "list_concepts";
            let (offset, limit) = if paged {
                (
                    page_number(p, "offset", 0)?,
                    page_number(p, "limit", 50)?.min(100),
                )
            } else {
                (0, usize::MAX)
            };
            let members = if paged && p.get("project").is_some() {
                Some(search::project_members(&nodes, string(p, "project")?))
            } else {
                None
            };
            let kind = if op == "list_projects" {
                "project"
            } else {
                "concept"
            };
            let mut results:Vec<_>=rows.into_iter().filter(|n| n.kind==kind
                && members.as_ref().is_none_or(|m|m.contains(n.id.as_str()))
                && (q.is_empty() || std::iter::once(&n.name).chain(n.aliases.iter()).any(|s|s.to_lowercase().contains(&q))))
                .skip(offset).take(limit.saturating_add(1))
                .map(|n|json!({"id":n.id,"name":n.name,"kind":n.kind,"description":n.description,"parents":n.parents,"status":n.status})).collect();
            let more = results.len() > limit;
            results.truncate(limit);
            let mut response = json!({"revision":at,"results":results});
            if paged {
                response["next_offset"] = json!(more.then(|| offset + limit));
            }
            if op == "match_concepts" {
                response["chunks"] = json!([]);
            }
            Ok(response)
        }
        "apply" | "undo" | "import_source" => {
            let expected = p["revision"].as_i64().context("需要 revision")?;
            ensure!(
                (0..=rev).contains(&expected) && at == rev && (op != "undo" || expected == rev),
                "版本冲突，请重新读取"
            );
            let mut next = nodes.clone();
            let label = if op == "undo" {
                ensure!(rev > 0, "暂无历史");
                let (who, old): (String, String) =
                    tx.query_row("SELECT actor,inverse FROM events WHERE seq=?", [rev], |r| {
                        Ok((r.get(0)?, r.get(1)?))
                    })?;
                ensure!(who != "import", "不能撤销导入基线");
                restore(&mut next, serde_json::from_str(&old)?)?;
                format!("撤销 #{rev}")
            } else if op == "import_source" {
                check_structure(&tx, p, expected)?;
                source::import(&tx, &mut next, p)?;
                format!(
                    "{}资料 · {}",
                    if p["replace"] == true {
                        "更新"
                    } else {
                        "导入"
                    },
                    string(p, "title")?
                )
            } else {
                let ops = p["operations"].as_array().context("需要 operations")?;
                ensure!((1..=100).contains(&ops.len()), "一次提交 1–100 项");
                let mut removed = work::Deletions::default();
                for command in ops {
                    if command["action"] != "record" {
                        check_structure(&tx, command, expected)?;
                    }
                    apply(&tx, &mut next, command, actor, &mut removed)?;
                }
                string(p, "label")?.to_string()
            };
            let mut result = commit(tx, &nodes, &next, rev, actor, &label)?;
            let mut projects = BTreeSet::new();
            for id in result["changed"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                for n in [nodes.get(id), next.get(id)].into_iter().flatten() {
                    if n.kind == "project" {
                        projects.insert(&n.id);
                    } else if n.kind == "source" {
                        projects.extend(&n.parents);
                    }
                }
            }
            let pending: Vec<_> = projects
                .into_iter()
                .filter_map(|id| next.get(id))
                .flat_map(|n| work::pending(n, &next))
                .collect();
            result["pending"] = json!(pending);
            Ok(result)
        }
        _ => bail!("未知方法"),
    }
}
