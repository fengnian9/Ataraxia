use ataraxia::{Node, execute, init, legacy};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

fn old_db() -> Connection {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../migrations/001.sql"))
        .unwrap();
    db.execute_batch(include_str!("../migrations/002.sql"))
        .unwrap();
    let node = json!(Node {
        id: "p0".into(),
        kind: "project".into(),
        name: "P".into(),
        groups: vec![
            json!({"title":"讲义","fields":[],"rows":[{"name":"A","sources":[5,6]},{"name":"B","sources":[5],"source_ids":[]}]})
        ],
        refs: vec![json!({"id":5,"uri":"notes","kind":"document"})],
        records: vec![
            json!({"id":7,"kind":"decisions","author":"用户","next":null}),
            json!({"id":8,"kind":"decisions","replaces":7}),
            json!({"kind":"activity"})
        ],
        ..Default::default()
    });
    db.execute("INSERT INTO nodes VALUES('p0',?)", [node.to_string()])
        .unwrap();
    db.execute(
        "INSERT INTO events(actor,label,changes,inverse) VALUES('import','v2',?,'{}')",
        [json!({"p0":node}).to_string()],
    )
    .unwrap();
    db
}

fn project(db: &mut Connection, at: i64) -> Value {
    execute(
        db,
        json!({"method":"inspect","args":{"id":"p0","at":at}}),
        "test",
    )
    .unwrap()["node"]
        .clone()
}

#[test]
fn atomic_upgrade_preserves_history_and_diagnoses_orphans() {
    let mut db = old_db();
    db.execute_batch(
        "CREATE TRIGGER fail BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'stop'); END;",
    )
    .unwrap();
    assert!(init(&db).is_err());
    assert_eq!(
        db.query_row("pragma user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    db.execute_batch("DROP TRIGGER fail").unwrap();
    init(&db).unwrap();
    let p = project(&mut db, 2);
    assert_eq!(p["records"][0]["kind"], "decision");
    assert_eq!(p["records"][0]["author"], "用户");
    assert_eq!(p["records"][0]["next"], "");
    assert_eq!(p["records"][1]["replaces"], 7);
    assert_eq!(p["records"][0]["replacedBy"], 8);
    assert!(p["records"][2]["id"].is_string());
    assert_eq!(p["records"][2]["kind"], "activity");
    assert_eq!(p["groups"][0]["rows"][1]["source_ids"], json!([]));
    assert_eq!(
        db.query_row("select count(*) from migration_issues", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        project(&mut db, 1)["groups"][0]["rows"][0]["sources"],
        json!([5, 6])
    );
    assert!(
        execute(
            &mut db,
            json!({"method":"undo","args":{"revision":2}}),
            "test"
        )
        .is_err()
    );
    init(&db).unwrap();
    assert_eq!(p, project(&mut db, 2));
}

#[test]
fn import_and_late_enrich_use_the_same_link_rules() {
    let path = std::env::temp_dir().join(format!("ataraxia-v3-{}.sqlite", std::process::id()));
    let old = Connection::open(&path).unwrap();
    old.execute_batch("CREATE TABLE workspace(id,body); CREATE TABLE records(project,kind,summary,next,author,created,source,id,replaces);
    CREATE TABLE sources(id,project,title,uri); INSERT INTO sources VALUES(5,0,'Notes','notes'),(6,1,'Other','other');
    CREATE TABLE chunks(source,position,locator,content); INSERT INTO chunks VALUES(5,0,'1','text'),(6,0,'1','other');
    CREATE TABLE evidence(source,position,concept);").unwrap();
    let mut db = old_db();
    let groups = project(&mut db, 1)["groups"].clone();
    old.execute("INSERT INTO workspace VALUES(1,?)",params![json!({"items":[{"name":"P","groups":groups},{"name":"Q","groups":[]}],"graph":{"topics":[]}}).to_string()]).unwrap();
    drop(old);
    init(&db).unwrap();
    legacy::enrich(&mut db, &path).unwrap();
    legacy::enrich(&mut db, &path).unwrap();
    let mut fresh = Connection::open_in_memory().unwrap();
    init(&fresh).unwrap();
    legacy::import(&mut fresh, &path).unwrap();
    std::fs::remove_file(path).unwrap();
    for (db, rev) in [(&mut db, 3), (&mut fresh, 1)] {
        let rows = &project(db, rev)["groups"][0]["rows"];
        assert_eq!(rows[0]["source_ids"], json!(["doc-5"]));
        assert_eq!(rows[1]["source_ids"], json!([]));
        assert_eq!(
            db.query_row("SELECT max(seq) FROM events", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            rev
        );
    }
}

#[test]
fn cyclic_legacy_decisions_abort_upgrade() {
    let db = old_db();
    db.execute(
        "UPDATE nodes SET body=json_set(body,'$.records[0].replaces',8)",
        [],
    )
    .unwrap();
    assert!(init(&db).is_err());
    assert_eq!(
        db.query_row("pragma user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
}
