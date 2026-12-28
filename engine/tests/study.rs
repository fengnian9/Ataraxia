use ataraxia::{execute, init};
use rusqlite::Connection;
use serde_json::{Value, json};
fn call(c: &mut Connection, method: &str, args: Value) -> anyhow::Result<Value> {
    execute(c, json!({"method":method,"args":args}), "test")
}
fn batch(c: &mut Connection, revision: i64, operations: Value) -> anyhow::Result<Value> {
    call(
        c,
        "apply",
        json!({"revision":revision,"label":"test","operations":operations}),
    )
}
fn setup() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    init(&db).unwrap();
    batch(
        &mut db,
        0,
        json!([
 {"action":"create","kind":"project","name":"体系结构","id":"p","template":"course"},
 {"action":"create","kind":"concept","name":"缓存","aliases":["Cache"],"id":"c","parents":["p"]}]),
    )
    .unwrap();
    db
}

#[test]
fn references_distinguish_links_from_repositories() {
    let mut db = setup();
    batch(&mut db, 1, json!([
        {"id":"p","action":"reference","title":"课程","uri":"https://example.org/course"},
        {"id":"p","action":"reference","title":"代码","kind":"codebase","uri":"https://example.org/repo"},
        {"id":"p","action":"reference","title":"附件","uri":"./local/file"}
    ])).unwrap();
    let ctx = call(&mut db, "get_context", json!({"id":"p"})).unwrap();
    assert_eq!(ctx["refs"][0]["kind"], "website");
    assert_eq!(ctx["refs"][1]["kind"], "codebase");
    assert_eq!(ctx["refs"][2]["kind"], "other");
    assert!(
        batch(
            &mut db,
            2,
            json!([
                {"id":"p","action":"reference","kind":"worklog","title":"bad","uri":"bad"}
            ])
        )
        .is_err()
    );
}

#[test]
fn lecture_progress_survives_missing_evidence_and_tracks_reviews() {
    let mut db = setup();
    let result = batch(
        &mut db,
        1,
        json!([
            {"id":"p","action":"item","group":2,"name":"Lecture 7 · Architecture","status":2},
            {"id":"p","action":"item","group":2,"name":"Project 1","status":2},
            {"id":"p","action":"reference","title":"课程","uri":"https://example.org/course"}
        ]),
    )
    .unwrap();
    assert_eq!(result["pending"].as_array().unwrap().len(), 1);
    assert_eq!(result["pending"][0]["code"], "missing_source");
    let ctx = call(&mut db, "get_context", json!({"id":"p"})).unwrap();
    assert_eq!(ctx["pending"], result["pending"]);
    assert_eq!(ctx["work"]["done"], 2);
    assert!(
        batch(
            &mut db,
            2,
            json!([
                {"id":"p","action":"item","group":2,"row":0,"source_ids":["missing"]}
            ])
        )
        .is_err()
    );
    let result = batch(&mut db,2,json!([
        {"id":"notes","action":"import_source","project":"p","title":"Notes","format":"document","content":"缓存"},
        {"id":"p","action":"item","group":2,"row":0,"source_ids":["notes"]},
        {"id":"notes","action":"review","position":0,"concept":"c","review":"reject"}
    ])).unwrap();
    assert_eq!(result["pending"][0]["code"], "missing_concepts");
    let done = batch(
        &mut db,
        3,
        json!([
            {"id":"notes","action":"review","position":0,"concept":"c","review":"accept"}
        ]),
    )
    .unwrap();
    assert_eq!(done["pending"], json!([]));
    assert_eq!(
        call(&mut db, "inspect", json!({"id":"c"})).unwrap()["node"]["status"],
        0
    );
    assert_eq!(
        call(&mut db, "inspect", json!({"id":"p","at":3})).unwrap()["pending"],
        result["pending"]
    );
    assert_eq!(
        call(&mut db, "undo", json!({"revision":4})).unwrap()["pending"],
        result["pending"]
    );
}

#[test]
fn lossless_chat_and_full_text_search() {
    let mut db = setup();
    let original = format!(
        "用户：什么是缓存？\r\n\r\n助手：Cache 🙂\n{}\nUser: cached",
        "中国🙂".repeat(800)
    );
    let req = json!({"id":"doc","project":"p","title":"笔记","format":"conversation","content":original,"revision":1});
    call(&mut db, "import_source", req.clone()).unwrap();
    let page = call(&mut db, "read_source", json!({"id":"doc"})).unwrap();
    assert_eq!(
        page["parts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["content"].as_str().unwrap())
            .collect::<String>(),
        original
    );
    assert_eq!(page["parts"][0]["candidates"][0]["id"], "c");
    assert_eq!(page["parts"][1]["candidates"][0]["id"], "c");
    assert_eq!(
        page["parts"].as_array().unwrap().last().unwrap()["candidates"],
        json!([])
    );
    for q in ["缓存", "是缓存", "CACHE", "中国🙂", "🙂"] {
        let hits = call(&mut db, "search", json!({"query":q})).unwrap();
        assert_eq!(hits["chunks"][0]["id"], "doc", "{q}");
    }
    let mut dup = req;
    dup["id"] = json!("dup");
    dup["revision"] = json!(2);
    assert!(call(&mut db, "import_source", dup.clone()).is_err());
    let mut other = dup;
    other["uri"] = json!("elsewhere");
    call(&mut db, "import_source", other).unwrap();
    let counts: (i64, i64) = db
        .query_row(
            "select (select count(*) from segments),count(*) from chunks",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(counts.0 >= counts.1);
    assert_eq!(
        call(&mut db, "search", json!({"query":"缓存"})).unwrap()["chunks"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn changed_content_needs_fresh_review_and_undo_restores_old_index() {
    let mut db = setup();
    let mut req = json!({"id":"d","project":"p","title":"讲义","format":"document","content":"# 缓存\nold\n# Cache\nnew","revision":1});
    call(&mut db, "import_source", req.clone()).unwrap();
    batch(
        &mut db,
        2,
        json!([
 {"action":"review","id":"d","concept":"c","position":0,"review":"reject"},
 {"action":"review","id":"d","concept":"c","position":1,"review":"accept"}]),
    )
    .unwrap();
    req["content"] = json!("# Cache\nnew");
    req["replace"] = json!(true);
    req["revision"] = json!(3);
    call(&mut db, "import_source", req).unwrap();
    let page = call(&mut db, "read_source", json!({"id":"d"})).unwrap();
    assert_eq!(page["parts"][0]["reviewed"][0]["accepted"], true);
    assert_eq!(
        call(&mut db, "search", json!({"query":"old"})).unwrap()["chunks"],
        json!([])
    );
    assert_eq!(
        call(&mut db, "search", json!({"query":"old","at":3})).unwrap()["chunks"][0]["id"],
        "d"
    );
    call(&mut db, "undo", json!({"revision":4})).unwrap();
    assert_eq!(
        call(&mut db, "read_source", json!({"id":"d"})).unwrap()["parts"][0]["reviewed"][0]["accepted"],
        false
    );
}

#[test]
fn atomic_source_batch_does_not_leave_index_rows() {
    let mut db = setup();
    assert!(batch(&mut db,1,json!([
 {"id":"s","action":"import_source","format":"document","content":"Hello","title":"T","project":"p"},
 {"id":"s","action":"review","concept":"invalid","position":0,"review":"accept"}
 ])).is_err());
    assert_eq!(
        db.query_row("SELECT count(*) FROM chunks", [], |r| r.get::<_, i32>(0))
            .unwrap(),
        0
    );
    assert_eq!(
        call(&mut db, "list_sources", json!({})).unwrap()["sources"],
        json!([])
    );
}

#[test]
fn collection_fields_and_summary() {
    let mut db = setup();
    batch(
        &mut db,
        1,
        json!([
        {"id":"p","action":"field","group":2,"kind":"date","title":"日期"},
        {"id":"p","action":"item","group":2,"name":"实验 1","values":["2028-02-29"]},
        {"id":"p","action":"record","kind":"handoff","summary":"完成讲义","next":"开始实验"}
        ]),
    )
    .unwrap();
    assert!(
        batch(
            &mut db,
            2,
            json!([{"id":"p","action":"item","group":2,"row":0,"values":["2027-02-29"]}])
        )
        .is_err()
    );
    let ctx = call(&mut db, "get_context", json!({"id":"p"})).unwrap();
    assert_eq!(ctx["work"]["open"][0]["name"], "实验 1");
    assert_eq!(ctx["handoff"]["next"], "开始实验");
    assert!(ctx["handoff"]["created"].is_string());
    batch(
        &mut db,
        2,
        json!([{"id":"p","action":"item","group":2,"row":0,"status":2}]),
    )
    .unwrap();
    assert_eq!(
        call(&mut db, "get_context", json!({"id":"p"})).unwrap()["work"]["done"],
        1
    );
}

#[test]
fn snapshot_replays_after_checkpoint() {
    let mut db = setup();
    for i in 1..104 {
        batch(
            &mut db,
            i,
            json!([{"action":"edit","id":"p","name":i.to_string()}]),
        )
        .unwrap();
    }
    for rev in [99, 100, 101, 104] {
        assert_eq!(
            call(&mut db, "inspect", json!({"id":"p","at":rev})).unwrap()["node"]["name"],
            (rev - 1).to_string()
        );
    }
}

#[test]
fn transcript_preserves_pages_fences_and_history() {
    let mut db = setup();
    let original = format!(
        "You said:\r\n例子\r\n~~~txt\r\nAssistant: literal\r\n~~~\r\nChatGPT said:\r\n你好\n{}",
        (0..53)
            .map(|i| format!("用户：问题 {i} 🙂\r\n"))
            .collect::<String>()
    );
    let mut args = json!({"revision":1, "id":"chat","project":"p","title":"对话","format":"conversation","content":original});
    call(&mut db, "import_source", args.clone()).unwrap();
    let page = call(&mut db, "read_source", json!({"id":"chat","offset":30})).unwrap();
    assert_eq!(page["count"], 55);
    assert_eq!(page["parts"][0]["position"], 30);
    assert_eq!(
        call(&mut db, "transcript", json!({"id":"chat"})).unwrap(),
        original
    );
    args["revision"] = json!(2);
    args["replace"] = json!(true);
    args["content"] = json!("用户：新版本");
    call(&mut db, "import_source", args).unwrap();
    assert_eq!(
        call(&mut db, "transcript", json!({"id":"chat","at":2})).unwrap(),
        original
    );
    assert_eq!(
        call(&mut db, "transcript", json!({"id":"chat"})).unwrap(),
        "用户：新版本"
    );
    assert!(call(&mut db, "transcript", json!({"id":"p"})).is_err());
}

#[test]
fn handoff_lists_sources_without_bodies_or_paths() {
    let mut db = setup();
    batch(&mut db,1,json!([
        {"action":"reference","id":"p","title":"练习仓库","uri":"./local/repo"},
        {"action":"import_source","id":"doc","format":"conversation","project":"p","title":"学习笔记","content":"用户：缓存的私人原文","uri":"./local/chat"},
        {"action":"item","id":"p","name":"阅读","group":2,"source_ids":["doc"]},
        {"action":"review","id":"doc","concept":"c","position":0,"review":"accept"}
    ])).unwrap();
    let ctx = call(&mut db, "get_context", json!({"id":"p"})).unwrap();
    assert_eq!(ctx["counts"]["sources"], 1);
    assert_eq!(ctx["sources"][0]["id"], "doc");
    assert_eq!(ctx["refs"][0]["title"], "练习仓库");
    assert_eq!(ctx["work"]["open"][0]["source_ids"], json!(["doc"]));
    assert!(!ctx.to_string().contains("./local/"));
    assert!(!ctx.to_string().contains("私人原文"));
    let concept = call(&mut db, "get_context", json!({"id":"c"})).unwrap();
    assert_eq!(concept["sources"][0]["id"], "doc");
    assert_eq!(concept["status"], 0);
    let full = call(&mut db, "inspect", json!({"id":"p"})).unwrap();
    assert_eq!(full["node"]["refs"][0]["uri"], "./local/repo");
}

#[test]
fn concepts_page_by_id_across_nested_members_and_history() {
    let mut db = setup();
    let mut ops:Vec<_>=(0..30).map(|i|json!({"id":format!("child{i:02}"),"name":"sub","kind":"concept","action":"create","parents":["c"]})).collect();
    ops.push(json!({"id":"other","action":"create","name":"other","kind":"concept"}));
    batch(&mut db, 1, json!(ops)).unwrap();
    let first = call(&mut db, "list_concepts", json!({"project":"p","limit":25})).unwrap();
    assert_eq!(first["next_offset"], 25);
    let last = call(&mut db, "list_concepts", json!({"project":"p","offset":25})).unwrap();
    assert_eq!(last["results"].as_array().unwrap().len(), 6);
    assert_eq!(last["results"][0]["id"], "child24");
    assert_eq!(last["next_offset"], Value::Null);
    assert_eq!(
        call(&mut db, "list_concepts", json!({"at":1})).unwrap()["results"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(call(&mut db, "list_concepts", json!({"limit":0})).is_err());
}

#[test]
fn paging_offsets_stop_at_last_chunk() {
    let mut db = setup();
    let parts: Vec<_> = (0..51)
        .map(|i| json!({"locator":i.to_string(),"content":format!("hello {i}")}))
        .collect();
    call(&mut db,"import_source",json!({"revision":1,"id":"doc","project":"p","title":"notes","format":"document","parts":parts})).unwrap();
    for bad in [
        json!({"limit":0,"id":"doc"}),
        json!({"offset":-1,"id":"doc"}),
    ] {
        assert!(call(&mut db, "read_source", bad).is_err());
    }
    assert_eq!(
        call(&mut db, "read_source", json!({"id":"doc"})).unwrap()["next_offset"],
        20
    );
    assert_eq!(
        call(
            &mut db,
            "read_source",
            json!({"id":"doc","offset":21,"limit":30})
        )
        .unwrap()["next_offset"],
        Value::Null
    );
    let first = call(&mut db, "search", json!({"query":"hello"})).unwrap();
    assert_eq!(first["next_offset"], 50);
    assert_eq!(first["hasMore"], true);
    let last = call(&mut db, "search", json!({"query":"hello","offset":50})).unwrap();
    assert_eq!(last["next_offset"], Value::Null);
    assert_eq!(last["chunks"].as_array().unwrap().len(), 1);
}
