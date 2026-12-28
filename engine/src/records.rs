use super::*;

// A decision can only supersede an earlier live decision within this project.
// Checking in append order rules out forward references, forks and cycles.
pub(super) fn validate(n: &Node) -> Result<()> {
    let mut seen = BTreeSet::new();
    let mut active = BTreeSet::new();
    for r in &n.records {
        let id = &r["id"];
        ensure!(
            (id.is_string() || id.is_i64()) && seen.insert(id.to_string()),
            "无效或重复记录 ID"
        );
        if !r["replaces"].is_null() {
            ensure!(
                n.kind == "project"
                    && r["kind"] == "decision"
                    && active.remove(&r["replaces"].to_string()),
                "原决策不存在或已被取代"
            );
        }
        if r["kind"] == "decision" {
            active.insert(id.to_string());
        }
    }
    Ok(())
}

pub(super) fn append(db: &Connection, n: &mut Node, op: &Value, actor: &str) -> Result<()> {
    let kind = string(op, "kind")?;
    ensure!(
        matches!(kind, "decision" | "worklog" | "handoff"),
        "无效记录类型"
    );
    let now: String = db.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| {
        r.get(0)
    })?;
    let mut r = json!({"id":new_id(db)?,"created":now,"kind":kind,"summary":string(op,"summary")?,"next":op["next"].as_str().unwrap_or(""),"author":actor});
    if let Some(id) = op.get("replaces") {
        ensure!(id.is_string() || id.is_i64(), "无效决策 ID");
        r["replaces"] = id.clone();
    }
    n.records.push(r);
    validate(n)
}

// Only on read projections. The event log stores the forward link alone.
pub(super) fn project(n: &mut Node) {
    let successors: BTreeMap<_, _> = n
        .records
        .iter()
        .filter(|r| !r["replaces"].is_null())
        .map(|r| (r["replaces"].to_string(), r["id"].clone()))
        .collect();
    for r in &mut n.records {
        if let Some(id) = successors.get(&r["id"].to_string()) {
            r["replacedBy"] = id.clone();
        }
    }
}
