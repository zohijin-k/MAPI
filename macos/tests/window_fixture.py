"""Exercise real AppKit/WebKit on loopback only. No production data or alerts."""
import json
import socket
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

page = b"""<!doctype html><div id="root"><div class="shell">
<a href="https://example.org/project" target="_blank" rel="noreferrer" id="out">project</a>
<a href="#services" id="local">services</a>
<main class="boardPage">
<button class="reportToggle" onclick="document.querySelector('.opsReport').showModal()">Report</button>
<dialog class="opsReport">Report</dialog>
</main></div></div>"""
origin = "http://127.0.0.1:18701"
dashboard = dict(paused=False, routes=[dict(environment="Local", origin=origin, kind="HEALTH",
    path="/health", automatic=True)], services=[dict(project=dict(name="Example", environment="Local",
    origin=origin), state="ACTIVE", automatic=True, endpoints=[dict(id=1, path="/health", kind="HEALTH",
    minutes=15, verified=True, latest=dict(id=201, at="2026-12-20T02:42:00Z", ms=55,
    automatic=True, status=200))])])
calls = []


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        calls.append(self.path)
        if self.path == '/api/health':
            code, content, body = 200, 'application/json', b'{"service":"MAPI","status":"UP"}'
        elif self.path == '/api/monitor':
            code, content, body = 200, 'application/json', json.dumps(dashboard).encode()
        elif self.path == '/':
            code, content, body = (503 if calls.count('/') == 1 else 200), 'text/html', page
        else:
            code, content, body = 404, 'text/plain', b''
        self.send_response(code)
        self.send_header('Content-Type', content)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)


with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with socket.socket() as offline:
        offline.bind(('127.0.0.1', 0))
        offline_port = offline.getsockname()[1]
    # A bound but unlistened socket may time out on macOS. Release the port
    # to exercise the actual connection-refused path when Docker is off.
    subprocess.run(['build/WindowTests', str(server.server_port), str(offline_port)],
                   check=True, timeout=45)
    server.shutdown()
assert calls.count('/') == 6, calls
