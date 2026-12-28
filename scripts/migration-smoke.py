"""Exercise startup migration twice on disposable copies, never opening the input for writing."""
from contextlib import closing
import collections
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile


def snapshot(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        version = db.execute("PRAGMA user_version").fetchone()[0]
        nodes = dict(db.execute("SELECT id, body FROM nodes"))
        events = db.execute("SELECT * FROM events ORDER BY seq").fetchall()
        kinds = collections.Counter(
            r["kind"] for body in nodes.values() for r in json.loads(body)["records"]
        )
        row = json.loads(nodes["p1"])["groups"][3]["rows"][0]
        issues = db.execute("SELECT count(*) FROM migration_issues").fetchone()[0] if version == 3 else None
        print(f"v{version}, events={len(events)}, records={dict(kinds)}, integrity_check=ok, issues={issues}")
        print(row["name"], row.get("sources"), row.get("source_ids"))
        return version, nodes, events, row, issues


def main():
    daemon = Path(os.environ["ATARAXIA_BIN"]).resolve() / (
        "ataraxia-daemon.exe" if os.name == "nt" else "ataraxia-daemon"
    )
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        prior = root / "baseline.sqlite"
        with closing(sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)) as live:
            with closing(sqlite3.connect(prior)) as copy:
                live.backup(copy)
        before = snapshot(prior)
        assert before[0] == 2 and before[3]["sources"] == [5]
        for name in ("first", "restart"):
            home = root / name
            subprocess.run(
                [daemon, "--upgrade", prior, root / "absent"],
                env={**os.environ, "ATARAXIA_HOME": str(home)},
                check=True, timeout=30,
            )
            prior = home / "core.sqlite"
            result = snapshot(prior)
            if name == "first":
                first = result
                assert first[0] == 3 and first[3]["source_ids"] == ["doc-5"]
                assert first[2][:-1] == before[2]
                for key, body in before[1].items():
                    records = json.loads(first[1][key])["records"]
                    for old, new in zip(json.loads(body)["records"], records, strict=True):
                        assert new["id"] and new["next"] is not None
                        assert new["kind"] == {"worklogs": "worklog", "decisions": "decision"}.get(old["kind"], old["kind"])
                        assert all(new[k] == v for k, v in old.items() if k not in ("kind", "next", "replacedBy"))
            else:
                assert result == first
                print("Restart: identical nodes, events and diagnostic count")


if __name__ == "__main__":
    main()
