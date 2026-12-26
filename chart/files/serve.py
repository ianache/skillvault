import os, subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = "/tmp/repos"

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def _body(self):
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            data = b""
            while True:
                n = int(self.rfile.readline().strip(), 16)
                if n == 0:
                    self.rfile.readline(); break
                data += self.rfile.read(n); self.rfile.readline()
            return data
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""
    def _run(self):
        path, _, query = self.path.partition("?")
        if not path.startswith("/git/"):
            self.send_error(404); return
        body = self._body()
        env = dict(os.environ, GATEWAY_INTERFACE="CGI/1.1", SERVER_PROTOCOL="HTTP/1.1",
                   REQUEST_METHOD=self.command, PATH_INFO=path[4:], QUERY_STRING=query,
                   CONTENT_TYPE=self.headers.get("Content-Type", ""), CONTENT_LENGTH=str(len(body)),
                   GIT_PROJECT_ROOT=ROOT, GIT_HTTP_EXPORT_ALL="1", REMOTE_ADDR=self.client_address[0])
        if self.headers.get("Content-Encoding"): env["HTTP_CONTENT_ENCODING"] = self.headers["Content-Encoding"]
        if self.headers.get("Git-Protocol"): env["GIT_PROTOCOL"] = self.headers["Git-Protocol"]
        p = subprocess.run(["git", "http-backend"], input=body, env=env, capture_output=True)
        sep = b"\r\n\r\n" if b"\r\n\r\n" in p.stdout else b"\n\n"
        head, _, out = p.stdout.partition(sep)
        status = 200
        if not head and not out:
            self.send_error(500); return
        self.send_response(status)
        for line in head.decode("utf-8", "replace").splitlines():
            if not line.strip(): continue
            k, _, v = line.partition(":")
            if k.lower() == "status":
                status = int(v.strip().split()[0]); self.send_response(status)
            else:
                self.send_header(k.strip(), v.strip())
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(out)
    def do_GET(self): self._run()
    def do_POST(self): self._run()
    def log_message(self, fmt, *a): print("%s %s" % (self.address_string(), fmt % a), flush=True)

ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()
