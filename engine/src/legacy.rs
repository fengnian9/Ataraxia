use super::*;
use rusqlite::OpenFlags;

pub fn import(db: &mut Connection, path: &std::path::Path) -> Result<Value> {
    ensure!(revision(db)? == 0, "只允许导入空库");
    let old = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    old.execute_batch("BEGIN")?;
    let body: String = old.query_row("SELECT body FROM workspace WHERE id=1", [], |r| r.get(0))?;
    let w: Value = serde_json::from_str(&body)?;
    let mut nodes = State::new();
    for (i, p) in w["items"]
        .as_array()
        .context("缺少项目")?
        .iter()
        .enumerate()
    {
        if p["demo"] == true {
            continue;
        }
        let id = format!("p{i}");
        let parents: Vec<usize> =
            serde_json::from_value(p.get("parents").cloned().unwrap_or(json!([])))?;
        let records = read(
            &old,
            "SELECT json_object('kind',kind,'summary',summary,'next',next,'author',author,'created',created,'source',source,'id',id,'replaces',replaces) FROM records WHERE project=? ORDER BY id",
            [i],
        )?;
        let refs = read(
            &old,
            "SELECT json_object('id',id,'uri',uri,'title',title,'kind',case when uri like '%.java' then 'codebase' else 'document' end) FROM sources WHERE project=? ORDER BY id",
            [i],
        )?;
        nodes.insert(
            id.clone(),
            Node {
                id,
                kind: "project".into(),
                name: string(p, "name")?.into(),
                description: p["desc"].as_str().unwrap_or_default().into(),
                parents: parents.iter().map(|i| format!("p{i}")).collect(),
                groups: serde_json::from_value(p["groups"].clone())?,
                records,
                refs,
                color: p["color"].as_str().unwrap_or_default().into(),
                position: Some([
                    p["x"].as_f64().unwrap_or_default(),
                    p["y"].as_f64().unwrap_or_default(),
                ]),
                status: p["status"].as_u64().unwrap_or(0) as u8,
                ..Default::default()
            },
        );
    }
    for (i, t) in w["graph"]["topics"]
        .as_array()
        .context("需要包含自定义图谱的原型库")?
        .iter()
        .enumerate()
    {
        let parents: Vec<usize> = serde_json::from_value(t[5].clone())?;
        let parents: Vec<_> = parents
            .iter()
            .map(|k| format!("p{k}"))
            .filter(|key| nodes.contains_key(key))
            .collect();
        if parents.is_empty() {
            continue;
        }
        let root = format!("c{i}");
        let mut add = |id: String,
                       name: &Value,
                       key: String,
                       status: &Value,
                       parents: Vec<String>|
         -> Result<()> {
            nodes.insert(
                id.clone(),
                Node {
                    id,
                    kind: "concept".into(),
                    name: name.as_str().context("缺少概念名称")?.into(),
                    parents,
                    wiki: w["wiki"][key].as_str().unwrap_or_default().into(),
                    status: status.as_u64().unwrap_or_default() as u8,
                    ..Default::default()
                },
            );
            Ok(())
        };
        add(
            root.clone(),
            &t[0],
            format!("{i}.-1"),
            &w["levels"][i],
            parents,
        )?;
        for (j, name) in w["graph"]["children"][i]
            .as_array()
            .context("无效子概念")?
            .iter()
            .enumerate()
        {
            let key = format!("{i}.{j}");
            add(
                format!("{root}.{j}"),
                name,
                key.clone(),
                &w["sublevels"][key],
                vec![root.clone()],
            )?;
        }
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    transfer(&old, &tx, &mut nodes)?;
    migration::normalize(&tx, &mut nodes)?;
    commit(tx, &State::new(), &nodes, 0, "import", "从原型导入基线")
}

// Only migrate references belonging to the original imported projects. Never read local code.
fn transfer(old: &Connection, db: &Connection, nodes: &mut State) -> Result<()> {
    let docs = read(
        old,
        "SELECT json_object('id',id,'project',project,'title',title,'uri',uri) FROM sources WHERE lower(uri) NOT LIKE '%.java'",
        [],
    )?;
    for doc in docs {
        let project = format!("p{}", doc["project"]);
        let source = doc["id"].as_i64().context("无效资料 ID")?;
        let id = format!("doc-{source}");
        if nodes.contains_key(&id) {
            continue;
        }
        let Some(n) = nodes.get(&project) else {
            continue;
        };
        if !n
            .refs
            .iter()
            .any(|r| r["id"] == source && r["uri"] == doc["uri"] && r["kind"] == "document")
        {
            continue;
        }
        let parts = read(
            old,
            "SELECT json_object('locator',locator,'content',content) FROM chunks WHERE source=? ORDER BY position",
            [source],
        )?;
        if parts.is_empty() {
            continue;
        }
        let format = if doc["uri"].as_str().is_some_and(|u| u.starts_with("chat:")) {
            "conversation"
        } else {
            "document"
        };
        source::import(
            db,
            nodes,
            &json!({"project":project,"id":id,"title":doc["title"],"uri":doc["uri"],"format":format,"parts":parts}),
        )?;
        nodes
            .get_mut(&project)
            .unwrap()
            .refs
            .retain(|r| r["id"] != source);
        for link in read(
            old,
            "SELECT DISTINCT json_object('position',position,'concept',concept) FROM evidence WHERE source=?",
            [source],
        )? {
            let candidates: Vec<_> = nodes
                .values()
                .filter(|n| n.kind == "concept" && link["concept"] == n.name)
                .map(|n| n.id.clone())
                .collect();
            if let [concept] = candidates.as_slice() {
                source::link(
                    nodes,
                    &json!({"id":id,"position":link["position"],"concept":concept,"review":"accept"}),
                )?;
            }
        }
    }
    Ok(())
}

/// Add source text to an existing v1 import, keeping later user edits.
pub fn enrich(db: &mut Connection, path: &std::path::Path) -> Result<()> {
    let old = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    old.execute_batch("BEGIN")?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let before = current(&tx)?;
    let mut next = before.clone();
    transfer(&old, &tx, &mut next)?;
    migration::normalize(&tx, &mut next)?;
    if next != before {
        let expected = revision(&tx)?;
        commit(
            tx,
            &before,
            &next,
            expected,
            "import",
            "补齐原型讲义与知识关联",
        )?;
    }
    Ok(())
}
