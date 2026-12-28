use super::*;

// This runs inside the caller's write transaction, after any source transfer.
pub(super) fn normalize(db: &Connection, nodes: &mut State) -> Result<()> {
    let docs: BTreeMap<_, _> = nodes
        .values()
        .filter(|n| n.kind == "source")
        .map(|n| (n.id.clone(), n.parents.clone()))
        .collect();
    for n in nodes.values_mut() {
        for record in &mut n.records {
            ensure!(record.is_object(), "无效记录");
            if record["id"].is_null() {
                record["id"] = new_id(db)?;
            }
            if record["next"].is_null() {
                record["next"] = json!("");
            }
            match record["kind"].as_str() {
                Some("worklogs") => record["kind"] = json!("worklog"),
                Some("decisions") => record["kind"] = json!("decision"),
                Some("handoffs") => record["kind"] = json!("handoff"),
                _ => (),
            }
            record
                .as_object_mut()
                .context("无效记录")?
                .remove("replacedBy");
        }
        records::validate(n)?;
        for group in &mut n.groups {
            ensure!(group.is_object(), "无效集合");
            if group["gid"].is_null() {
                group["gid"] = new_id(db)?;
            }
            for row in group["rows"].as_array_mut().context("无效集合")? {
                ensure!(row.is_object(), "无效行");
                if row["rid"].is_null() {
                    row["rid"] = new_id(db)?;
                }
                let rid = string(row, "rid")?.to_owned();
                let legacy = row.as_object_mut().context("无效行")?.remove("sources");
                // A v1 project may be initialized before enrich transfers its documents.
                let retry: Option<String> = db
                    .query_row(
                        "SELECT sources FROM migration_issues WHERE project=? AND rid=?",
                        params![n.id, rid],
                        |r| r.get(0),
                    )
                    .optional()?;
                let raw = match (legacy, retry) {
                    (Some(v), _) => v,
                    (None, Some(v)) if row.get("source_ids").is_none() => serde_json::from_str(&v)?,
                    _ => continue,
                };
                let mut links = Vec::new();
                let mut missing = Vec::new();
                for source in raw.as_array().context("旧资料列表无效")? {
                    let id = format!("doc-{source}");
                    if source.is_u64() && docs.get(&id).is_some_and(|p| p.contains(&n.id)) {
                        if !links.contains(&id) {
                            links.push(id);
                        }
                    } else {
                        missing.push(source);
                    }
                }
                if row.get("source_ids").is_none() && !links.is_empty() {
                    row["source_ids"] = json!(links);
                }
                if missing.is_empty() {
                    db.execute(
                        "DELETE FROM migration_issues WHERE project=? AND rid=?",
                        params![n.id, rid],
                    )?;
                } else {
                    db.execute("INSERT OR REPLACE INTO migration_issues(project,rid,sources) VALUES(?,?,?)",
                        params![n.id,rid,json!(missing).to_string()])?;
                }
            }
        }
    }
    Ok(())
}

pub(super) fn upgrade(db: &Connection) -> Result<()> {
    let tx = rusqlite::Transaction::new_unchecked(db, rusqlite::TransactionBehavior::Immediate)?;
    if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 2 {
        tx.execute_batch(include_str!("../migrations/003.sql"))?;
        index_structure(&tx, 0)?;
        let before = current(&tx)?;
        let mut after = before.clone();
        normalize(&tx, &mut after)?;
        if before != after {
            write_event(
                &tx,
                &before,
                &after,
                revision(&tx)?,
                "import",
                "v3 · 迁移资料链接和记录",
            )?;
        }
        tx.pragma_update(None, "user_version", 3)?;
    }
    tx.commit()?;
    Ok(())
}
