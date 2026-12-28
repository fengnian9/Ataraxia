use super::*;
fn check_title(s: &str) -> Result<()> {
    ensure!(
        !s.trim().is_empty() && s.chars().count() <= 128,
        "名称应为 1–128 个字符"
    );
    Ok(())
}

pub fn template(db: &Connection, name: &str) -> Result<Vec<Value>> {
    let list: &[&str] = match name {
        "course" => &["目标", "讲义", "实验", "作业", "考试"],
        "software" => &["目标", "里程碑", "任务", "问题", "发布"],
        "research" => &["论文", "问题", "实验", "结果"],
        "blank" => &[],
        "default" => &["目标", "里程碑", "任务"],
        _ => bail!("无效项目模板"),
    };
    list.iter()
        .map(|title| Ok(json!({"gid":new_id(db)?,"title":title,"fields":[],"rows":[]})))
        .collect()
}

#[derive(Default)]
pub(super) struct Deletions {
    projects: BTreeSet<String>,
    groups: BTreeSet<(String, String)>,
}

fn resolve(
    list: &[Value],
    op: &Value,
    index: &str,
    key: &str,
    shifted: bool,
) -> Result<Option<usize>> {
    let pos = op
        .get(index)
        .map(|v| v.as_u64().with_context(|| format!("需要 {index} 序号")))
        .transpose()?;
    if op.get(key).is_some() {
        let id = string(op, key)?;
        let i = list
            .iter()
            .position(|v| v[key] == id)
            .with_context(|| format!("未找到 {key}"))?;
        ensure!(pos.is_none_or(|p| p == i as u64), "{key} 与 {index} 不一致");
        return Ok(Some(i));
    }
    if let Some(i) = pos {
        ensure!(!shifted, "同一列表删除后请用 {key} 定位");
        ensure!(i < list.len() as u64, "无效 {index}");
        return Ok(Some(i as usize));
    }
    Ok(None)
}

fn valid_date(s: &str) -> bool {
    if s.len() != 10
        || !s.is_ascii()
        || !s
            .bytes()
            .enumerate()
            .all(|(i, b)| matches!(i, 4 | 7) || b.is_ascii_digit())
    {
        return false;
    }
    let (Ok(y), Ok(m), Ok(d)) = (
        s[..4].parse::<u32>(),
        s[5..7].parse::<usize>(),
        s[8..].parse::<u32>(),
    ) else {
        return false;
    };
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    s.as_bytes()[4] == b'-'
        && s.as_bytes()[7] == b'-'
        && y > 0
        && m > 0
        && m <= 12
        && d > 0
        && d <= [
            0,
            31,
            28 + u32::from(leap),
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ][m]
}

pub(super) fn apply(
    db: &Connection,
    n: &mut Node,
    op: &Value,
    removed: &mut Deletions,
) -> Result<()> {
    ensure!(n.kind == "project", "请先选择项目");
    let group = resolve(
        &n.groups,
        op,
        "group",
        "gid",
        removed.projects.contains(&n.id),
    )?;
    match string(op, "action")? {
        "group" => {
            let title = string(op, "title")?.trim();
            check_title(title)?;
            if let Some(i) = group {
                n.groups[i]["title"] = json!(title)
            } else {
                n.groups
                    .push(json!({"gid":new_id(db)?,"title":title,"rows":[],"fields":[]}));
            }
        }
        "delete_group" => {
            let i = group.context("缺少 group 或 gid")?;
            removed.projects.insert(n.id.clone());
            n.groups.remove(i);
        }
        "field" => {
            let g = &mut n.groups[group.context("缺少 group 或 gid")?];
            let title = string(op, "title")?.trim();
            check_title(title)?;
            let kind = string(op, "kind")?;
            ensure!(matches!(kind, "number" | "date" | "text"), "无效字段类型");
            let fields = g["fields"].as_array_mut().context("字段无效")?;
            ensure!(
                !["状态", "名称", "备注"].contains(&title)
                    && !fields.iter().any(|f| f["title"]
                        .as_str()
                        .is_some_and(|s| s.to_lowercase() == title.to_lowercase())),
                "字段已存在"
            );
            fields.push(json!({"title":title,"type":kind}));
        }
        "item" | "delete_item" => {
            let g = &mut n.groups[group.context("缺少 group 或 gid")?];
            let fields = g["fields"].as_array().context("无效的字段")?.clone();
            let key = (n.id.clone(), string(g, "gid")?.to_owned());
            let rows = g["rows"].as_array_mut().context("无效集合")?;
            let i = resolve(rows, op, "row", "rid", removed.groups.contains(&key))?;
            if op["action"] == "delete_item" {
                removed.groups.insert(key);
                rows.remove(i.context("缺少 row 或 rid")?);
                return Ok(());
            }
            let mut row = match i {
                Some(idx) => rows[idx].clone(),
                None => json!({"rid":new_id(db)?,"status":0,"notes":"","values":[]}),
            };
            if op.get("kind").is_some() {
                ensure!(
                    matches!(string(op, "kind")?, "lecture" | "task"),
                    "无效记录类型"
                );
            }
            for key in ["name", "status", "notes", "values", "source_ids", "kind"] {
                if let Some(v) = op.get(key) {
                    row[key] = v.clone()
                }
            }
            check_title(string(&row, "name")?)?;
            ensure!(
                row["status"].as_u64().is_some_and(|s| s <= 2) && row["notes"].is_string(),
                "无效状态或备注"
            );
            let values = row["values"].as_array().context("自定义字段值应为数组")?;
            ensure!(values.len() <= fields.len(), "多余的字段值");
            for (v, f) in values.iter().zip(fields.iter()) {
                let s = v.as_str().context("字段值应为文本")?;
                if !s.is_empty() {
                    match f["type"].as_str() {
                        Some("number") => {
                            ensure!(s.parse::<f64>().is_ok_and(f64::is_finite), "请输入数字")
                        }
                        Some("date") => ensure!(valid_date(s), "请输入有效日期"),
                        _ => (),
                    }
                }
            }
            if let Some(idx) = i {
                rows[idx] = row
            } else {
                rows.push(row)
            }
        }
        _ => bail!("未知集合操作"),
    }
    let mut titles = BTreeSet::new();
    for g in &n.groups {
        ensure!(
            titles.insert(string(g, "title")?.trim().to_lowercase()),
            "集合名称重复"
        )
    }
    Ok(())
}

fn lecture(group: &Value, row: &Value) -> bool {
    if let Some(kind) = row["kind"].as_str() {
        return kind == "lecture";
    }
    // Older projects also keep numbered lectures in ordinary task collections.
    let name = row["name"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let title = group["title"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    matches!(title.as_str(), "讲义" | "lectures" | "lecture")
        || name
            .strip_prefix("lecture")
            .is_some_and(|s| s.trim_start().starts_with(|c: char| c.is_ascii_digit()))
        || name.strip_prefix('第').is_some_and(|s| {
            s.split_once('讲').is_some_and(|(number, _)| {
                !number.is_empty()
                    && number
                        .chars()
                        .all(|c| c.is_ascii_digit() || "一二三四五六七八九十百零".contains(c))
            })
        })
}

// Derive gaps from the selected revision. No queue, extra events or mastery writes.
pub fn pending(n: &Node, nodes: &State) -> Vec<Value> {
    let mut gaps = Vec::new();
    for (group, g) in n.groups.iter().enumerate() {
        for (row, r) in g["rows"].as_array().into_iter().flatten().enumerate() {
            if r["status"] != 2 || !lecture(g, r) {
                continue;
            }
            let ids = r["source_ids"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            let missing: Vec<_> = ids
                .iter()
                .filter(|id| {
                    !id.as_str()
                        .and_then(|id| nodes.get(id))
                        .and_then(|n| n.material.as_ref())
                        .is_some_and(|m| m.links.iter().any(|link| link.accepted))
                })
                .collect();
            let code = if ids.is_empty() {
                "missing_source"
            } else if !missing.is_empty() {
                "missing_concepts"
            } else {
                continue;
            };
            gaps.push(json!({"project":n.id,"group":group,"gid":g["gid"],"rid":r["rid"],"row":row,"name":r["name"],"code":code,"source_ids":missing}));
        }
    }
    gaps
}

pub fn summary(n: &Node) -> Value {
    let mut pending = vec![];
    let mut total = 0;
    let mut done = 0;
    for (group, g) in n.groups.iter().enumerate() {
        for (row, r) in g["rows"].as_array().into_iter().flatten().enumerate() {
            total += 1;
            if r["status"] == 2 {
                done += 1
            } else if pending.len() < 8 {
                let mut task = json!({"group":group,"gid":g["gid"],"rid":r["rid"],"collection":g["title"],"row":row,"name":r["name"],"status":r["status"]});
                if let Some(ids) = r["source_ids"].as_array().filter(|v| !v.is_empty()) {
                    task["source_ids"] = json!(ids);
                }
                pending.push(task);
            }
        }
    }
    json!({"total":total,"done":done,"open":pending})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_calendar_dates_and_ascii_format() {
        for date in ["2000-02-29", "2028-02-29", "2026-12-31"] {
            assert!(valid_date(date));
        }
        for date in [
            "1900-02-29",
            "2026-04-31",
            "0000-01-01",
            "2026-+1-01",
            "2026-12-00",
            "2026-13-01",
            "年月日",
        ] {
            assert!(!valid_date(date), "{date}");
        }
    }
}
