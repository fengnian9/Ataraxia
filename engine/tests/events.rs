use ataraxia::{execute, init};
use rusqlite::Connection;
use serde_json::{Value, json};
fn call(c: &mut Connection, method: &str, args: Value) -> anyhow::Result<Value> {
    execute(c, json!({"method":method,"args":args}), "test")
}
fn batch(c: &mut Connection, rev: i64, ops: Value) -> anyhow::Result<Value> {
    call(
        c,
        "apply",
        json!({"label":"test","revision":rev,"operations":ops}),
    )
}
fn setup() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    init(&db).unwrap();
    init(&db).unwrap();
    batch(
        &mut db,
        0,
        json!([
{"action":"create","kind":"project","id":"p","name":"Project"},
{"action":"create","kind":"concept","id":"c","parents":["p"],"name":"Cache"},
{"action":"create","kind":"concept","id":"other","name":"Cache"}]),
    )
    .unwrap();
    db
}
#[test]
fn invalid_batch_cannot_partially_write() {
    let mut db = setup();
    let old = call(&mut db, "state", json!({})).unwrap();
    for op in [
        json!({"parents":["c"]}),
        json!({"parents":["missing"]}),
        json!({"parents":["p","p"]}),
        json!({"status":3}),
        json!({"unknown":true}),
    ] {
        let mut change = op;
        change["id"] = json!("c");
        change["action"] = json!("edit");
        assert!(
            batch(
                &mut db,
                1,
                json!([{"action":"edit","id":"p","name":"changed"},change])
            )
            .is_err()
        );
        assert_eq!(old, call(&mut db, "state", json!({})).unwrap());
    }
}
#[test]
fn replay_shared_concept_and_undo() {
    let mut db = setup();
    let v1 = call(&mut db, "state", json!({})).unwrap();
    let ops =
        json!([{"action":"edit","id":"c","parents":["p","other"],"wiki":"**笔记**","status":1}]);
    batch(&mut db, 1, ops.clone()).unwrap();
    assert!(batch(&mut db, 1, ops).is_err());
    let v2 = call(&mut db, "state", json!({})).unwrap();
    assert!(
        batch(
            &mut db,
            2,
            json!([{"action":"edit","id":"other","parents":["c"]}])
        )
        .is_err()
    );
    call(&mut db, "undo", json!({"revision":2})).unwrap();
    assert_eq!(
        v1["nodes"],
        call(&mut db, "state", json!({})).unwrap()["nodes"]
    );
    assert_eq!(v2, call(&mut db, "state", json!({"at":2})).unwrap());
    assert_eq!(v1, call(&mut db, "state", json!({"at":1})).unwrap());
    assert_eq!(
        json!([]),
        call(&mut db, "state", json!({"at":0})).unwrap()["nodes"]
    );
}
#[test]
fn transaction_rolls_back_on_log_error() {
    let mut db = setup();
    db.execute_batch(
        "CREATE TRIGGER fail BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'test'); END;",
    )
    .unwrap();
    assert!(batch(&mut db, 1, json!([{"action":"edit","id":"p","name":"bad"}])).is_err());
    assert_eq!(
        call(&mut db, "inspect", json!({"id":"p"})).unwrap()["node"]["name"],
        "Project"
    );
}

#[test]
fn stable_selectors_guard_deletes_and_remain_scoped_to_their_list() {
    let mut db = setup();
    batch(
        &mut db,
        1,
        json!([
            {"id":"p","action":"item","group":0,"name":"a"},
            {"id":"p","action":"item","group":0,"name":"b"},
            {"id":"p","action":"group","title":"new"}
        ]),
    )
    .unwrap();
    let groups = &call(&mut db, "inspect", json!({"id":"p"})).unwrap()["node"]["groups"];
    let gid = &groups[0]["gid"];
    let rid = &groups[0]["rows"][1]["rid"];
    let other = &groups[3]["gid"];
    assert!(other.is_string() && gid.is_string() && rid.is_string());
    for ops in [
        json!([{"action":"delete_item","id":"p","group":0,"row":0},{"action":"item","id":"p","gid":gid,"row":0,"status":1}]),
        json!([{"action":"delete_group","id":"p","group":0},{"action":"field","id":"p","group":0,"title":"f","kind":"text"}]),
        json!([{"action":"delete_group","id":"p","group":1,"gid":gid}]),
        json!([{"action":"delete_item","id":"p","gid":gid,"rid":rid,"row":0}]),
        json!([{"action":"item","id":"p","gid":other,"rid":rid,"name":"wrong"}]),
    ] {
        assert!(batch(&mut db, 2, ops).is_err());
    }
    batch(
        &mut db,
        2,
        json!([
            {"action":"delete_item","id":"p","gid":gid,"row":0},
            {"action":"item","id":"p","gid":gid,"rid":rid,"row":0,"status":1},
            {"action":"delete_group","id":"p","group":1},
            {"action":"group","id":"p","gid":other,"title":"renamed"}
        ]),
    )
    .unwrap();
    let now = call(&mut db, "inspect", json!({"id":"p"})).unwrap();
    assert_eq!(now["node"]["groups"][0]["rows"][0]["rid"], *rid);
    assert_eq!(now["node"]["groups"][2]["title"], "renamed");
    call(&mut db, "undo", json!({"revision":3})).unwrap();
    assert_eq!(
        call(&mut db, "inspect", json!({"id":"p"})).unwrap()["node"]["groups"],
        *groups
    );
}

#[test]
fn stale_batches_check_each_target_and_keep_appends() {
    let mut db = setup();
    let note = json!([{"id":"p","action":"record","kind":"worklog","summary":"progress"}]);
    batch(&mut db, 1, note.clone()).unwrap();
    batch(&mut db, 1, note.clone()).unwrap();
    let mut src = json!({"revision":1,"id":"doc.1","project":"p","title":"N","format":"document","content":"内容"});
    call(&mut db, "import_source", src.clone()).unwrap();
    src["replace"] = json!(true);
    src["title"] = json!("updated");
    assert!(call(&mut db, "import_source", src.clone()).is_err());
    let task = json!([{"id":"p","action":"item","group":2,"name":"task"}]);
    batch(&mut db, 1, task.clone()).unwrap();
    batch(&mut db, 1, note.clone()).unwrap();
    src["revision"] = json!(5);
    call(&mut db, "import_source", src).unwrap();
    batch(
        &mut db,
        1,
        json!([{"id":"other","action":"edit","name":"other"}]),
    )
    .unwrap();
    assert!(batch(&mut db, 1, task).is_err());
    assert!(
        batch(
            &mut db,
            1,
            json!([
                {"id":"p","action":"record","kind":"handoff","summary":"rolled back"},
                {"id":"other","action":"edit","name":"stale"}
            ])
        )
        .is_err()
    );
    assert!(batch(&mut db, 99, note).is_err());
    assert!(call(&mut db, "undo", json!({"revision":7})).is_err());
    let now = call(&mut db, "inspect", json!({"id":"p"})).unwrap();
    assert_eq!(now["revision"], 8);
    assert_eq!(now["node"]["records"].as_array().unwrap().len(), 3);
    assert_eq!(now["node"]["groups"][2]["rows"][0]["name"], "task");
    call(&mut db, "undo", json!({"revision":8})).unwrap();
    assert!(
        batch(
            &mut db,
            1,
            json!([{"id":"other","action":"edit","name":"late"}])
        )
        .is_err()
    );
}

#[test]
fn two_connections_append_from_one_base() {
    let path = std::env::temp_dir().join(format!("ataraxia-appends-{}.sqlite", std::process::id()));
    let mut db = Connection::open(&path).unwrap();
    init(&db).unwrap();
    batch(
        &mut db,
        0,
        json!([{"id":"p","action":"create","kind":"project","name":"P"}]),
    )
    .unwrap();
    let gate = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        for who in ["A", "B"] {
            let mut other = Connection::open(&path).unwrap();
            let gate = &gate;
            scope.spawn(move || {
                gate.wait();
                batch(
                    &mut other,
                    1,
                    json!([{"id":"p","action":"record","kind":"worklog","summary":who}]),
                )
                .unwrap();
            });
        }
    });
    let p = call(&mut db, "inspect", json!({"id":"p"})).unwrap();
    assert_eq!(p["revision"], 3);
    let records = p["node"]["records"].as_array().unwrap();
    assert_eq!(records.len(), 2);
    assert_ne!(records[0]["id"], records[1]["id"]);
    drop(db);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn decisions_have_one_successor_and_replay_derives_it() {
    let mut db = setup();
    batch(
        &mut db,
        1,
        json!([
            {"id":"q","action":"create","kind":"project","name":"Q"},
            {"id":"p","action":"record","kind":"decision","summary":"a"},
            {"id":"p","action":"record","kind":"worklog","summary":"log"}
        ]),
    )
    .unwrap();
    let old = call(&mut db, "inspect", json!({"id":"p"})).unwrap();
    let a = &old["node"]["records"][0]["id"];
    let log = &old["node"]["records"][1]["id"];
    let replace = |p: &str, kind: &str, id: &Value| json!([{"id":p,"action":"record","kind":kind,"summary":"revision","replaces":id}]);
    for invalid in [
        replace("q", "decision", a),
        replace("p", "worklog", a),
        replace("p", "decision", log),
        replace("p", "decision", &json!("missing")),
    ] {
        assert!(batch(&mut db, 2, invalid).is_err());
    }
    batch(&mut db, 2, replace("p", "decision", a)).unwrap();
    assert!(batch(&mut db, 2, replace("p", "decision", a)).is_err());
    let current = call(&mut db, "get_context", json!({"id":"p"})).unwrap();
    let b = &current["recent"][0]["id"];
    assert_eq!(current["recent"][2]["replacedBy"], *b);
    assert_eq!(current["recent"][0]["replaces"], *a);
    assert_eq!(
        call(&mut db, "inspect", json!({"id":"p","at":2})).unwrap(),
        old
    );
    let changes = call(&mut db, "changes", json!({"at":3})).unwrap();
    assert!(changes[0]["p"]["records"][0].get("replacedBy").is_none());
    batch(&mut db, 3, replace("p", "decision", b)).unwrap();
    call(&mut db, "undo", json!({"revision":4})).unwrap();
    assert_eq!(
        call(&mut db, "get_context", json!({"id":"p"})).unwrap()["recent"],
        current["recent"]
    );
}
