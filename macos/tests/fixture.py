"""Feed the menu tests only synthetic local data. Never access a running MAPI."""
import json
import subprocess
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

origin = "https://example.org"
routes = []
endpoints = []
for i, (kind, path) in enumerate([("WEB", "/"), ("HEALTH", "/health")]):
    routes.append(dict(environment="Production", origin=origin, kind=kind, path=path, automatic=True))
    latest = dict(id=200+i, at="2026-12-20T02:42:00Z", ms=150, automatic=True,
                  failure="HTTP_ERROR" if i else None, status=503 if i else 200)
    endpoints.append(dict(id=10+i, kind=kind, path=path, minutes=15, verified=True, latest=latest,
                          failureSince=latest["at"] if i else None))
project = dict(name="Example", environment="Production", origin=origin)
service = dict(project=project, state="ACTIVE", automatic=True, endpoints=endpoints)
dashboard = dict(paused=False, routes=routes, services=[service])
calls = []
controls = []


class Handler(BaseHTTPRequestHandler):
    def do_PUT(self):
        assert self.path == "/api/monitor/automation"
        assert self.headers["Content-Type"] == "application/json"
        controls.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(204 if len(controls) <= 2 else 503)
        self.end_headers()

    def do_GET(self):
        calls.append(self.path)
        step = len(calls)
        self.send_response({2: 503, 4: 302}.get(step, 200))
        if step == 4:
            self.send_header("Location", "/unexpected")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        if self.path.startswith("/api/monitor/history?"):
            self.wfile.write(json.dumps(dict(items=[dict(endpoints[1]["latest"], endpoint=11)], total=1)).encode())
            return
        if self.path.startswith("/api/monitor/incidents?"):
            self.wfile.write(json.dumps([dict(openedRun=201, event=199)]).encode())
            return
        self.wfile.write(b"{}" if step == 3 else json.dumps(dashboard).encode())


with HTTPServer(("127.0.0.1", 0), Handler) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    subprocess.run(["build/MenuTests", str(server.server_port)], check=True, timeout=20)
    server.shutdown()
assert calls[:4] == ["/api/monitor"] * 4 and len(calls)==6, calls
assert calls[4].startswith("/api/monitor/history?") and "maxId=210" in calls[4]
assert calls[5].startswith("/api/monitor/incidents?days="), calls
assert controls == [{"paused": True}, {"paused": False}, {"paused": True}]
