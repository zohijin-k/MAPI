"""Start a disposable, loopback-only demo. Requires Docker and Chrome."""
from pathlib import Path
import json
import os
import signal
import socket
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
port = int(os.environ.get("MAPI_DEMO_PORT", "18083"))
if not 1024 <= port <= 65535 or port in (8083, 18191):
    raise SystemExit("Use a separate MAPI_DEMO_PORT")
for candidate in (port, 18191):
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        probe.bind(("127.0.0.1", candidate))
        probe.listen()

env = dict(os.environ, MAPI_BROWSER_TEST="true", MAPI_DEMO_PORT=str(port))
env.pop("MAPI_SERVICE_KEY", None)
args = ["./gradlew", "demo", "--no-daemon"]
if os.getenv("MAPI_OFFLINE") == "1":
    args += ["--offline", "-x", "frontendInstall"]
server = subprocess.Popen(args, cwd=ROOT, env=env, start_new_session=True)
try:
    for _ in range(150):
        if server.poll() is not None:
            raise SystemExit("Demo exited before readiness")
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/catalog", timeout=2) as r:
                if json.load(r).get("demo") is not True:
                    raise SystemExit("Not a demo")
                break
        except OSError:
            time.sleep(1)
    else:
        raise SystemExit("Demo startup timed out")
    for script in ("test:monitor", "test:overview"):
        subprocess.run(["npm", "run", script], cwd=ROOT / "frontend", env=env, check=True, timeout=180)
finally:
    if server.poll() is None:
        os.killpg(server.pid, signal.SIGINT)
        try:
            server.wait(timeout=15)
        except subprocess.TimeoutExpired:
            os.killpg(server.pid, signal.SIGTERM)
            server.wait(timeout=10)
