#!/usr/bin/env python3
"""Taryl's background helper.

Taryl.app starts it on 127.0.0.1 and opens the page from it. It serves the page and looks after
the imported folder: lists it, serves its files and photo thumbnails, and saves every file you
import into it. It quits by itself once Taryl has been closed for a few minutes.
"""
import argparse, hashlib, json, mimetypes, os, subprocess, threading, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# the formats Chrome can open; anything else in the folder is left out of the list
KINDS = {
    'img': {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp'},
    'audio': {'.wav', '.aif', '.aiff', '.mp3', '.m4a', '.flac', '.ogg', '.aac'},
    'midi': {'.mid', '.midi'},
}

# set here because browsers refuse scripts and styles served with the wrong type
WEB_TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'}

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=47811)
ap.add_argument('--web', help='folder with the built page, served at / (leave out to serve only the imported folder)')
ap.add_argument('--imported', required=True, help='folder that holds imported files')
ap.add_argument('--build-id', default='dev')
ap.add_argument('--idle', type=int, default=300, help='quit after this many seconds without requests (0: never)')
args = ap.parse_args()

IMPORTED = os.path.abspath(args.imported)
WEB = os.path.realpath(args.web) if args.web else None
THUMBS = os.path.expanduser('~/Library/Caches/Taryl/thumbs')
os.makedirs(IMPORTED, exist_ok=True)
os.makedirs(THUMBS, exist_ok=True)
HOSTS = {f'127.0.0.1:{args.port}', f'localhost:{args.port}'}
save_lock = threading.Lock()
last_seen = [time.time()]


def kind_of(name):
    ext = os.path.splitext(name)[1].lower()
    return next((k for k, exts in KINDS.items() if ext in exts), None)


def imported_path(raw):
    """Path of a file directly inside the imported folder, or None for anything else."""
    name = urllib.parse.unquote(raw)
    if not name or name.startswith('.') or any(c in name for c in '/\\\0'):
        return None
    return os.path.join(IMPORTED, name)


def web_path(raw):
    """Path of a file of the built page, or None for anything outside its folder."""
    name = urllib.parse.unquote(raw).lstrip('/') or 'index.html'
    if not WEB or '\0' in name:
        return None
    path = os.path.realpath(os.path.join(WEB, name))
    return path if path.startswith(WEB + os.sep) and os.path.isfile(path) else None


def same_content(path, data):
    if os.path.getsize(path) != len(data):
        return False
    with open(path, 'rb') as f:
        return f.read() == data


def save(name, data, mtime_ms):
    """Writes data as `name`, or as "name 2.ext" etc. if a different file already has that name.
    Returns (stored name, True if written / False if that exact file was already there)."""
    base, ext = os.path.splitext(name)
    with save_lock:
        for i in range(1, 10000):
            cand = name if i == 1 else f'{base} {i}{ext}'
            path = os.path.join(IMPORTED, cand)
            if os.path.exists(path):
                if same_content(path, data):
                    return cand, False
                continue
            tmp = os.path.join(IMPORTED, f'.{cand}.part')
            with open(tmp, 'wb') as f:
                f.write(data)
            if mtime_ms:
                os.utime(tmp, (time.time(), mtime_ms / 1000))   # keep the original file's date
            os.replace(tmp, path)
            return cand, True
    raise OSError('too many files with that name')


def thumbnail(path):
    st = os.stat(path)
    key = hashlib.sha1(f'{path}|{st.st_size}|{st.st_mtime_ns}'.encode()).hexdigest()
    out = os.path.join(THUMBS, key + '.jpg')
    if not os.path.exists(out):
        subprocess.run(['sips', '-Z', '400', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', path, '--out', out],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    return out


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def guard(self, write=False):
        last_seen[0] = time.time()
        # refuse other hosts (DNS rebinding) and, for changes, requests a web page could forge:
        # the custom header makes browsers ask first, and this server never says yes to that
        if self.headers.get('Host') not in HOSTS or (write and self.headers.get('X-Taryl') != '1'):
            self.reply(403, b'forbidden')
            return False
        return True

    def reply(self, code, body=b'', ctype='text/plain; charset=utf-8'):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def json(self, obj, code=200):
        self.reply(code, json.dumps(obj), 'application/json')

    def send_file(self, path, ctype=None, cache=False):
        self.send_response(200)
        self.send_header('Content-Type', ctype or mimetypes.guess_type(path)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(os.path.getsize(path)))
        self.send_header('Cache-Control', 'max-age=86400' if cache else 'no-store')
        self.end_headers()
        with open(path, 'rb') as f:
            while chunk := f.read(1 << 20):
                self.wfile.write(chunk)

    def do_GET(self):
        if not self.guard():
            return
        path = urllib.parse.urlsplit(self.path).path
        if path == '/api/ping':
            return self.reply(200, f'taryl {args.build_id}')
        if path == '/api/files':
            files = []
            for e in os.scandir(IMPORTED):
                k = kind_of(e.name)
                if k and e.is_file() and not e.name.startswith('.'):
                    st = e.stat()
                    files.append({'name': e.name, 'kind': k, 'size': st.st_size, 'mtime': st.st_mtime})
            files.sort(key=lambda f: -f['mtime'])
            return self.json(files)
        for prefix in ('/imported/', '/thumb/'):
            if path.startswith(prefix):
                p = imported_path(path[len(prefix):])
                if not p or not os.path.isfile(p):
                    return self.reply(404, 'not found')
                if prefix == '/imported/':
                    return self.send_file(p)
                try:
                    return self.send_file(thumbnail(p), 'image/jpeg', cache=True)
                except Exception:
                    return self.reply(415, 'no thumbnail')
        p = web_path(path)
        if p:
            return self.send_file(p, WEB_TYPES.get(os.path.splitext(p)[1]))
        self.reply(404, 'not found')

    def do_PUT(self):
        if not self.guard(write=True):
            return
        path = urllib.parse.urlsplit(self.path).path
        p = imported_path(path[len('/imported/'):]) if path.startswith('/imported/') else None
        if not p:
            return self.reply(400, 'bad file name')
        data = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        try:
            mtime = float(self.headers.get('X-Last-Modified') or 0)
            name, written = save(os.path.basename(p), data, mtime)
        except Exception as e:
            return self.reply(500, str(e))
        self.json({'name': name, 'copied': written})

    def do_POST(self):
        if not self.guard(write=True):
            return
        path = urllib.parse.urlsplit(self.path).path
        if path == '/api/reveal':
            subprocess.Popen(['open', IMPORTED])
            return self.reply(204)
        if path == '/api/quit':
            self.reply(204)
            threading.Thread(target=server.shutdown, daemon=True).start()
            return
        self.reply(404, 'not found')


def watch_idle():
    while True:
        time.sleep(15)
        if time.time() - last_seen[0] > args.idle:
            server.shutdown()
            return


server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
if args.idle:
    threading.Thread(target=watch_idle, daemon=True).start()
server.serve_forever()
