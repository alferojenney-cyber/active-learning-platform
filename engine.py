import json
import os
import subprocess
import sys
import threading
import time
import traceback
import warnings
from functools import lru_cache
from pathlib import Path

for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(k, "1")

import numpy as np
import pandas as pd
from scipy.spatial.distance import cdist
from sklearn.decomposition import PCA
from sklearn.metrics import f1_score
from sklearn.preprocessing import StandardScaler
from sklearn.semi_supervised import LabelSpreading

import data
from models import COMMITTEE, Classifier, Regressor
from strategies import STRATEGIES, Scorer, pool_run, start, stream_run

warnings.filterwarnings("ignore")
SEMI = {
    "无": ("分类 回归", "只用标注样品建模"),
    "自训练": ("分类 回归", "模型给未标注样品打标签，只留最有把握的一部分加入训练"),
    "协同训练": ("分类 回归", "由另外几个模型给未标注样品打标签，分类只留意见一致的"),
    "标签传播": ("分类", "按光谱相近程度把标签传给未标注样品，只留把握高的"),
}


def split(y, strata, ratio, rng):
    test = []
    for g in np.unique(strata):
        idx = rng.permutation(np.where(strata == g)[0])
        test += idx[:max(1, round(len(idx) * ratio))].tolist()
    return np.setdiff1d(np.arange(len(y)), test), np.array(sorted(test))


def subset(idx, strata, size, rng):
    if size >= len(idx):
        return idx
    order, rank = rng.permutation(idx), {}
    key = []
    for i in order:
        rank[strata[i]] = rank.get(strata[i], 0) + 1
        key.append(rank[strata[i]])
    return np.sort(order[np.argsort(key, kind="stable")[:size]])


def target(cfg, d):
    if cfg["task"] == "分类":
        classes, y = np.unique(d["groups"], return_inverse=True)
        return y, classes
    return d["y"][:, list(d["names"]).index(cfg["target"])], None


@lru_cache(maxsize=2)
def dataset(ds):
    return data.load(ds)


@lru_cache(maxsize=4)
def prepare(cfg_text, rep, pool, origins):
    cfg = json.loads(cfg_text)
    d = dataset(cfg["dataset"])
    y, classes = target(cfg, d)
    strata = d["groups"] if len(d["groups"]) else np.zeros(len(y), int)
    seed = cfg["seed"] if cfg["split"] == "固定" else cfg["seed"] + rep
    keep = np.arange(len(y))
    if origins:
        names = np.random.default_rng([cfg["seed"] + rep, 1]).permutation(np.unique(strata))[:origins]
        keep = np.where(np.isin(strata, names))[0]
    tr, te = split(y[keep], strata[keep], cfg["test_ratio"], np.random.default_rng([seed, 2]))
    tr, te = keep[tr], keep[te]
    if pool > len(tr):
        raise ValueError(f"样本池 {pool} 超过可用的 {len(tr)} 个")
    tr = subset(tr, strata, pool, np.random.default_rng([cfg["seed"] + rep, 3]))
    x = d["x"].astype(float)
    if cfg["pre"] == "SNV":
        x = (x - x.mean(1, keepdims=True)) / np.where(x.std(1, keepdims=True) > 0, x.std(1, keepdims=True), 1)
    sc = StandardScaler(with_std=cfg["scale"] == "标准化").fit(x[tr])
    k = min(int(cfg["pca"]), len(tr) - 1, x.shape[1])
    p = PCA(k, random_state=0).fit(sc.transform(x[tr]))
    z, zt = p.transform(sc.transform(x[tr])), p.transform(sc.transform(x[te]))
    s = np.where(z.std(0) > 0, z.std(0), 1) * np.sqrt(k)
    z, zt = z / s, zt / s
    if classes is not None and origins:
        used = np.unique(np.r_[y[tr], y[te]])
        y = np.searchsorted(used, y)
        classes = classes[used]
    return dict(z=z, zt=zt, d=cdist(z, z), y=y[tr], yt=y[te], tr=tr, te=te, n_class=0 if classes is None else len(classes), ratio=p.explained_variance_ratio_[:2].tolist())


def make(cfg, name):
    return (Classifier if cfg["task"] == "分类" else Regressor)(name, cfg["params"][name])


def fit(cfg, e, name, x, y):
    return make(cfg, name).fit(x, y, e["n_class"]) if cfg["task"] == "分类" else make(cfg, name).fit(x, y)


def score(cfg, yt, p):
    if cfg["task"] == "分类":
        return dict(准确率=float((p == yt).mean()), F1=float(f1_score(yt, p, average="macro")))
    e = yt - p
    return dict(R2=float(1 - (e ** 2).sum() / ((yt - yt.mean()) ** 2).sum()), RMSE=float(np.sqrt((e ** 2).mean())), MAE=float(np.abs(e).mean()))


def pseudo(cfg, e, name, semi, lab, unl):
    z, y = e["z"], e["y"]
    if cfg["task"] == "分类":
        if semi == "自训练":
            p = fit(cfg, e, name, z[lab], y[lab]).proba(z[unl])
            order = np.argsort(-p.max(1))[:max(1, round(len(unl) * cfg["semi_keep"]))]
            return unl[order], p[order].argmax(1)
        if semi == "协同训练":
            v = np.array([fit(cfg, e, m, z[lab], y[lab]).predict(z[unl]) for m in COMMITTEE["分类"] if m != name])
            ok = (v == v[0]).all(0)
            return unl[ok], v[0][ok]
        if len(np.unique(y[lab])) < 2:
            return unl[:0], y[:0]
        t = np.full(len(z), -1)
        t[lab] = y[lab]
        use = np.r_[lab, unl]
        m = LabelSpreading(kernel="rbf", gamma=10.0, alpha=0.2, max_iter=100).fit(z[use], t[use])
        p = np.nan_to_num(m.label_distributions_[len(lab):])
        order = np.argsort(-p.max(1))[:max(1, round(len(unl) * cfg["semi_keep"]))]
        return unl[order], m.classes_[p[order].argmax(1)]
    others = [m for m in COMMITTEE["回归"] if m != name]
    v = np.array([fit(cfg, e, m, z[lab], y[lab]).predict(z[unl]) for m in others])
    if semi == "协同训练":
        return unl, v.mean(0)
    own = fit(cfg, e, name, z[lab], y[lab]).predict(z[unl])
    order = np.argsort(np.std(np.r_[v, own[None]], axis=0))[:max(1, round(len(unl) * cfg["semi_keep"]))]
    return unl[order], own[order]


def evaluate(cfg, e, name, semi, lab, unl):
    z, y = e["z"], e["y"]
    if semi == "无" or not len(unl):
        return score(cfg, e["yt"], fit(cfg, e, name, z[lab], y[lab]).predict(e["zt"]))
    idx, v = pseudo(cfg, e, name, semi, lab, unl)
    out = score(cfg, e["yt"], fit(cfg, e, name, np.r_[z[lab], z[idx]], np.r_[y[lab], v]).predict(e["zt"]))
    if len(idx):
        err = float((v == y[idx]).mean()) if cfg["task"] == "分类" else float(np.sqrt(((v - y[idx]) ** 2).mean()))
        out.update(自动标签数=len(idx), 自动标签质量=err)
    return out


def nodes(cfg):
    out = list(range(cfg["n_start"], cfg["n_max"] + 1, cfg["batch"]))
    return out if out[-1] == cfg["n_max"] else out + [cfg["n_max"]]


def unit(cfg_text, u):
    cfg = json.loads(cfg_text)
    e = prepare(cfg_text, u["重复"], u["样本池"], u["产地数"])
    key = dict(u)
    rows, picks = [], []
    if u["策略"] == "全部标注":
        lab = np.arange(len(e["z"]))
        for m in cfg["models"]:
            rows.append(dict(key, 模型=m, 半监督="无", 标注数=len(lab), **evaluate(cfg, e, m, "无", lab, lab[:0])))
        return rows, picks
    code = lambda s: int.from_bytes(s.encode(), "little") % (2 ** 32)
    first = start(u["起始"], e["z"], e["d"], cfg["n_start"], np.random.default_rng([cfg["seed"] + u["重复"], code(u["起始"])]))
    own = STRATEGIES[u["策略"]]["own_model"]
    for m in cfg["models"] if own else [None]:
        rng = np.random.default_rng([cfg["seed"] + u["重复"], code(u["策略"]), code(u["场景"])])
        s = Scorer(u["策略"], cfg["task"], m, cfg["params"], e["z"], e["d"], e["y"], e["n_class"], rng)
        lab, arrived, order = (stream_run if u["场景"] == "流式" else pool_run)(s, first, cfg["batch"], cfg["n_max"])
        picks.append(dict(key, 模型=m or "各模型相同", 样品=[int(e["tr"][i]) for i in lab]))
        for n in nodes(cfg):
            if n > len(lab):
                break
            now = np.array(lab[:n])
            unl = np.setdiff1d(order[:arrived[n]], now)
            for name in [m] if own else cfg["models"]:
                for semi in cfg["semi"]:
                    rows.append(dict(key, 模型=name, 半监督=semi, 标注数=n, **evaluate(cfg, e, name, semi, now, unl)))
    return rows, picks


def units(cfg):
    out = []
    for rep in range(cfg["repeats"]):
        for origins in cfg["origins"] or [0]:
            for pool in cfg["pools"]:
                if pool > cfg["room"][str(origins)]:
                    continue
                base = dict(重复=rep, 样本池=pool, 产地数=origins)
                out.append(dict(base, 场景="", 策略="全部标注", 起始=""))
                for sc in cfg["scenarios"]:
                    for st in cfg["strategies"]:
                        if sc == "流式" and not STRATEGIES[st]["stream"]:
                            continue
                        out += [dict(base, 场景=sc, 策略=st, 起始=b) for b in cfg["starts"]]
    return out


def check(cfg):
    d = data.load(cfg["dataset"])
    if cfg["task"] == "分类" and not len(d["groups"]):
        raise ValueError("这份数据没有产地或类别标签，不能做分类")
    if cfg["task"] == "回归" and cfg["target"] not in list(d["names"]):
        raise ValueError("请选择要预测的化合物")
    for k, t in (("models", "模型"), ("strategies", "采样策略"), ("scenarios", "查询场景"), ("starts", "起始选样方法"), ("semi", "半监督方法")):
        if not cfg[k]:
            raise ValueError(f"请至少选择一种{t}")
    strata = d["groups"] if len(d["groups"]) else np.zeros(len(d["x"]), int)
    sizes = pd.Series(strata).value_counts()
    total = len(sizes)
    if not 0 < cfg["test_ratio"] < 0.9:
        raise ValueError("测试集比例应在 0 到 0.9 之间")
    free = sizes - np.maximum(1, (sizes * cfg["test_ratio"]).round())
    for o in cfg["origins"]:
        if not (2 if cfg["task"] == "分类" else 1) <= o <= total:
            raise ValueError(f"产地数 {o} 不合适，数据里一共有 {total} 个产地")
    cfg["origins"] = sorted(set(cfg["origins"]))
    cfg["room"] = {str(o): int(free.nsmallest(o or total).sum()) for o in (cfg["origins"] or [0])}
    cfg["pools"] = sorted(set(cfg["pools"])) or [min(cfg["room"].values())]
    most = max(cfg["room"].values())
    if cfg["pools"][-1] > most:
        raise ValueError(f"去掉测试集后最多有 {most} 个样品可以放进样本池，现在填了 {cfg['pools'][-1]}")
    cfg["skipped"] = [[p, o] for o in cfg["origins"] for p in cfg["pools"] if p > cfg["room"][str(o)]]
    if any(min(cfg["pools"]) > v for v in cfg["room"].values()):
        o, v = min(cfg["room"].items(), key=lambda t: t[1])
        raise ValueError(f"取 {o} 个产地时最多有 {v} 个样品可挑选，请至少填一个不超过 {v} 的样本池")
    if cfg["n_start"] < 2 or cfg["batch"] < 1 or cfg["repeats"] < 1:
        raise ValueError("起始标注数至少 2，每轮标注数和重复次数至少 1")
    if not cfg["n_start"] < cfg["n_max"] <= min(cfg["pools"]):
        raise ValueError(f"最多标注数应大于起始标注数 {cfg['n_start']}，且不超过最小的样本池 {min(cfg['pools'])}")
    if "随机" not in cfg["strategies"]:
        cfg["strategies"] = ["随机"] + cfg["strategies"]
    if "无" not in cfg["semi"]:
        cfg["semi"] = ["无"] + cfg["semi"]
    cfg["total"] = len(units(cfg))
    return cfg


def write(path, obj):
    tmp = Path(str(path) + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    for _ in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.1)


def follow_parent(pid):
    if os.name == "nt":
        import ctypes
        k = ctypes.windll.kernel32
        k.OpenProcess.restype = ctypes.c_void_p
        k.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        k.WaitForSingleObject(k.OpenProcess(0x100000, False, pid), 0xFFFFFFFF)
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(os.getpid())], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        while os.read(0, 1024):
            pass
        os.killpg(0, 9)


def tally(cfg, total, rows):
    metric, pool, origins = "准确率" if cfg["task"] == "分类" else "R2", cfg["pools"][-1], (cfg["origins"] or [0])[-1]
    for r in rows:
        if r["半监督"] == "无" and r["策略"] != "全部标注" and r["样本池"] == pool and r["产地数"] == origins:
            t = total.setdefault((r["场景"], r["策略"], r["标注数"]), [0, 0])
            t[0] += r[metric]
            t[1] += 1
    per = len(cfg["models"]) * len(cfg["starts"])
    return dict(metric=metric, pool=pool, origins=origins, curves=[dict(scene=k[0], strategy=k[1], n=k[2], mean=round(v / c, 4), reps=c / per) for k, (v, c) in sorted(total.items())])


def save(folder, rows, picks):
    pd.DataFrame(rows).to_csv(folder / "results.csv", index=False, encoding="utf-8-sig")
    write(folder / "picks.json", picks)


def main(folder, workers):
    from concurrent.futures import ProcessPoolExecutor, as_completed

    folder = Path(folder)
    cfg = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    text = json.dumps(cfg, ensure_ascii=False)
    todo, rows, picks, t0 = units(cfg), [], [], time.time()
    total, last = {}, 0
    state = dict(state="运行中", done=0, total=len(todo), begin=t0)
    write(folder / "status.json", state)
    try:
        with ProcessPoolExecutor(workers) as ex:
            jobs = [ex.submit(unit, text, u) for u in todo]
            for i, f in enumerate(as_completed(jobs)):
                try:
                    r, p = f.result()
                except Exception:
                    ex.shutdown(wait=False, cancel_futures=True)
                    raise
                rows += r
                picks += p
                live = tally(cfg, total, r)
                if live["curves"] and time.time() - last > 2:
                    last = time.time()
                    write(folder / "live.json", live)
                write(folder / "status.json", dict(state, done=i + 1, seconds=time.time() - t0))
        save(folder, rows, picks)
        write(folder / "status.json", dict(state, state="完成", done=len(todo), seconds=time.time() - t0))
    except Exception as err:
        (folder / "error.txt").write_text(traceback.format_exc(), encoding="utf-8")
        write(folder / "status.json", dict(state, state="出错", error=str(err), seconds=time.time() - t0))


if __name__ == "__main__":
    threading.Thread(target=follow_parent, args=(int(sys.argv[3]),), daemon=True).start()
    main(sys.argv[1], int(sys.argv[2]))
