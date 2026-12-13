"""Interactive hidden prompts, UTF-8 byte pipe, no shell or credential arguments."""
import getpass
import json
import subprocess
import sys
from pathlib import Path

def main():
    if len(sys.argv) not in (3,4):
        raise SystemExit("Usage: python scripts/retro-live-synthetic.py ACTION WORKSPACE [FIXTURE]")
    anon = getpass.getpass("Legacy anon key (hidden): ").strip()
    password = getpass.getpass("Dedicated synthetic user password (hidden): ")
    payload = json.dumps({"anon": anon, "password": password}).encode("utf-8")
    script = Path(__file__).resolve().with_suffix(".cjs")
    return subprocess.run(["node", str(script), *sys.argv[1:]], input=payload, check=False).returncode

if __name__ == "__main__":
    sys.exit(main())
