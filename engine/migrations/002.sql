BEGIN IMMEDIATE;
CREATE TABLE chunks(hash TEXT NOT NULL UNIQUE,content TEXT NOT NULL);
CREATE TABLE segments(
 document TEXT NOT NULL, position INTEGER NOT NULL, locator TEXT NOT NULL,
 hash TEXT NOT NULL REFERENCES chunks(hash), PRIMARY KEY(document,position)
);
CREATE INDEX segments_by_hash ON segments(hash,document);
CREATE VIRTUAL TABLE chunk_search USING fts5(content,content='chunks',content_rowid='rowid',tokenize='trigram');
CREATE TRIGGER index_chunk AFTER INSERT ON chunks BEGIN
 INSERT INTO chunk_search(rowid,content) VALUES(new.rowid,new.content);
END;
CREATE TABLE snapshots(seq INTEGER PRIMARY KEY REFERENCES events(seq), state TEXT NOT NULL);
PRAGMA user_version=2;
COMMIT;
