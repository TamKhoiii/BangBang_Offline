"""Cloud/Docker entrypoint for Linux/container deployments (Railway, Fly.io, VPS)."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
SEED_DB = ROOT / 'data' / 'bangbang.sqlite3'


def main() -> None:
    os.chdir(ROOT)
    os.environ.setdefault('BB_ACCELERATION', 'auto')
    db_path = Path(os.environ.get('BB_DATABASE') or SEED_DB)
    if not db_path.exists() and SEED_DB.is_file():
        db_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(SEED_DB, db_path)
    os.environ['BB_DATABASE'] = str(db_path)

    port = str(int(os.environ.get('PORT') or '19083'))
    native_port = str(int(os.environ.get('BB_NATIVE_PORT') or '49119'))
    log_level = (os.environ.get('BB_LOG_LEVEL') or 'WARNING').upper()
    print(f'[cloud] Starting BangBang on 0.0.0.0:{port} (db={db_path}, accel={os.environ.get("BB_ACCELERATION")})', flush=True)

    sys.path.insert(0, str(ROOT / 'server'))
    import app

    sys.argv = [
        str(ROOT / 'server' / 'app.py'),
        '--bind', '0.0.0.0',
        '--port', port,
        '--html5-local',
        '--native-port', native_port,
        '--log-level', log_level,
    ]
    try:
        app.main()
    except Exception as exc:
        print(f'[cloud] FATAL: {exc}', file=sys.stderr, flush=True)
        raise


if __name__ == '__main__':
    main()
