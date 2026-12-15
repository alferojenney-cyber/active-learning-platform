import io
import json

import numpy as np
import pandas as pd
from scipy.stats import wilcoxon

from strategies import STRATEGIES

ARM = ["场景", "策略", "起始", "半监督"]


def read(folder):
    r = pd.read_csv(folder / "results.csv", encoding="utf-8-sig", keep_default_na=False, na_values=[""])
    r[["场景", "策略", "起始", "半监督"]] = r[["场景", "策略", "起始", "半监督"]].fillna("")
    return r


def num(v, k=4):
    return None if v is None or not np.isfinite(v) else round(float(v), k)


def pairs(a, b, test=True):
    d = (a - b).dropna()
    if not len(d):
        return None
    p = wilcoxon(d).pvalue if test and len(d) >= 5 and (d != 0).any() else np.nan
    return dict(diff=num(d.mean()), win=int((d > 0).sum()), reps=len(d), p=num(p, 5))


def holm(rows):
    groups = {}
    for r in rows:
        if r.get("p") is not None:
            groups.setdefault((r["scene"], r["start"], r["semi"]), []).append(r)
    for ok in groups.values():
        last = 0
        for i, r in enumerate(sorted(ok, key=lambda r: r["p"])):
            last = max(last, min(1.0, r["p"] * (len(ok) - i)))
            r["p_adj"] = num(last, 5)
    most = max(map(len, groups.values()), default=1)
    return next(k for k in range(1, 99) if 2 ** (1 - k) * most < 0.05)


def area(t):
    t = t.dropna()
    n = t.index.to_numpy(float)
    return np.trapezoid(t.to_numpy(), n) / (n[-1] - n[0]) if len(t) > 1 else np.nan


def reach(curve, goal):
    hit = curve.index[curve.to_numpy() >= goal]
    return int(hit[0]) if len(hit) else None


def analyse(folder, cfg, model="全部", pool=None, origins=None, n=None, metric=None, goal=0.9):
    r = read(folder)
    metrics = ["准确率", "F1"] if cfg["task"] == "分类" else ["R2", "RMSE", "MAE"]
    metric = metric if metric in metrics else metrics[0]
    sign = -1 if metric in ("RMSE", "MAE") else 1
    pools, orgs = cfg["pools"], cfg["origins"] or [0]
    pool = pool if pool in pools else pools[-1]
    origins = origins if origins in orgs else orgs[-1]
    if model != "全部":
        r = r[r.模型 == model]
    full = r[r.策略 == "全部标注"]
    r = r[r.策略 != "全部标注"]
    per = r.groupby(["样本池", "产地数"] + ARM + ["标注数", "重复"])[metric].mean().unstack("重复")
    per = per[per.notna().sum(axis=1) == cfg["repeats"]]
    table = {k: t.droplevel(list(range(6))) for k, t in per.groupby(level=list(range(6)))}
    nodes = sorted(r.标注数.unique().tolist())
    n = n if n in nodes else nodes[len(nodes) // 3]
    reps = cfg["repeats"]

    def arm(p, o, *a):
        return table.get((p, o, *a))

    def top(p, o):
        t = full[(full.样本池 == p) & (full.产地数 == o)]
        return t.groupby("重复")[metric].mean().mean()

    arms = [(sc, st, b, se) for sc in cfg["scenarios"] for st in cfg["strategies"] if sc == "池式" or STRATEGIES[st]["stream"]
            for b in cfg["starts"] for se in cfg["semi"]]
    limit = top(pool, origins)
    aim = limit * goal if sign > 0 else limit / goal
    curves, versus, at = [], [], {}
    for a in arms:
        t = arm(pool, origins, *a)
        if t is None or t.empty:
            continue
        mean, sem = t.mean(1), t.std(1) / np.sqrt(reps) if reps > 1 else t.mean(1) * 0
        curves.append(dict(zip(("scene", "strategy", "start", "semi"), a), n=t.index.tolist(), mean=[num(v) for v in mean],
                           low=[num(v) for v in mean - 1.96 * sem], high=[num(v) for v in mean + 1.96 * sem]))
        at[a] = t
    for a, t in at.items():
        b = at.get((a[0], "随机", a[2], "无"))
        row = dict(zip(("scene", "strategy", "start", "semi"), a), at=num(t.loc[n].mean()) if n in t.index else None,
                   sd=num(t.loc[n].std()) if n in t.index and reps > 1 else None, area=num(t.apply(area).mean()), reach=reach(sign * t.mean(1), sign * aim))
        if b is not None and (a[1], a[3]) != ("随机", "无"):
            if n in t.index and n in b.index:
                row.update(pairs(sign * t.loc[n], sign * b.loc[n]))
            rb = reach(sign * b.mean(1), sign * aim)
            row["saved"] = rb - row["reach"] if rb and row["reach"] else None
        versus.append(row)
    need = holm(versus)

    def gain(p, o, sc, st, b, se):
        t, base = arm(p, o, sc, st, b, se), arm(p, o, sc, "随机", b, "无")
        if t is None or base is None or t.empty or n not in t.index or n not in base.index:
            return None
        return dict(value=num(t.loc[n].mean()), **pairs(sign * t.loc[n], sign * base.loc[n], False))

    room = cfg["room"]
    same_pool = max([p for p in pools if p <= min(room.values()) and p <= pool], default=min(pools))
    same_origins = origins if max(pools) <= room[str(origins)] else max(orgs, key=lambda o: room[str(o)])

    def grid(dim, values):
        out = []
        for sc, st, b, se in arms:
            if st == "随机" and se == "无":
                continue
            for v in values:
                g = gain(v if dim == "pool" else same_pool, v if dim == "origins" else same_origins, sc, st, b, se)
                if g:
                    out.append(dict(scene=sc, strategy=st, start=b, semi=se, x=v, **{k: g[k] for k in ("value", "diff", "win", "reps")}))
        return out

    semi = []
    q = r[(r.样本池 == pool) & (r.产地数 == origins) & (r.半监督 != "无")]
    for (sc, st, b, se), t in at.items():
        base = at.get((sc, st, b, "无"))
        if se == "无" or base is None:
            continue
        x = q[(q.场景 == sc) & (q.策略 == st) & (q.起始 == b) & (q.半监督 == se)]
        d = sign * (t - base)
        quality = x.groupby("标注数")[["自动标签数", "自动标签质量"]].mean() if "自动标签数" in x else pd.DataFrame()
        stat = pairs(sign * t.loc[n], sign * base.loc[n]) if n in t.index else {}
        r0, r1 = reach(sign * base.mean(1), sign * aim), reach(sign * t.mean(1), sign * aim)
        semi.append(dict(scene=sc, strategy=st, start=b, semi=se, n=d.index.tolist(), gain=[num(v) for v in d.mean(1)],
                         count=[num(quality.自动标签数.get(i, np.nan), 0) for i in d.index] if len(quality) else [],
                         quality=[num(quality.自动标签质量.get(i, np.nan)) for i in d.index] if len(quality) else [],
                         reach0=r0, reach1=r1, **(stat or {})))
    holm(semi)
    starts = []
    for sc, st, b, se in arms:
        t, base = at.get((sc, st, b, se)), at.get((sc, st, "随机", se))
        if b != "随机" and se == "无" and t is not None and base is not None and n in t.index and n in base.index:
            first = t.index[0]
            starts.append(dict(scene=sc, strategy=st, start=b, first=pairs(sign * t.loc[first], sign * base.loc[first]), now=pairs(sign * t.loc[n], sign * base.loc[n])))
    return dict(metric=metric, metrics=metrics, higher=sign > 0, model=model, models=["全部"] + cfg["models"], pool=pool, pools=pools, origins=origins,
                origin_list=orgs, n=n, nodes=nodes, need=need, same_pool=same_pool, same_origins=same_origins, full=num(limit), aim=num(aim), goal=goal, repeats=reps, curves=curves, versus=versus,
                by_pool=grid("pool", pools), by_origins=grid("origins", orgs), semi=semi, starts=starts)


NAMES = dict(scene="查询场景", strategy="采样策略", start="起始选样", semi="半监督")


def export(folder, cfg, ds, **kw):
    a = analyse(folder, cfg, **kw)
    at = f"标注{a['n']}个时"
    long = pd.DataFrame([dict({NAMES[k]: c[k] for k in NAMES}, 标注数=i, 平均=m, 区间下限=l, 区间上限=h)
                         for c in a["curves"] for i, m, l, h in zip(c["n"], c["mean"], c["low"], c["high"])])
    stat = {"diff": f"{at}比随机高", "win": "更好的重复次数", "reps": "重复次数", "p": "p值", "p_adj": "校正后p值"}
    vs = pd.DataFrame(a["versus"]).rename(columns={**NAMES, **stat, "at": f"{at}{a['metric']}", "sd": "标准差", "area": "曲线平均值",
                                                   "reach": f"达到{a['aim']}所需标注数", "saved": "比随机少标注"})
    grids = {"不同样本池": ("by_pool", "样本池"), "不同产地数": ("by_origins", "产地数")}
    sm = pd.DataFrame([{k: v for k, v in s.items() if not isinstance(v, list)} for s in a["semi"]]).rename(
        columns={**NAMES, **stat, "diff": f"{at}比不加半监督高", "reach0": "不加半监督达标所需标注数", "reach1": "加半监督达标所需标注数"})
    auto = pd.DataFrame([dict({NAMES[k]: s[k] for k in NAMES}, 标注数=i, 自动标签数=c, **{"自动标签正确率" if cfg["task"] == "分类" else "自动标签RMSE": q})
                         for s in a["semi"] for i, c, q in zip(s["n"], s["count"], s["quality"])])
    ids = ds["ids"]
    pick = []
    for p in json.loads((folder / "picks.json").read_text(encoding="utf-8")):
        cut = [0] + [*range(cfg["n_start"], len(p["样品"]), cfg["batch"])] + [len(p["样品"])]
        for turn, (i, j) in enumerate(zip(cut, cut[1:])):
            pick.append((p["样本池"], p["产地数"] or "全部", p["场景"], p["策略"], p["起始"], p["模型"], p["重复"] + 1, turn, j, "、".join(ids[p["样品"][i:j]])))
    pick = pd.DataFrame(pick, columns=["样本池", "产地数", "查询场景", "采样策略", "起始选样", "模型", "重复", "第几轮（0为起始）", "累计标注数", "本轮挑中的样品"]).sort_values(
        ["样本池", "查询场景", "采样策略", "起始选样", "模型", "重复", "第几轮（0为起始）"])
    conf = pd.DataFrame([(k, json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v) for k, v in
                         {**cfg, "导出指标": a["metric"], "导出模型": a["model"], "导出样本池": a["pool"], "导出产地数": a["origins"] or "全部", "全部标注时": a["full"]}.items()], columns=["设置", "值"])
    buf = io.BytesIO()
    with pd.ExcelWriter(buf, engine="xlsxwriter") as w:
        long.to_excel(w, sheet_name="学习曲线", index=False)
        vs.to_excel(w, sheet_name="与随机对比", index=False)
        for name, (k, col) in grids.items():
            pd.DataFrame(a[k]).rename(columns={**NAMES, **stat, "x": col, "value": f"{at}{a['metric']}"}).to_excel(w, sheet_name=name, index=False)
        sm.to_excel(w, sheet_name="半监督作用", index=False)
        auto.to_excel(w, sheet_name="自动标签", index=False)
        pick.to_excel(w, sheet_name="每轮挑中样品", index=False)
        read(folder).assign(重复=lambda t: t.重复 + 1).to_excel(w, sheet_name="全部原始结果", index=False)
        conf.to_excel(w, sheet_name="实验设置", index=False)
        for s in w.sheets.values():
            s.freeze_panes(1, 0)
            s.set_column(0, 40, 16)
    buf.seek(0)
    return buf
