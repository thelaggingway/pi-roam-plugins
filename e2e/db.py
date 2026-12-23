# The recorded rows, read only: python3 -I e2e/db.py
import os, sqlite3
db = sqlite3.connect(f"file:{os.path.expanduser('~/.local/share/pi/pis/default/server/store.sqlite')}?mode=ro", uri=True)
db.row_factory = sqlite3.Row
name = [r[0] for r in db.execute("select name from sqlite_master where type='table' and name like '%stats%responses%'")][0]
keep = "session turn at model thinking input output reasoning cacheRead cacheWrite costTotal durationMs ttftMs toolMs toolCalls contextTokens contextWindow stopReason".split()
for r in db.execute(f'select * from "{name}"'):
    d = dict(r); k = {x.lower().replace("_", ""): x for x in d}
    print({x: (str(d[k[x.lower()]])[-8:] if x in ("session", "turn") else d[k[x.lower()]]) for x in keep if x.lower() in k})
