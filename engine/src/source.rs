//! Source content is immutable. A change set points at one document and its reviewed links.
//! Index entries are never exposed unless referenced at the requested revision.
use super::*;
use sha2::{Digest, Sha256};

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Material {
    pub format: String,
    pub uri: String,
    pub digest: String,
    pub count: usize,
    pub links: Vec<Link>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Link {
    pub position: usize,
    pub concept: String,
    pub accepted: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Part {
    pub locator: String,
    pub content: String,
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn turn(text: &str) -> bool {
    let line = text.trim_start();
    [
        "用户：",
        "助手：",
        "用户:",
        "助手:",
        "User:",
        "Assistant:",
        "ChatGPT:",
        "Claude:",
        "Codex:",
        "你说：",
        "ChatGPT 说：",
        "You said:",
        "ChatGPT said:",
    ]
    .iter()
    .any(|p| {
        line.get(..p.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(p))
    })
}

// Preserve line endings, empty lines and the final partial line for local chat archives.
pub fn split(text: &str, dialog: bool) -> Vec<Part> {
    let mut parts = Vec::new();
    let mut body = String::new();
    let mut chars = 0;
    let mut start = 1;
    let flush = |body: &mut String, parts: &mut Vec<Part>, start: usize| {
        if body.is_empty() {
            return;
        }
        let locator = if dialog {
            format!("对话 · 第 {start} 行")
        } else {
            format!("第 {start} 行")
        };
        parts.push(Part {
            locator,
            content: std::mem::take(body),
        });
    };
    let mut fenced = false;
    for (i, line) in text.split_inclusive('\n').enumerate() {
        let clean = line.trim_start();
        let boundary = if dialog {
            !fenced && turn(line)
        } else {
            !fenced
                && (clean.starts_with('#')
                    || (chars >= 360 && (body.ends_with("\n\n") || body.ends_with("\r\n\r\n"))))
        };
        if boundary || chars + line.chars().count() > 900 {
            flush(&mut body, &mut parts, start);
            start = i + 1;
            chars = 0;
        }
        if clean.starts_with("\u{60}\u{60}\u{60}") || clean.starts_with("~~~") {
            fenced = !fenced
        }
        for ch in line.chars() {
            if chars == 900 {
                flush(&mut body, &mut parts, start);
                start = i + 1;
                chars = 0
            }
            body.push(ch);
            chars += 1;
        }
    }
    flush(&mut body, &mut parts, start);
    parts
}
pub fn parts(op: &Value) -> Result<Vec<Part>> {
    ensure!(
        op["content"].is_null() != op["parts"].is_null(),
        "需要正文或带定位的分段，二选一"
    );
    let list = if let Some(text) = op["content"].as_str() {
        ensure!(
            text.len() <= 4_000_000 && !text.trim().is_empty(),
            "正文为空或超过 4 MB"
        );
        split(text, op["format"] == "conversation")
    } else {
        serde_json::from_value(op["parts"].clone())?
    };
    ensure!(
        !list.is_empty() && list.len() <= 5000,
        "资料应包含 1–5000 个片段"
    );
    ensure!(
        list.iter().all(|p| !p.locator.trim().is_empty()
            && p.locator.len() <= 512
            && !p.content.is_empty()
            && p.content.len() <= 64000
            && !p.content.contains('\0')),
        "片段或定位无效，单段最大 64 KB"
    );
    ensure!(
        list.iter().any(|p| !p.content.trim().is_empty())
            && list.iter().map(|p| p.content.len()).sum::<usize>() <= 4_000_000,
        "资料为空或超过 4 MB"
    );
    Ok(list)
}
fn store(db: &Connection, parts: &[Part]) -> Result<String> {
    let key = hash(&serde_json::to_vec(parts)?);
    let mut put = db.prepare_cached("INSERT OR IGNORE INTO chunks(hash,content) VALUES(?,?)")?;
    let mut link = db.prepare_cached(
        "INSERT OR IGNORE INTO segments(document,position,locator,hash) VALUES(?,?,?,?)",
    )?;
    for (i, part) in parts.iter().enumerate() {
        let h = hash(part.content.as_bytes());
        put.execute(params![h, part.content])?;
        link.execute(params![key, i, part.locator, h])?;
    }
    Ok(key)
}
// Only unambiguous unchanged chunks retain review decisions, even if the page moved.
fn carry(db: &Connection, old: &Material, new: &str) -> Result<Vec<Link>> {
    if old.digest == new {
        return Ok(old.links.clone());
    }
    let mut query = db.prepare(
        "SELECT a.position,b.position FROM segments a JOIN segments b USING(hash)
 WHERE a.document=?1 AND b.document=?2 GROUP BY a.hash HAVING count(*)=1",
    )?;
    let positions = query
        .query_map(params![old.digest, new], |r| {
            Ok((r.get::<_, usize>(0)?, r.get::<_, usize>(1)?))
        })?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
    Ok(old
        .links
        .iter()
        .filter_map(|link| {
            positions.get(&link.position).map(|&position| Link {
                position,
                ..link.clone()
            })
        })
        .collect())
}

pub fn import(db: &Connection, nodes: &mut State, op: &Value) -> Result<()> {
    let id = string(op, "id")?;
    let project = string(op, "project")?;
    ensure!(
        nodes.get(project).is_some_and(|n| n.kind == "project"),
        "请选择已有项目"
    );
    let name = string(op, "title")?.trim();
    let format = string(op, "format")?;
    ensure!(
        matches!(format, "document" | "conversation" | "video"),
        "无效资料类型，代码请使用 reference"
    );
    let uri = op["uri"].as_str().unwrap_or("").trim();
    ensure!(uri.len() <= 4096, "来源地址过长");
    let parts = parts(op)?;
    let digest = store(db, &parts)?;
    let old = nodes.get(id);
    let mut parents = vec![project.to_string()];
    let links = if let Some(n) = old {
        let m = n.material.as_ref().context("ID 已被占用")?;
        ensure!(
            op["replace"] == true && m.format == format,
            "更新资料需要指定原 ID、相同类型和 replace"
        );
        ensure!(n.parents.contains(&project.to_string()), "资料不属于该项目");
        parents = n.parents.clone();
        carry(db, m, &digest)?
    } else {
        ensure!(op["replace"] != true, "待更新资料不存在");
        vec![]
    };
    if let Some(other) = nodes.values().find(|n| {
        n.id != id
            && n.material.as_ref().is_some_and(|m| {
                m.format == format
                    && if uri.is_empty() {
                        m.uri.is_empty() && m.digest == digest
                    } else {
                        m.uri == uri
                    }
            })
    }) {
        bail!(
            "资料已存在（{} · {}），请关联到其他项目或更新原资料",
            other.name,
            other.id
        )
    }
    let mat = Material {
        format: format.into(),
        digest,
        uri: uri.into(),
        count: parts.len(),
        links,
    };
    nodes.insert(
        id.to_owned(),
        Node {
            id: id.to_owned(),
            name: name.into(),
            parents,
            kind: "source".into(),
            material: Some(mat),
            ..Default::default()
        },
    );
    Ok(())
}

pub fn link(nodes: &mut State, op: &Value) -> Result<()> {
    let id = string(op, "id")?;
    let concept = string(op, "concept")?.to_owned();
    ensure!(
        nodes.get(&concept).is_some_and(|n| n.kind == "concept"),
        "请选择概念"
    );
    let position = op["position"].as_u64().context("缺少片段序号")? as usize;
    let m = nodes
        .get_mut(id)
        .and_then(|n| n.material.as_mut())
        .context("未知资料")?;
    ensure!(position < m.count, "无效片段序号");
    m.links
        .retain(|l| l.position != position || l.concept != concept);
    let accepted = match string(op, "review")? {
        "accept" => true,
        "reject" => false,
        "reset" => return Ok(()),
        _ => bail!("无效审核操作"),
    };
    m.links.push(Link {
        position,
        concept,
        accepted,
    });
    m.links
        .sort_by(|a, b| (a.position, &a.concept).cmp(&(b.position, &b.concept)));
    Ok(())
}

fn mentions(body: &str, name: &str) -> bool {
    let term = name.trim().to_lowercase();
    if term.is_empty() {
        return false;
    }
    if !term.is_ascii() {
        return body.contains(&term);
    }
    let word = |a: Option<char>| a.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    body.match_indices(&term).any(|(i, _)| {
        !word(body[..i].chars().next_back()) && !word(body[i + term.len()..].chars().next())
    })
}

/// Assemble a single pinned revision. Automatic splitting keeps the original
/// whitespace, so joining in order needs no invented separators.
pub fn transcript(db: &Connection, nodes: &State, id: &str) -> Result<Value> {
    let m = nodes
        .get(id)
        .and_then(|node| node.material.as_ref())
        .context("未找到资料")?;
    ensure!(m.format == "conversation", "请选择对话资料");
    let (count, text): (usize, String) = db.query_row(
        "SELECT count(*), group_concat(content, '' ORDER BY position)
         FROM segments JOIN chunks USING(hash) WHERE document=?",
        [&m.digest],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    ensure!(count == m.count, "对话片段不完整");
    Ok(json!(text))
}

pub fn page(db: &Connection, nodes: &State, p: &Value, at: i64) -> Result<Value> {
    let n = nodes.get(string(p, "id")?).context("未找到资料")?;
    let m = n.material.as_ref().context("选择的条目不是资料")?;
    let start = crate::page_number(p, "offset", 0)?;
    let limit = crate::page_number(p, "limit", 20)?.min(30);
    ensure!(start < m.count, "片段序号超出范围");
    let mut parts = read(
        db,
        "SELECT json_object('position',position,'content',content,'locator',locator) FROM segments JOIN chunks USING(hash) WHERE document=? AND position>=? ORDER BY position LIMIT ?",
        params![m.digest, start, limit],
    )?;
    let concepts: Vec<_> = nodes.values().filter(|n| n.kind == "concept").collect();
    for part in &mut parts {
        let pos = part["position"].as_u64().unwrap() as usize;
        let body = part["content"].as_str().unwrap().to_lowercase();
        let reviewed = m
            .links
            .iter()
            .filter(|l| l.position == pos)
            .collect::<Vec<_>>();
        let candidates: Vec<_> = concepts
            .iter()
            .filter(|c| {
                !reviewed.iter().any(|l| l.concept == c.id)
                    && std::iter::once(&c.name)
                        .chain(&c.aliases)
                        .any(|s| mentions(&body, s))
            })
            .map(|c| json!({"id":c.id,"name":c.name}))
            .collect();
        part["candidates"] = json!(candidates);
        part["reviewed"] = json!(reviewed);
    }
    Ok(
        json!({"revision":at,"title":n.name,"uri":m.uri,"format":m.format,"count":m.count,"parts":parts,"next_offset":(start+parts.len()<m.count).then_some(start+parts.len())}),
    )
}

// Use FTS5 for longer phrases. Trigram tokenizers need a substring fallback for short CJK terms.
pub(crate) fn search<'a>(
    db: &Connection,
    nodes: impl Iterator<Item = &'a Node>,
    p: &Value,
    query: &str,
    lexical: bool,
    mut scores: BTreeMap<(String, usize), semantic::Hit>,
    floor: f32,
) -> Result<(Vec<Value>, bool)> {
    let mut hits = vec![];
    let mut by_doc: BTreeMap<String, Vec<&Node>> = BTreeMap::new();
    for n in nodes.filter(|n| n.material.is_some()) {
        by_doc
            .entry(n.material.as_ref().unwrap().digest.clone())
            .or_default()
            .push(n);
    }
    let mut skip = p["offset"].as_u64().unwrap_or_default();
    let mut push = |doc: &str,
                    pos: usize,
                    locator: &str,
                    text: &str,
                    literal: bool,
                    hit: Option<semantic::Hit>| {
        for n in &by_doc[doc] {
            if skip > 0 {
                skip -= 1;
                continue;
            }
            if hits.len() == 50 {
                return true;
            }
            let excerpt = search::excerpt(text, query, literal, hit.map_or(0, |h| h.start));
            let mut row =
                json!({"id":n.id,"name":n.name,"position":pos,"locator":locator,"excerpt":excerpt});
            search::annotate(&mut row, literal, hit);
            hits.push(row);
        }
        false
    };
    // Restrict before ranking. Promote overlapping results, page the remaining
    // literal hits, then append semantic-only matches once per source position.
    scores.retain(|(doc, _), _| by_doc.contains_key(doc));
    let mut promoted = BTreeSet::new();
    let mut related = Vec::new();
    let mut lookup = db.prepare("SELECT locator,content FROM segments JOIN chunks USING(hash) WHERE document=? AND position=?")?;
    for ((doc, pos), hit) in search::strongest(scores, 10, floor) {
        let (locator, text): (String, String) =
            lookup.query_row(params![doc, pos], |row| Ok((row.get(0)?, row.get(1)?)))?;
        if lexical && text.to_lowercase().contains(query) {
            if push(&doc, pos, &locator, &text, true, Some(hit)) {
                return Ok((hits, true));
            }
            promoted.insert((doc, pos));
        } else {
            related.push((doc, pos, locator, text, hit));
        }
    }
    if lexical {
        let phrase = query.chars().count() >= 3;
        let sql = if phrase {
            "SELECT document,position,locator,c.content FROM chunk_search JOIN chunks c ON c.rowid=chunk_search.rowid JOIN segments USING(hash) WHERE chunk_search MATCH ?1 ORDER BY document,position"
        } else {
            "SELECT document,position,locator,content FROM chunks JOIN segments USING(hash) WHERE instr(lower(content),?1)>0 ORDER BY document,position"
        };
        let needle = if phrase {
            format!("\"{}\"", query.replace('"', "\"\""))
        } else {
            query.into()
        };
        let mut st = db.prepare(sql)?;
        let mut rows = st.query([needle])?;
        while let Some(row) = rows.next()? {
            let key: String = row.get(0)?;
            let pos: usize = row.get(1)?;
            if by_doc.contains_key(&key)
                && !promoted.contains(&(key.clone(), pos))
                && push(
                    &key,
                    pos,
                    &row.get::<_, String>(2)?,
                    &row.get::<_, String>(3)?,
                    true,
                    None,
                )
            {
                return Ok((hits, true));
            }
        }
    }
    for (doc, pos, locator, text, hit) in related {
        if push(&doc, pos, &locator, &text, false, Some(hit)) {
            return Ok((hits, true));
        }
    }
    Ok((hits, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exported_roles_are_case_insensitive_and_fences_are_literal() {
        let text =
            "user: 这段示例是什么意思？\r\n~~~\r\nAssistant: code\r\n~~~\r\nASSISTANT: 解释。";
        let parts = split(text, true);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[1].locator, "对话 · 第 5 行");
        assert_eq!(
            parts.iter().map(|p| p.content.as_str()).collect::<String>(),
            text
        );
    }

    #[test]
    fn matches_ascii_terms_without_matching_inside_identifiers() {
        assert!(mentions("学习cache。", "Cache"));
        assert!(!mentions("my_cache or cached", "Cache"));
        assert!(mentions("直接映射缓存", "缓存"));
        assert!(!mentions("hello", " "));
    }

    #[test]
    fn long_text_splits_at_unicode_boundaries_without_empty_pages() {
        for len in [899, 900, 901, 1800] {
            let original = "🌿".repeat(len);
            let parts = split(&original, false);
            assert_eq!(parts.len(), len.div_ceil(900));
            assert!(
                parts
                    .iter()
                    .all(|p| (1..=900).contains(&p.content.chars().count()))
            );
            assert_eq!(
                parts.iter().map(|p| p.content.as_str()).collect::<String>(),
                original
            );
        }
    }
}
