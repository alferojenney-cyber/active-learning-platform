import json
import os
import re
import shutil
import time
import uuid
from pathlib import Path

import numpy as np
import pandas as pd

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


def sample(q, body, key, i):
    d = data.load(inside(data.DATASETS, key).name)
    x, g, i = d["x"], d["groups"], int(i)
    if i >= len(x):
        raise ValueError("没有这个样品")
    cols = np.unique(np.linspace(0, x.shape[1] - 1, min(x.shape[1], 500)).round().astype(int))
    same = x[g == g[i]] if len(g) else x
    return dict(id=str(d["ids"][i]), group=str(g[i]) if len(g) else None, points=(cols + 1).tolist(), values=x[i, cols].round(5).tolist(), mean=same[:, cols].mean(0).round(5).tolist(),
                content=[[str(n), float(v)] for n, v in zip(d["names"], d["y"][i])])


def demo(q, body):
    rng = np.random.default_rng(7)
    names, spots = ["化合物 A", "化合物 B", "化合物 C"], np.linspace(0, 1, 300)
    origin = np.repeat(np.arange(1, 9), 45)
    level = rng.uniform(1, 5, (8, 3))[origin - 1] * np.exp(rng.normal(0, 0.28, (360, 3)))
    peak = lambda c, w: np.exp(-((spots - c) / w) ** 2)
    pure = np.array([peak(0.2, 0.05) + 0.5 * peak(0.62, 0.07), peak(0.38, 0.06) + 0.4 * peak(0.8, 0.05), peak(0.5, 0.05) + 0.6 * peak(0.27, 0.06)])
    other = np.array([peak(c, 0.09) for c in (0.1, 0.45, 0.7, 0.92)])
    x = level @ pure + (rng.uniform(0, 2, (8, 4))[origin - 1] + rng.normal(0, 0.45, (360, 4))) @ other + rng.normal(0, 0.08, (360, 300)) + rng.normal(1, 0.15, (360, 1))
    ids = [f"{o}_{i % 45 + 1}" for i, o in enumerate(origin)]
    pd.DataFrame(x.round(4), index=ids, columns=[f"W{i + 1}" for i in range(300)]).to_csv(UPLOADS / "demo_x.csv", encoding="utf-8-sig")
    pd.DataFrame(level.round(4), index=ids, columns=names).to_csv(UPLOADS / "demo_y.csv", encoding="utf-8-sig")
    folder = data.DATASETS / new_id()
    info = data.build(folder, "模拟数据", dict(path=UPLOADS / "demo_x.csv", sheet="csv"), dict(path=UPLOADS / "demo_y.csv", sheet="csv"))
    info["notes"] = ["程序生成的模拟数据，不是真实样品，只用来熟悉操作，结果不能写进论文"] + info["notes"]
    engine.write(folder / "info.json", info)
    return info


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


def live(q, body, key):
    f = inside(RUNS, key) / "live.json"
    return load(f) if f.exists() else dict(curves=[])


def picks(q, body, key):
    f = inside(RUNS, key)
    cfg = load(f / "config.json")
    pool, origins, rep = int(q.get("pool") or cfg["pools"][-1]), int(q.get("origins") or (cfg["origins"] or [0])[-1]), int(q.get("rep") or 1) - 1
    model = q.get("model") if q.get("model") in cfg["models"] else cfg["models"][0]
    if pool > cfg["room"].get(str(origins), 0) or not 0 <= rep < cfg["repeats"]:
        raise ValueError("这个组合没有计算，请换一个样本池或产地数")
    e, d = engine.prepare(json.dumps(cfg, ensure_ascii=False), rep, pool, origins), engine.dataset(cfg["dataset"])
    tr, spot = e["tr"], {int(g): i for i, g in enumerate(e["tr"])}
    r = analysis.read(f)
    r = r[(r.重复 == rep) & (r.样本池 == pool) & (r.产地数 == origins) & (r.半监督 == "无") & (r.模型 == model)]
    metrics = ["准确率", "F1"] if cfg["task"] == "分类" else ["R2", "RMSE", "MAE"]
    score = {k: {m: [analysis.num(v) for v in t.sort_values("标注数")[m]] for m in metrics} for k, t in r.groupby(["场景", "策略", "起始"])}
    arms = [dict(scene=p["场景"], strategy=p["策略"], start=p["起始"], order=[spot[i] for i in p["样品"]], score=score.get((p["场景"], p["策略"], p["起始"]), {}))
            for p in load(f / "picks.json") if (p["重复"], p["样本池"], p["产地数"]) == (rep, pool, origins) and p["模型"] in (model, "各模型相同")]
    return dict(model=model, pool=pool, origins=origins, rep=rep + 1, index=tr.tolist(), ids=d["ids"][tr].tolist(), groups=d["groups"][tr].tolist() if len(d["groups"]) else [],
                value=e["y"].round(5).tolist() if cfg["task"] == "回归" else [], xy=e["z"][:, :2].round(4).tolist(), ratio=e["ratio"], arms=arms)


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
    ("DELETE", r"/datasets/([\w\-]+)", drop_dataset), ("GET", r"/datasets/([\w\-]+)/preview", preview), ("POST", r"/demo", demo), ("GET", r"/datasets/([\w\-]+)/sample/(\d+)", sample),
    ("GET", r"/runs/([\w\-]+)/live", live), ("GET", r"/runs/([\w\-]+)/picks", picks), ("POST", r"/check", check), ("POST", r"/runs", add_run), ("GET", r"/runs", runs),
    ("GET", r"/runs/([\w\-]+)", run), ("POST", r"/runs/([\w\-]+)/stop", stop_run), ("DELETE", r"/runs/([\w\-]+)", drop_run),
    ("GET", r"/runs/([\w\-]+)/results", results), ("GET", r"/runs/([\w\-]+)/export", export),
]


def handle(method, path, query, body):
    for m, pattern, fn in ROUTES:
        hit = re.fullmatch(pattern, path)
        if m == method and hit:
            return fn(query, body, *hit.groups())
    raise LookupError(path)
