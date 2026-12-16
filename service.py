import json
import os
import re
import shutil
import time
import uuid
from pathlib import Path

import numpy as np

import analysis
import data
import engine
from models import COMMITTEE, PARAMS
from strategies import STARTS, STRATEGIES

ROOT = Path(__file__).resolve().parent
RUNS, UPLOADS = ROOT / "runs", ROOT / "uploads"
HOST = dict(cpu=os.cpu_count() or 1, launch=None, alive=lambda key: False, stop=lambda key: None)


def setup(root=None):
    global RUNS, UPLOADS
    if root:
        RUNS, UPLOADS, data.DATASETS = Path(root) / "runs", Path(root) / "uploads", Path(root) / "datasets"
    for p in (RUNS, UPLOADS, data.DATASETS):
        p.mkdir(parents=True, exist_ok=True)


def new_id():
    return time.strftime("%Y%m%d_%H%M%S_") + uuid.uuid4().hex[:4]


def inside(base, key):
    if not re.fullmatch(r"[\w\-]+", key or "") or not (base / key).is_dir():
        raise ValueError("找不到这条记录")
    return base / key


def load(p):
    for _ in range(20):
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except PermissionError:
            time.sleep(0.05)
    raise ValueError("结果文件正被其他程序占用，请稍后再试")


def status(folder):
    s = load(folder / "status.json")
    if s["state"] == "运行中" and not HOST["alive"](folder.name):
        s = load(folder / "status.json")
        if s["state"] == "运行中":
            log = (folder / "log.txt").read_text(encoding="utf-8", errors="ignore")[-400:] if (folder / "log.txt").exists() else ""
            s = dict(s, state="出错", error="平台关闭或计算中断，请重新建实验。" + log)
            engine.write(folder / "status.json", s)
    return s


def options(q, body):
    return dict(params=PARAMS, committee=COMMITTEE, starts=STARTS, cpu=HOST["cpu"],
                strategies=[dict(v, id=k) for k, v in STRATEGIES.items()],
                semi=[dict(id=k, tasks=v[0], desc=v[1]) for k, v in engine.SEMI.items()])


def upload(q, body):
    name, raw = body
    ext = Path(name).suffix.lower()
    if ext not in (".xlsx", ".xls", ".csv"):
        raise ValueError("只支持 xlsx、xls、csv 文件")
    key = new_id() + ext
    (UPLOADS / key).write_bytes(raw)
    try:
        return dict(file=key, name=name, sheets=data.sheets(UPLOADS / key))
    except Exception as e:
        raise ValueError(f"文件读不出来：{e}")


def source(d):
    if not d or not d.get("file"):
        return None
    if not re.fullmatch(r"[\w\-]+\.(xlsx|xls|csv)", d["file"]) or not (UPLOADS / d["file"]).exists():
        raise ValueError("上传的文件已失效，请重新上传")
    return dict(path=str(UPLOADS / d["file"]), sheet=d["sheet"], header=d.get("header"), label=d.get("label"))


def datasets(q, body):
    return data.infos()


def add_dataset(q, body):
    s = source(body.get("spectra"))
    if not s:
        raise ValueError("请先上传光谱数据")
    info = data.build(data.DATASETS / new_id(), body.get("name") or "未命名数据", s, source(body.get("content")))
    for d in (body.get("spectra"), body.get("content")):
        if d and d.get("file"):
            (UPLOADS / d["file"]).unlink(missing_ok=True)
    return info


def preview(q, body, key):
    d = data.load(inside(data.DATASETS, key).name)
    x, g, y = d["x"], d["groups"], d["y"]
    info = load(data.DATASETS / key / "info.json")
    cols = np.unique(np.linspace(0, x.shape[1] - 1, min(x.shape[1], 500)).round().astype(int))
    order = list(info["groups"]) if len(g) else []
    mean = [dict(name=k, values=x[g == k][:, cols].mean(0).round(5).tolist()) for k in order] or [dict(name="全部样品", values=x[:, cols].mean(0).round(5).tolist())]
    content = []
    for j, n in enumerate(d["names"].tolist()):
        v = y[:, j][np.isfinite(y[:, j])]
        if len(v):
            q5 = np.percentile(v, [0, 25, 50, 75, 100])
            hist, edges = np.histogram(v, bins=20)
            content.append(dict(name=n, stats=[float(t) for t in q5], mean=float(v.mean()), hist=hist.tolist(), edges=edges.round(6).tolist()))
    return dict(points=(cols + 1).tolist(), mean=mean, counts=info["groups"], content=content)


def drop_dataset(q, body, key):
    if any(load(p)["dataset"] == key for p in RUNS.glob("*/config.json")):
        raise ValueError("有实验用到这份数据，请先删除对应的实验")
    shutil.rmtree(inside(data.DATASETS, key))
    return dict(ok=True)


def prepare(body):
    inside(data.DATASETS, body["dataset"])
    body["params"] = {m: {**PARAMS[body["task"]][m], **{k: float(v) for k, v in body.get("params", {}).get(m, {}).items()}} for m in PARAMS[body["task"]]}
    return engine.check(body)


def check(q, body):
    c = prepare(body)
    return dict(total=c["total"], pools=c["pools"], skipped=c["skipped"])


def add_run(q, body):
    c = prepare(body)
    folder = RUNS / new_id()
    folder.mkdir()
    c["created"] = time.strftime("%Y-%m-%d %H:%M")
    c["data_name"] = load(data.DATASETS / c["dataset"] / "info.json")["name"]
    c["workers"] = max(1, min(int(c.get("workers") or 1), HOST["cpu"], 60))
    engine.write(folder / "config.json", c)
    engine.write(folder / "status.json", dict(state="运行中", done=0, total=c["total"], begin=time.time()))
    HOST["launch"](folder, c)
    return dict(id=folder.name)


def runs(q, body):
    out = []
    for p in sorted(RUNS.glob("*/config.json"), reverse=True):
        c = load(p)
        out.append(dict({k: c.get(k) for k in ("name", "task", "target", "created", "data_name", "repeats", "workers", "scenarios", "strategies", "starts", "semi", "models", "dataset")}, id=p.parent.name, **status(p.parent)))
    return out


def run(q, body, key):
    f = inside(RUNS, key)
    return dict(config=load(f / "config.json"), status=status(f))


def stop_run(q, body, key):
    f = inside(RUNS, key)
    HOST["stop"](key)
    if load(f / "status.json")["state"] == "运行中":
        engine.write(f / "status.json", dict(load(f / "status.json"), state="已停止"))
    return dict(ok=True)


def drop_run(q, body, key):
    f = inside(RUNS, key)
    HOST["stop"](key)
    shutil.rmtree(f)
    return dict(ok=True)


def view(q):
    return dict(model=q.get("model", "全部"), metric=q.get("metric"), goal=min(0.999, max(0.1, float(q.get("goal", 0.9)))),
                **{k: int(q[k]) if q.get(k) else None for k in ("pool", "origins", "n")})


def results(q, body, key):
    f = inside(RUNS, key)
    return analysis.analyse(f, load(f / "config.json"), **view(q))


def export(q, body, key):
    f = inside(RUNS, key)
    cfg = load(f / "config.json")
    name = re.sub(r'[\\/:*?"<>|]', "_", cfg.get("name") or key) + ".xlsx"
    return name, analysis.export(f, cfg, data.load(cfg["dataset"]), **view(q)).getvalue()


def progress(key, done, seconds):
    f = RUNS / key
    s = load(f / "status.json")
    if s["state"] == "运行中":
        engine.write(f / "status.json", dict(s, done=done, seconds=seconds))


def finish(key, rows, picks, seconds, error=None):
    f = RUNS / key
    s = load(f / "status.json")
    if s["state"] != "运行中":
        return
    if error:
        engine.write(f / "status.json", dict(s, state="出错", error=error, seconds=seconds))
        return
    engine.save(f, rows, picks)
    engine.write(f / "status.json", dict(s, state="完成", done=s["total"], seconds=seconds))


ROUTES = [
    ("GET", r"/options", options), ("POST", r"/upload", upload), ("GET", r"/datasets", datasets), ("POST", r"/datasets", add_dataset),
    ("DELETE", r"/datasets/([\w\-]+)", drop_dataset), ("GET", r"/datasets/([\w\-]+)/preview", preview), ("POST", r"/check", check), ("POST", r"/runs", add_run), ("GET", r"/runs", runs),
    ("GET", r"/runs/([\w\-]+)", run), ("POST", r"/runs/([\w\-]+)/stop", stop_run), ("DELETE", r"/runs/([\w\-]+)", drop_run),
    ("GET", r"/runs/([\w\-]+)/results", results), ("GET", r"/runs/([\w\-]+)/export", export),
]


def handle(method, path, query, body):
    for m, pattern, fn in ROUTES:
        hit = re.fullmatch(pattern, path)
        if m == method and hit:
            return fn(query, body, *hit.groups())
    raise LookupError(path)
