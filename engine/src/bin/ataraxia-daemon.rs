use anyhow::{Result, ensure};
use ataraxia::{init, ipc, legacy};
use rusqlite::{Connection, OpenFlags};
use std::path::Path;

// Only publish the new file once the migration and integrity check have both succeeded.
fn upgrade(destination: &Path, prior: &Path, prototype: &Path) -> Result<()> {
    ensure!(!destination.exists(), "目标库已存在，不覆盖");
    let staging = destination.with_extension(format!("{}.tmp", std::process::id()));
    if prior.is_file() {
        let old = Connection::open_with_flags(prior, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        old.execute("VACUUM INTO ?", [staging.to_string_lossy().as_ref()])?;
    }
    let mut db = Connection::open(&staging)?;
    init(&db)?;
    if prototype.is_file() {
        if prior.is_file() {
            legacy::enrich(&mut db, prototype)?;
        } else {
            legacy::import(&mut db, prototype)?;
        }
    }
    let check: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    ensure!(check == "ok", "新库未通过完整性检查");
    drop(db);
    ensure!(!destination.exists(), "已有其他进程完成迁移");
    std::fs::rename(staging, destination)?;
    Ok(())
}

fn main() -> Result<()> {
    let folder = ipc::folder()?;
    std::fs::create_dir_all(&folder)?;
    let path = folder.join("core.sqlite");
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    if args.len() == 3 && args[0] == "--upgrade" {
        return upgrade(&path, args[1].as_ref(), args[2].as_ref());
    }
    let mut db = Connection::open(path)?;
    init(&db)?;
    if args.len() == 2 && args[0] == "--import" {
        let summary = legacy::import(&mut db, args[1].as_ref())?;
        println!(
            "Imported {} nodes",
            summary["changed"].as_array().unwrap().len()
        );
        return Ok(());
    }
    ensure!(
        args.is_empty(),
        "usage: ataraxia-daemon [--import file | --upgrade prior prototype]"
    );
    ipc::serve(db)
}
