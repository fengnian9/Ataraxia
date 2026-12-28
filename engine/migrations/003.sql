CREATE TABLE migration_issues(
 project TEXT NOT NULL, rid TEXT NOT NULL, sources TEXT NOT NULL CHECK(json_valid(sources)),
 PRIMARY KEY(project,rid)
);

-- Keep tombstones so an undo/recreate cannot make a stale edit valid again.
CREATE TABLE structural_versions(id TEXT PRIMARY KEY, seq INTEGER NOT NULL REFERENCES events(seq));
