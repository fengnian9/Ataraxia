use crate::semantic::{self, Hit, Outcome};
use crate::{Node, State, source, string};
use anyhow::{Result, ensure};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub fn parameters(p: &Value) -> Result<(&str, &str)> {
    let query = string(p, "query")?.trim();
    ensure!(
        query.len() <= 512 && !query.contains('\0'),
        "查询过长或无效"
    );
    let mode = if p["mode"].is_null() {
        "hybrid"
    } else {
        string(p, "mode")?
    };
    ensure!(
        matches!(mode, "hybrid" | "keyword" | "semantic"),
        "无效搜索模式"
    );
    Ok((query, mode))
}

pub fn exact(db: &Connection, p: &Value, q: &str) -> Result<bool> {
    // A name in a different project must not suppress scoped semantic results.
    if p["project"].is_string() {
        return Ok(false);
    }
    if let Some(at) = p["at"].as_i64()
        && at != crate::revision(db)?
    {
        return Ok(false);
    }
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM nodes WHERE json_extract(body,'$.name')=?1 COLLATE NOCASE
         OR EXISTS(SELECT 1 FROM json_each(body,'$.aliases') WHERE value=?1 COLLATE NOCASE))",
        [q],
        |r| r.get(0),
    )?)
}

// Follow children only. A shared concept must not pull in its other parents.
pub(super) fn project_members<'a>(nodes: &'a State, project: &'a str) -> BTreeSet<&'a str> {
    let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for n in nodes.values() {
        for parent in &n.parents {
            children.entry(parent).or_default().push(&n.id);
        }
    }
    let mut members = BTreeSet::new();
    if nodes.get(project).is_some_and(|n| n.kind == "project") {
        let mut pending = vec![project];
        while let Some(id) = pending.pop() {
            if members.insert(id) {
                pending.extend(children.remove(id).unwrap_or_default());
            }
        }
    }
    members
}

// E5 cosines vary in baseline with query and language. Hybrid mode demands
// separation from unrelated labels. Explicit semantic search is exploratory.
pub fn strongest<K: Ord>(hits: BTreeMap<K, Hit>, limit: usize, floor: f32) -> Vec<(K, Hit)> {
    let best = hits.values().map(|h| h.score).fold(0.0, f32::max);
    let threshold = (best - 0.018).max(floor);
    let mut hits: Vec<_> = hits
        .into_iter()
        .filter(|(_, h)| h.score >= threshold)
        .collect();
    hits.sort_by(|a, b| b.1.score.total_cmp(&a.1.score));
    hits.truncate(limit);
    hits
}

pub fn annotate(value: &mut Value, literal: bool, hit: Option<Hit>) {
    value["matchKind"] = json!(match (literal, hit.is_some()) {
        (true, true) => "both",
        (false, true) => "semantic",
        _ => "keyword",
    });
    if let Some(h) = hit {
        value["score"] = json!(h.score);
    }
}

pub fn excerpt(text: &str, query: &str, literal: bool, start: usize) -> String {
    let start = if literal {
        let lower = text.to_lowercase();
        let idx = lower.find(query).unwrap_or_default();
        lower[..idx].chars().count().saturating_sub(40)
    } else {
        text[..text.floor_char_boundary(start)].chars().count()
    };
    text.chars().skip(start).take(140).collect()
}

fn keyword_rank(n: &Node, q: &str) -> Option<u8> {
    let names = std::iter::once(&n.name).chain(&n.aliases);
    if names.clone().any(|s| s.to_lowercase() == q) {
        return Some(0);
    }
    let matches = |s: &str| s.to_lowercase().contains(q);
    if names.clone().any(|s| matches(s)) {
        return Some(1);
    }
    (matches(&n.description)
        || matches(&n.wiki)
        || n.groups.iter().any(|g| matches(&g.to_string()))
        || n.records.iter().any(|r| {
            ["summary", "next"]
                .iter()
                .any(|k| r[k].as_str().is_some_and(matches))
        }))
    .then_some(2)
}

pub fn run(db: &Connection, nodes: &State, p: &Value, at: i64, outcome: Outcome) -> Result<Value> {
    let (query, requested) = parameters(p)?;
    let q = query.to_lowercase();
    // A concurrent write may have advanced the main DB since inference began.
    let (status, scores) = match outcome {
        _ if requested == "keyword" => ("disabled", None),
        Outcome::Exact => ("exact", None),
        Outcome::Ready(scores) if scores.at == at => ("ready", Some(scores)),
        Outcome::Ready(_) | Outcome::Indexing => ("indexing", None),
        Outcome::Unavailable => ("unavailable", None),
    };
    let mode = if scores.is_some() {
        requested
    } else {
        "keyword"
    };
    let lexical = mode != "semantic";
    let mut scores = scores.unwrap_or_default();
    let baseline = if lexical && scores.nodes.len() >= 12 {
        scores.nodes.values().map(|h| h.score).sum::<f32>() / scores.nodes.len() as f32
    } else {
        0.0
    };
    let floor = if lexical { 0.775 } else { 0.75 };
    let members = if p["project"].is_null() {
        None
    } else {
        Some(project_members(nodes, string(p, "project")?))
    };
    let visible = |id: &str| members.as_ref().is_none_or(|set| set.contains(id));
    scores.nodes.retain(|id, _| visible(id));
    let nearest: BTreeMap<_, _> = strongest(scores.nodes, 5, (baseline + 0.040).max(floor))
        .into_iter()
        .collect();
    let mut found = Vec::new();
    for n in nodes.values().filter(|n| visible(&n.id)) {
        let rank = if lexical { keyword_rank(n, &q) } else { None };
        let hit = nearest.get(&n.id).copied();
        if rank.is_none() && hit.is_none() {
            continue;
        }
        let mut value = json!({"id":n.id,"name":n.name,"kind":n.kind,"description":n.description,"parents":n.parents});
        annotate(&mut value, rank.is_some(), hit);
        if let Some(h) = hit
            && h.field != 0
            && let Some(text) = semantic::passages(n).nth(h.field)
        {
            value["excerpt"] = json!(excerpt(&text, &q, false, h.start));
        }
        found.push((rank.unwrap_or(2), hit.map_or(0.0, |h| h.score), value));
    }
    found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.total_cmp(&a.1)));
    let results: Vec<_> = found.into_iter().map(|(_, _, v)| v).collect();
    let offset = crate::page_number(p, "offset", 0)?;
    let (chunks, more) = source::search(
        db,
        nodes.values().filter(|n| visible(&n.id)),
        p,
        &q,
        lexical,
        scores.chunks,
        (baseline + 0.032).max(floor),
    )?;
    Ok(
        json!({"revision":at, "mode":mode, "semanticStatus":status, "results":results, "chunks":chunks, "hasMore":more,"next_offset":more.then(||offset+chunks.len())}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::semantic::Scores;

    #[test]
    fn stale_scores_and_missing_models_preserve_keywords() -> Result<()> {
        let db = Connection::open_in_memory()?;
        crate::init(&db)?;
        let node = Node {
            id: "c".into(),
            name: "缓存".into(),
            ..Default::default()
        };
        let nodes = State::from([(node.id.clone(), node)]);
        for outcome in [Outcome::Unavailable, Outcome::Ready(Scores::default())] {
            let r = run(
                &db,
                &nodes,
                &json!({"query":"缓存","mode":"semantic"}),
                1,
                outcome,
            )?;
            assert_eq!(r["mode"], "keyword");
            assert_eq!(r["results"][0]["id"], "c");
            assert_eq!(r["results"][0]["matchKind"], "keyword");
        }
        assert!(parameters(&json!({"query":"c", "mode":"unknown"})).is_err());
        Ok(())
    }

    #[test]
    fn promoted_hits_do_not_repeat_across_pages() -> Result<()> {
        let mut db = Connection::open_in_memory()?;
        crate::init(&db)?;
        let parts: Vec<_> = (0..51)
            .map(|i| json!({"locator": i.to_string(), "content": format!("Cache {i}")}))
            .collect();
        crate::execute(
            &mut db,
            json!({"method":"apply","args":{"revision":0,"label":"test","operations":[
                {"id":"p","action":"create","name":"Course","kind":"project"},
                {"id":"s","action":"import_source","project":"p","format":"document","parts":parts,"title":"Notes"}
            ]}}),
            "desktop",
        )?;
        let nodes = crate::current(&db)?;
        let digest = &nodes["s"].material.as_ref().unwrap().digest;
        let page = |offset| {
            let mut scores = Scores {
                at: 1,
                ..Default::default()
            };
            scores.chunks.insert(
                (digest.clone(), 50),
                Hit {
                    score: 0.95,
                    start: 0,
                    field: 0,
                },
            );
            run(
                &db,
                &nodes,
                &json!({"query":"cache","offset":offset}),
                1,
                Outcome::Ready(scores),
            )
        };
        let first = page(0)?;
        assert_eq!(first["chunks"][0]["position"], 50);
        assert_eq!(first["chunks"][0]["matchKind"], "both");
        assert_eq!(first["hasMore"], true);
        let last = page(50)?;
        assert_eq!(last["chunks"].as_array().unwrap().len(), 1);
        assert_eq!(last["chunks"][0]["position"], 49);
        assert_eq!(last["hasMore"], false);
        Ok(())
    }
}
