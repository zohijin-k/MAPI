"""Only the two co-located lab JVMs can reach these mock routes."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import time

mode = Path('/tmp/mode')
mode.write_text('ok')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        action = mode.read_text().strip()
        # A receipt is durable across JVM kills and always precedes the reply.
        with open('/tmp/hits', 'a') as log:
            log.write(f'{time.time_ns()} {self.server.server_port} {self.path} {action}\n')
        if action == 'hold':
            while mode.read_text().strip() == 'hold':
                time.sleep(.01)
        if action == 'drop':
            return
        if action == 'json':
            time.sleep(.111)
        if action == 'lag':
            time.sleep(1.218)
        if action == 'normal':
            time.sleep(.711)
        if action == 'slow':
            time.sleep(.6)
        self.send_response(429 if action == 'limit' else 200)
        if action == 'limit':
            self.send_header('Retry-After', '30')
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        try:
            self.wfile.write(b'{"status":"ok"}')
        except OSError:
            pass


for port in range(19000, 19010):
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
while True:
    time.sleep(60)
