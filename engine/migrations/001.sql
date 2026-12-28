BEGIN IMMEDIATE;
CREATE TABLE nodes(id TEXT PRIMARY KEY,body TEXT NOT NULL CHECK(json_valid(body)));
CREATE TABLE events(
 seq INTEGER PRIMARY KEY,
 created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 actor TEXT NOT NULL, label TEXT NOT NULL,
 changes TEXT NOT NULL CHECK(json_valid(changes)),
 inverse TEXT NOT NULL CHECK(json_valid(inverse))
);
PRAGMA user_version=1;
COMMIT;
