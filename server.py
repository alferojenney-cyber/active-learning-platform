import os
import socket
import subprocess
import sys
from pathlib import Path

from flask import Flask, Response, jsonify, request
from werkzeug.exceptions import HTTPException

import service

ROOT = Path(__file__).resolve().parent
app = Flask(__name__, static_folder=str(ROOT / "static"), static_url_path="/static")
app.json.ensure_ascii = False
app.json.sort_keys = False
app.config["MAX_CONTENT_LENGTH"] = 1 << 30
PROCS = {}


def launch(folder, cfg):
    with open(folder / "log.txt", "w", encoding="utf-8") as log:
        PROCS[folder.name] = subprocess.Popen([sys.executable, str(ROOT / "engine.py"), str(folder), str(cfg["workers"]), str(os.getpid())], cwd=ROOT,
                                              stdin=subprocess.DEVNULL if os.name == "nt" else subprocess.PIPE,
                                              stdout=log, stderr=log, start_new_session=os.name != "nt", env={**os.environ, "PYTHONIOENCODING": "utf-8"})


def stop(key):
    p = PROCS.get(key)
    if p is None or p.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        os.killpg(p.pid, 15)
    p.wait(10)


service.HOST.update(launch=launch, stop=stop, alive=lambda key: key in PROCS and PROCS[key].poll() is None)
if os.environ.get("CPUS"):
    service.HOST["cpu"] = int(os.environ["CPUS"])
service.setup(os.environ.get("DATA_DIR"))


@app.errorhandler(Exception)
def fail(e):
    if isinstance(e, HTTPException):
        return jsonify(error=e.description), e.code
    if isinstance(e, ValueError):
        return jsonify(error=str(e)), 400
    if isinstance(e, LookupError):
        return jsonify(error="没有这个功能"), 404
    app.logger.exception(e)
    return jsonify(error=f"程序出错：{e}"), 500


@app.get("/")
def home():
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    return page.replace("<head>", "<head>\n<script>window.LOCAL = true</script>", 1)


@app.route("/api/<path:path>", methods=["GET", "POST", "DELETE"])
def api(path):
    body = (request.files["file"].filename, request.files["file"].read()) if request.files else request.get_json(silent=True)
    out = service.handle(request.method, "/" + path, request.args.to_dict(), body)
    if path.endswith("/export"):
        name, raw = out
        return Response(raw, mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": "attachment; filename*=UTF-8''" + __import__("urllib.parse").parse.quote(name)})
    return jsonify(out)


def free_port(first):
    for port in range(first, first + 50):
        with socket.socket() as s:
            s.settimeout(0.5)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                continue
        try:
            with socket.socket() as s:
                s.bind(("127.0.0.1", port))
            return port
        except OSError:
            continue
    raise SystemExit("没有可用的端口")


if __name__ == "__main__":
    import threading
    import webbrowser

    from waitress import serve

    port = free_port(int(os.environ.get("PORT", 8600)))
    host = os.environ.get("HOST", "127.0.0.1")
    if os.environ.get("NO_BROWSER") is None:
        threading.Timer(1.5, webbrowser.open, [f"http://127.0.0.1:{port}"]).start()
    print(f"平台已启动：http://127.0.0.1:{port}  （关闭本窗口即停止）", flush=True)
    serve(app, host=host, port=port, threads=8)
