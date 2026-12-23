"""Supervise a single local companion. No Docker socket or remote control API."""
import http.client
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time

PORTS = {"stepnav": range(18701, 18705), "eaai": range(18711, 18716)}
INTERVAL = 30
COOLDOWN = 3600
ROOT = Path("/watch")


def listening(port):
    # Neither companion implements HEAD. A 501 proves the local request
    # handler is alive without calling a provider or reading a cached verdict.
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    try:
        connection.request("HEAD", "/")
        return connection.getresponse().status == 501
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def permission(name):
    peer = "eaai" if name == "stepnav" else "stepnav"
    if not all(map(listening, PORTS[peer])):
        return "SHARED"
    conn = http.client.HTTPConnection("127.0.0.1", 8080, timeout=3)
    try:
        conn.request("GET", "/api/monitor")
        response = conn.getresponse()
        if response.status != 200:
            return "BLOCKED"
        data = json.loads(response.read(1048576))
        if data["paused"] is not False:
            return "PAUSED"
        services = {s["project"]["origin"]: s for s in data["services"]
                    if s["project"]["environment"] == "Local"}
        for port in PORTS[name]:
            service = services[f"http://127.0.0.1:{port}"]
            if service["state"] != "ACTIVE" or (name == "stepnav" and not service["automatic"]):
                return "PAUSED"
        return None
    except (KeyError, ValueError, TypeError, OSError, http.client.HTTPException):
        return "BLOCKED"
    finally:
        conn.close()


def save(path, value):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as stream:
        json.dump(value, stream, separators=(",", ":"))
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(path)


class Watch:
    def __init__(self, name, root=ROOT):
        self.name = name
        self.root = root
        self.misses = dict.fromkeys(PORTS[name], 0)
        self.state = "STARTING"
        self.events = []
        try:
            data = json.loads((root / "status.json").read_text())
            self.events = [item for item in data["events"] if isinstance(item, dict)
                           and isinstance(item.get("at"), int) and isinstance(item.get("state"), str)][:20]
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def record(self, state):
        now = int(time.time())
        events = self.events
        if state != self.state and state != "STARTING" and not (
                state == "OK" and self.state in ("STARTING", "RECOVERED")):
            events = [{"at": now, "state": state}, *events[:19]]
        save(self.root / "status.json", dict(state=state, at=now, events=events))
        self.events = events
        self.state = state

    def tick(self, child, stop):
        alive = child.poll() is None
        for port in self.misses:
            self.misses[port] = 0 if alive and listening(port) else self.misses[port] + 1
        count = max(self.misses.values())
        if count == 0:
            self.record("OK")
            return
        if count < 3:
            self.record("SUSPECT")
            return
        stamp = self.root / "restart.json"
        try:
            last = json.loads(stamp.read_text())
            if type(last) is not int or last < 0:
                raise ValueError()
        except FileNotFoundError:
            last = 0
        except (OSError, ValueError):
            self.record("BLOCKED")
            return
        if time.time() - last < COOLDOWN:
            self.record("COOLDOWN")
            return
        reason = permission(self.name)
        if reason:
            self.record(reason)
            return
        # Last chance to avoid interrupting a briefly busy single-threaded server.
        if stop.is_set() or (alive and all(map(listening, self.misses))):
            return
        save(stamp, int(time.time()))
        self.record("RESTARTING")
        child.restart(stop)
        if not stop.wait(8):
            verified = child.poll() is None and all(map(listening, self.misses))
            self.record("RECOVERED" if verified else "FAILED")


class Child:
    def __init__(self):
        self.process = None
        self.start()

    def start(self):
        self.process = subprocess.Popen([sys.executable, "-IB", "/app/probe.py"])

    def poll(self):
        return self.process.poll() if self.process else 1

    def close(self):
        if self.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()

    def restart(self, stop):
        self.close()
        if not stop.is_set():
            self.start()


def main(name):
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    watch = Watch(name)
    child = Child()
    try:
        while not stop.is_set():
            try:
                if watch.state == "STARTING":
                    watch.record("STARTING")
                if stop.wait(INTERVAL):
                    break
                watch.tick(child, stop)
            except (OSError, ValueError, subprocess.SubprocessError):
                # Stale heartbeat is visible in MAPI. Never restart on a write error.
                print("Probe watch unavailable", file=sys.stderr, flush=True)
                stop.wait(INTERVAL)
    finally:
        child.close()


if __name__ == "__main__":
    main(sys.argv[1])
