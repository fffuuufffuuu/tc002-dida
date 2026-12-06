"""Serve the simulator and forward checked gallery selections over the local bridge."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
from threading import Lock, Thread
from uuid import uuid4

HOST = "127.0.0.1"
PORT = 18742
API = "/api/gallery"
ARTWORK_IDS = {0, 1, 2}
MAX_CUSTOM_ARTWORK = 24
MAX_REQUEST_BYTES = 32 * 1024
ARTWORK_FIELDS = {"id", "name", "palette", "pixels"}
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/core.js": ("core.js", "text/javascript; charset=utf-8"),
    "/display.js": ("display.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/gallery.js": ("gallery.js", "text/javascript; charset=utf-8"),
    "/gallery-examples.js": ("gallery-examples.js", "text/javascript; charset=utf-8"),
    "/image-import.js": ("image-import.js", "text/javascript; charset=utf-8"),
    "/prototype.css": ("prototype.css", "text/css; charset=utf-8"),
    "/tomato-10x11.svg": ("tomato-10x11.svg", "image/svg+xml"),
}


def valid_custom(item):
    if not isinstance(item, dict) or item.keys() != ARTWORK_FIELDS:
        return False
    identifier, name, palette, pixels = (item[key] for key in ("id", "name", "palette", "pixels"))
    return (isinstance(identifier, str) and re.fullmatch(r"[a-f0-9]{32}", identifier)
            and isinstance(name, str) and name.strip() and len(name.encode("utf-16-le", "surrogatepass")) <= 96
            and not re.search(r"[\x00-\x1f\x7f]", name)
            and isinstance(palette, list) and 1 <= len(palette) <= 16
            and all(isinstance(color, str) and re.fullmatch(r"[a-f0-9]{6}", color) for color in palette)
            and isinstance(pixels, str) and len(pixels) == 46 * 16
            and re.fullmatch(r"[a-f0-9]+", pixels) and all(int(pixel, 16) < len(palette) for pixel in pixels))


def valid_selection(ids, custom):
    if (not isinstance(ids, list) or not isinstance(custom, list) or len(custom) > MAX_CUSTOM_ARTWORK
            or len(ids) > len(ARTWORK_IDS) + len(custom) or not all(valid_custom(item) for item in custom)):
        return False
    custom_ids = {item["id"] for item in custom}
    return (len(custom_ids) == len(custom)
            and all((type(item) is int and item in ARTWORK_IDS) or (isinstance(item, str) and item in custom_ids) for item in ids)
            and len(set(ids)) == len(ids) and {item for item in ids if isinstance(item, str)} == custom_ids)


class GalleryUpload:
    def __init__(self):
        self.lock = Lock()
        self.device = None
        self.pending = None

    def snapshot(self):
        with self.lock:
            return {"device": self.device, "pending": self.pending}

    def submit(self, ids, custom=()):
        with self.lock:
            if self.device is None:
                return None
            current = self.pending or self.device
            if ids == current["ids"] and custom == current.get("custom", ()):
                return current
            self.pending = {"revision": uuid4().hex, "ids": ids}
            if custom:
                self.pending["custom"] = custom
            return self.pending

    def observe(self, data, now):
        device = None
        if isinstance(data, dict):
            reported = data.get("time")
            revision = data.get("revision")
            custom = data.get("custom", [])
            if (type(reported) in (float, int) and now - 16 < reported <= now
                    and valid_selection(data.get("ids"), custom)
                    and (revision is None or (isinstance(revision, str) and re.fullmatch(r"[a-f0-9]{32}", revision)))):
                device = {"revision": revision, "ids": data["ids"]}
                if custom:
                    device["custom"] = custom
        with self.lock:
            self.device = device
            if device is not None and device == self.pending:
                self.pending = None


def serve(root, uploads, port=PORT):
    class GalleryHandler(BaseHTTPRequestHandler):
        def respond(self, status, body, mime):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def respond_json(self, status, data):
            self.respond(status, json.dumps(data).encode("utf-8"), "application/json")

        def valid_host(self):
            return self.headers.get("Host") == f"{HOST}:{self.server.server_port}"

        def do_GET(self):
            if not self.valid_host():
                self.send_error(403)
            elif self.path == API:
                self.respond_json(200, uploads.snapshot())
            elif self.path in ASSETS:
                name, mime = ASSETS[self.path]
                try:
                    body = (root / name).read_bytes()
                except OSError:
                    self.send_error(404)
                    return
                self.respond(200, body, mime)
            else:
                self.send_error(404)

        def do_POST(self):
            if not self.valid_host() or self.headers.get("Origin") != f"http://{HOST}:{self.server.server_port}":
                self.send_error(403)
                return
            if self.path != API:
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_REQUEST_BYTES or self.headers.get_content_type() != "application/json":
                    raise ValueError
                self.connection.settimeout(5)
                payload = json.loads(self.rfile.read(length))
                if isinstance(payload, dict):
                    ids, custom = payload.get("ids"), payload.get("custom", [])
                else:
                    ids, custom = payload, []
                if not valid_selection(ids, custom):
                    raise ValueError
            except (ValueError, OSError, RecursionError):
                self.respond_json(400, {"error": "invalid_gallery"})
                return
            request = uploads.submit(ids, custom or ())
            if request is None:
                self.respond_json(409, {"error": "device_unavailable"})
            else:
                self.respond_json(202, request)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer((HOST, port), GalleryHandler)
    Thread(target=server.serve_forever, daemon=True, name="tc002-gallery").start()
    return server
