"""Offline synthetic backup launcher. Never writes keys to disk or prints them."""
import getpass
import re
import subprocess
import sys
from pathlib import Path

def main():
    if len(sys.argv) not in (3,4):
        raise SystemExit("Usage: python scripts/retro-backup-cli.py create|verify|restore BACKUP [WORKSPACE]")
    action=sys.argv[1]
    if action not in ("create","verify","restore") or len(sys.argv)!=(3 if action=="verify" else 4):
        raise SystemExit("Invalid arguments")
    key=getpass.getpass("Random 32-byte backup key (64 hex characters, hidden): ").strip()
    if not re.fullmatch(r"[0-9a-fA-F]{64}",key):
        raise SystemExit("Invalid key format")
    if action=="create" and key!=getpass.getpass("Confirm backup key (hidden): ").strip():
        raise SystemExit("Keys differ")
    script=Path(__file__).resolve().with_suffix(".cjs")
    return subprocess.run(["node",str(script),*sys.argv[1:]],input=key.encode("ascii"),check=False).returncode

if __name__=="__main__":
    sys.exit(main())
