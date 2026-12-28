use anyhow::{Context, Result, ensure};
use interprocess::local_socket::{GenericNamespaced, ListenerOptions, Stream, prelude::*};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
};
pub fn folder() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("ATARAXIA_HOME") {
        return Ok(path.into());
    }
    Ok(directories::BaseDirs::new()
        .context("缺少用户目录")?
        .data_local_dir()
        .join("Ataraxia"))
}
fn endpoint() -> Result<String> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut h = DefaultHasher::new();
    folder()?.hash(&mut h);
    Ok(format!("ataraxia-v2-{:x}", h.finish()))
}
fn receive(conn: &Stream) -> Result<Value> {
    let mut buf = Vec::new();
    BufReader::new(conn.take(16 * 1024 * 1024)).read_until(b'\n', &mut buf)?;
    ensure!(buf.last() == Some(&b'\n'), "消息过大或连接中断");
    Ok(serde_json::from_slice(&buf)?)
}
fn connect() -> Result<Stream> {
    let name = endpoint()?;
    if let Ok(conn) = Stream::connect(name.as_str().to_ns_name::<GenericNamespaced>()?) {
        return Ok(conn);
    }
    // Only the installed desktop and bridge may opt in to launching their own sibling.
    ensure!(
        std::env::var_os("ATARAXIA_AUTOSTART").as_deref() == Some(std::ffi::OsStr::new("1")),
        "无法连接 Ataraxia 后台，请使用启动脚本"
    );
    static START: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = START.lock().map_err(|_| anyhow::anyhow!("启动锁不可用"))?;
    if let Ok(conn) = Stream::connect(name.as_str().to_ns_name::<GenericNamespaced>()?) {
        return Ok(conn);
    }
    use std::process::{Command, Stdio};
    let sibling = std::env::current_exe()?
        .with_file_name(format!("ataraxia-daemon{}", std::env::consts::EXE_SUFFIX));
    let mut cmd = Command::new(sibling);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    for _ in 0..50 {
        std::thread::sleep(std::time::Duration::from_millis(60));
        if let Ok(conn) = Stream::connect(name.as_str().to_ns_name::<GenericNamespaced>()?) {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
            return Ok(conn);
        }
        if child.try_wait()?.is_some() {
            break;
        }
    }
    anyhow::bail!("无法启动 Ataraxia 后台")
}
pub fn request(req: Value) -> Result<Value> {
    let mut conn = connect()?;
    #[cfg(unix)]
    conn.set_recv_timeout(Some(std::time::Duration::from_secs(10)))?;
    writeln!(conn, "{req}")?;
    let reply = receive(&conn)?;
    if let Some(error) = reply["error"].as_str() {
        anyhow::bail!("{error}")
    }
    Ok(reply["result"].clone())
}
pub fn serve(db: rusqlite::Connection) -> Result<()> {
    let listener = ListenerOptions::new()
        .name(endpoint()?.to_ns_name::<GenericNamespaced>()?)
        .create_sync()?;
    let search = super::semantic::Service::start(folder()?.join("core.sqlite"));
    let db = std::sync::Arc::new(std::sync::Mutex::new(db));
    for socket in listener.incoming() {
        let Ok(mut conn) = socket else { continue };
        if std::sync::Arc::strong_count(&db) > 24 {
            continue;
        }
        let db = db.clone();
        let search = search.clone();
        std::thread::spawn(move || {
            let result = (|| -> Result<Value> {
                #[cfg(unix)]
                conn.set_recv_timeout(Some(std::time::Duration::from_secs(3)))?;
                let req = receive(&conn)?;
                let actor = if req["client"] == "desktop" {
                    "desktop"
                } else {
                    "mcp"
                };
                let mut scores = super::semantic::Outcome::Unavailable;
                let lock = || db.lock().map_err(|_| anyhow::anyhow!("数据库锁不可用"));
                if req["method"] == "search" {
                    let p = &req["args"];
                    let (query, mode) = super::search::parameters(p)?;
                    if mode == "hybrid" {
                        let mut guard = lock()?;
                        if super::search::exact(&guard, p, query)? {
                            return super::execute_with_search(
                                &mut guard,
                                req,
                                actor,
                                super::semantic::Outcome::Exact,
                            );
                        }
                    }
                    if mode != "keyword" {
                        scores =
                            search.query(query.to_owned(), p["at"].as_i64(), actor == "desktop");
                    }
                }
                let mut guard = lock()?;
                super::execute_with_search(&mut guard, req, actor, scores)
            })();
            let response = match result {
                Ok(value) => json!({"result":value}),
                Err(e) => json!({"error":e.to_string()}),
            };
            let _ = writeln!(conn, "{response}");
        });
    }
    Ok(())
}
