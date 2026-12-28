//! Content-addressed derived data. No model work or cache writes on the main DB connection.
use crate::embedding::{self, DIM, Encoder, Window};
use crate::{Node, current, replay, revision};
use anyhow::{Result, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::mpsc::{self, RecvTimeoutError, SyncSender, TrySendError},
    time::Duration,
};

// Bump for any change to weights, tokenization, windowing or pooling.
const VERSION: &str = "e5-small-f80102d3-spm-224-32-v1";
const IDLE: Duration = Duration::from_secs(90);
const WINDOW_BYTES: usize = 4 + 4 * DIM;

#[derive(Debug, Clone, Copy)]
pub struct Hit {
    pub score: f32,
    pub start: usize,
    pub field: usize,
}

#[derive(Default)]
pub struct Scores {
    pub at: i64,
    pub nodes: BTreeMap<String, Hit>,
    pub chunks: BTreeMap<(String, usize), Hit>,
}

pub enum Outcome {
    Ready(Scores),
    Exact,
    Indexing,
    Unavailable,
}

struct Request {
    query: String,
    at: Option<i64>,
    reply: mpsc::Sender<Outcome>,
}

#[derive(Clone)]
pub struct Service(SyncSender<Request>);

impl Service {
    pub fn start(database: std::path::PathBuf) -> Self {
        let (tx, rx) = mpsc::sync_channel::<Request>(4);
        std::thread::spawn(move || {
            let mut worker = None;
            loop {
                match rx.recv_timeout(IDLE) {
                    Err(RecvTimeoutError::Disconnected) => break,
                    Err(RecvTimeoutError::Timeout) => worker = None,
                    Ok(request) => {
                        if worker.is_none() {
                            worker = Worker::open(&database).ok();
                        }
                        let result = worker
                            .as_mut()
                            .and_then(|w| w.search(&request.query, request.at).ok())
                            .map_or(Outcome::Unavailable, Outcome::Ready);
                        let _ = request.reply.send(result);
                    }
                }
            }
        });
        Self(tx)
    }

    pub fn query(&self, query: String, at: Option<i64>, desktop: bool) -> Outcome {
        let (reply, rx) = mpsc::channel();
        let wait = if desktop {
            Duration::from_millis(180)
        } else {
            Duration::from_secs(4)
        };
        match self.0.try_send(Request { query, at, reply }) {
            Ok(()) => match rx.recv_timeout(wait) {
                Ok(result) => result,
                Err(RecvTimeoutError::Timeout) => Outcome::Indexing,
                Err(RecvTimeoutError::Disconnected) => Outcome::Unavailable,
            },
            Err(TrySendError::Full(_)) => Outcome::Indexing,
            Err(TrySendError::Disconnected(_)) => Outcome::Unavailable,
        }
    }
}

// Each independent note, task and decision can explain a hit. Skip activity logs,
// IDs, file paths, status codes and other structural noise.
pub fn passages(n: &Node) -> impl Iterator<Item = String> + '_ {
    let title = format!("{} {} {}", n.name, n.aliases.join(" "), n.description);
    let tasks = n.groups.iter().flat_map(|group| {
        group["rows"].as_array().into_iter().flatten().map(|row| {
            let fields = row["values"].as_array().into_iter().flatten();
            [&row["name"], &row["notes"]]
                .into_iter()
                .chain(fields)
                .filter_map(|v| v.as_str())
                .collect::<Vec<_>>()
                .join(" ")
        })
    });
    let notes = n
        .records
        .iter()
        .filter(|r| r["kind"] != "activity")
        .map(|r| {
            format!(
                "{} {}",
                r["summary"].as_str().unwrap_or_default(),
                r["next"].as_str().unwrap_or_default()
            )
        });
    [title, n.wiki.clone()]
        .into_iter()
        .chain(tasks)
        .chain(notes)
        .filter(|text| !text.trim().is_empty())
}

enum Target {
    Node(String, usize),
    Chunk(String, usize),
}

struct Worker {
    db: Connection,
    cache: Connection,
    encoder: Encoder,
    at: Option<i64>,
    index: Vec<(Target, Vec<Window>)>,
}

impl Worker {
    fn open(path: &Path) -> Result<Self> {
        let encoder = Encoder::open(&std::env::current_exe()?.with_file_name("search-model"))?;
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let cache = Connection::open(path.with_file_name("search.sqlite"))?;
        cache.execute_batch(
            "PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS vectors(
                version TEXT, hash TEXT, data BLOB NOT NULL,
                PRIMARY KEY(version, hash)
            );",
        )?;
        Ok(Self {
            db,
            cache,
            encoder,
            at: None,
            index: Vec::new(),
        })
    }

    fn search(&mut self, query: &str, requested: Option<i64>) -> Result<Scores> {
        let at = match requested {
            Some(at) => at,
            None => revision(&self.db)?,
        };
        if self.at != Some(at) {
            self.refresh(at)?;
        }
        let vector = self.encoder.query(query)?;
        let mut scores = Scores {
            at,
            ..Default::default()
        };
        for (target, windows) in &self.index {
            let best = windows
                .iter()
                .map(|w| Hit {
                    score: embedding::dot(&vector, &w.vector),
                    start: w.start,
                    field: 0,
                })
                .max_by(|a, b| a.score.total_cmp(&b.score));
            let Some(mut hit) = best else { continue };
            match target {
                Target::Node(id, field) => {
                    hit.field = *field;
                    if scores.nodes.get(id).is_none_or(|h| h.score < hit.score) {
                        scores.nodes.insert(id.clone(), hit);
                    }
                }
                Target::Chunk(digest, position) => {
                    scores.chunks.insert((digest.clone(), *position), hit);
                }
            }
        }
        Ok(scores)
    }

    fn refresh(&mut self, at: i64) -> Result<()> {
        let tx = self.db.transaction()?;
        let latest = revision(&tx)?;
        ensure!((0..=latest).contains(&at), "无效版本");
        let nodes = if at == latest {
            current(&tx)?
        } else {
            replay(&tx, at)?
        };
        // Segments are immutable. Release the main DB read lock before running inference.
        tx.commit()?;
        self.at = None;
        self.index.clear();
        let tx = self.cache.transaction()?;
        let mut documents = BTreeSet::new();
        for n in nodes.values() {
            for (field, text) in passages(n).enumerate() {
                // Comparing two short concept names is symmetric. Long-form text
                // and original chunks use E5's asymmetric query/passage pairing.
                let label = field == 0 && n.kind == "concept" && text.len() <= 384;
                let hash = format!(
                    "{}:{:x}",
                    if label { "label" } else { "passage" },
                    Sha256::digest(text.as_bytes())
                );
                let windows = cached(&tx, &hash, || {
                    if label {
                        Ok(vec![Window {
                            start: 0,
                            vector: self.encoder.query(&text)?,
                        }])
                    } else {
                        self.encoder.passages(&text)
                    }
                })?;
                self.index
                    .push((Target::Node(n.id.clone(), field), windows));
            }
            if let Some(m) = &n.material {
                documents.insert(&m.digest);
            }
        }
        let mut segments = self
            .db
            .prepare("SELECT position,hash FROM segments WHERE document=? ORDER BY position")?;
        let mut content = self.db.prepare("SELECT content FROM chunks WHERE hash=?")?;
        for document in documents {
            let parts = segments
                .query_map([document], |r| {
                    Ok((r.get::<_, usize>(0)?, r.get::<_, String>(1)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (position, hash) in parts {
                let windows = cached(&tx, &hash, || {
                    let text: String = content.query_row([&hash], |r| r.get(0))?;
                    self.encoder.passages(&text)
                })?;
                self.index
                    .push((Target::Chunk(document.clone(), position), windows));
            }
        }
        tx.commit()?;
        self.at = Some(at);
        Ok(())
    }
}

fn cached(
    db: &Connection,
    hash: &str,
    compute: impl FnOnce() -> Result<Vec<Window>>,
) -> Result<Vec<Window>> {
    let data: Option<Vec<u8>> = db
        .prepare_cached("SELECT data FROM vectors WHERE version=? AND hash=?")?
        .query_row([VERSION, hash], |r| r.get(0))
        .optional()?;
    if let Some(data) = data
        && let Some(windows) = decode(&data)
    {
        return Ok(windows);
    }
    let windows = compute()?;
    let mut data = Vec::with_capacity(windows.len() * WINDOW_BYTES);
    for w in &windows {
        data.extend((w.start as u32).to_le_bytes());
        data.extend(w.vector.iter().flat_map(|x| x.to_le_bytes()));
    }
    db.prepare_cached("INSERT OR REPLACE INTO vectors VALUES(?,?,?)")?
        .execute(params![VERSION, hash, data])?;
    Ok(windows)
}

fn decode(data: &[u8]) -> Option<Vec<Window>> {
    if !data.len().is_multiple_of(WINDOW_BYTES) {
        return None;
    }
    data.chunks_exact(WINDOW_BYTES)
        .map(|bytes| {
            let start = u32::from_le_bytes(bytes[..4].try_into().ok()?) as usize;
            let mut vector = [0.0; DIM];
            for (value, raw) in vector.iter_mut().zip(bytes[4..].chunks_exact(4)) {
                *value = f32::from_le_bytes(raw.try_into().ok()?);
            }
            let norm = embedding::dot(&vector, &vector);
            ((norm - 1.0).abs() < 0.001).then_some(Window { start, vector })
        })
        .collect()
}
