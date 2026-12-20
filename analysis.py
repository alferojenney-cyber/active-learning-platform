import io
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import rankdata, wilcoxon

from strategies import STRATEGIES

ARM = ["场景", "策略", "起始", "半监督"]


def read(folder):
    r = pd.read_csv(folder / "results.csv", encoding="utf-8-sig", keep_default_na=False, na_values=[""])
    r[["场景", "策略", "起始", "半监督"]] = r[["场景", "策略", "起始", "半监督"]].fillna("")
    return r


def num(v, k=4):
    return None if v is None or not np.isfinite(v) else round(float(v), k)


@lru_cache(maxsize=4096)
def signed_rank(d):
    d = np.array(d)
    d = d[d != 0]
    if not 0 < len(d) <= 13:
        return float(wilcoxon(d).pvalue)
    rank = rankdata(np.abs(d))
    total = signs(len(d)) @ rank
    t = rank[d > 0].sum()
    return float(min(1, 2 * min((total <= t + 1e-9).mean(), (total >= t - 1e-9).mean())))


@lru_cache(maxsize=16)
def signs(k):
    return (np.arange(2 ** k)[:, None] >> np.arange(k) & 1).astype(float)


def pairs(a, b, test=True):
    d = (a - b).dropna()
    if not len(d):
        return None
    p = signed_rank(tuple(d)) if test and len(d) >= 5 and (d != 0).any() else np.nan
    return dict(diff=num(d.mean()), win=int((d > 0).sum()), reps=len(d), p=num(p, 5))


def holm(rows, raw="p", adj="p_adj"):
    groups = {}
    for r in rows:
        if r.get(raw) is not None:
            groups.setdefault((r["scene"], r["start"], r["semi"]), []).append(r)
    for ok in groups.values():
        last = 0
        for i, r in enumerate(sorted(ok, key=lambda r: r[raw])):
            last = max(last, min(1.0, r[raw] * (len(ok) - i)))
            r[adj] = num(last, 5)
    most = max(map(len, groups.values()), default=1)
    return next(k for k in range(1, 99) if 2 ** (1 - k) * most < 0.05)


def area(t):
    t = t.dropna()
    n = t.index.to_numpy(float)
    return np.trapezoid(t.to_numpy(), n) / (n[-1] - n[0]) if len(t) > 1 else np.nan


def reach(curve, goal):
    hit = curve.index[curve.to_numpy() >= goal]
    return int(hit[0]) if len(hit) else None


def hypotheses(cfg, table, arms, at, versus, semi, sign, metric, n, pool, origins, same_pool, same_origins, reps, need, aim):
    keys = ("scene", "strategy", "start", "semi")
    head = [("采样策略", "s"), ("查询场景", "s"), ("起始选样", "s"), ("半监督", "s")]
    who = lambda a: [STRATEGIES[a[1]]["name"], a[0], a[2], a[3]]
    title = lambda a: f"{STRATEGIES[a[1]]['name']}、{a[0]}、{a[2]}起始" + ("" if a[3] == "无" else f"、{a[3]}")
    place = lambda p, o: f"样本池 {p} 个" + (f"、{o} 个产地" if o else "")
    few = f"重复 {reps} 次太少，校正后不可能显著，至少要重复 {need} 次。" if reps < need else ""
    active = [a for a in arms if a[1] != "随机" and a[3] == "无"]
    when = lambda v: v or "未达到"
    col = lambda t: sign * t.loc[n] if t is not None and not t.empty and n in t.index else None

    def verdict(good, bad, total):
        if not total:
            return "没有可比较的结果"
        if few:
            return "重复次数不够"
        if good and bad:
            return "结果不一致"
        return "支持" if good == total else "部分支持" if good else "未得到支持"

    def count(rows, diff="diff", adj="p_adj"):
        sure = [r for r in rows if r.get(adj) is not None and r[adj] < 0.05]
        return sum(r[diff] > 0 for r in sure), sum(r[diff] < 0 for r in sure)

    one = []
    for r in versus:
        a = tuple(r[k] for k in keys)
        b = at.get((a[0], "随机", a[2], "无"))
        if a not in active or b is None or r.get("diff") is None:
            continue
        whole = pairs(sign * at[a].apply(area), sign * b.apply(area)) or {}
        one.append(dict(r, base=num(b.loc[n].mean()), rnd=reach(sign * b.mean(1), sign * aim), whole=whole.get("diff"), whole_p=whole.get("p")))
    holm(one)
    holm(one, "whole_p", "whole_adj")
    g, b = count(one)
    gw, bw = count(one, "whole", "whole_adj")
    out = [dict(title="假设 1：同等标注数量下，主动学习显著好于随机采样", state=verdict(g, b, len(one)),
                text=f"{place(pool, origins)}，标注 {n} 个时，{len(one)} 种主动学习方法中有 {g} 种显著好于随机，{b} 种显著差于随机。按整条学习曲线的平均值比较，{gw} 种显著好于随机，{bw} 种显著差于随机。" + few,
                tables=[dict(name="假设1 与随机对比", cols=head + [(f"标注{n}个时{metric}", "v"), (f"随机的{metric}", "v"), ("比随机好", "d"), ("校正后p值", "p"), ("曲线平均值比随机好", "d"), ("曲线平均值校正后p值", "p"), ("达到目标需标注", "i"), ("随机达到目标需标注", "i")],
                             rows=[who(tuple(r[k] for k in keys)) + [r["at"], r["base"], r["diff"], r.get("p_adj"), r["whole"], r.get("whole_adj"), when(r["reach"]), when(r["rnd"])] for r in sorted(one, key=lambda r: -r["diff"])])])]

    def trend(values, at_value):
        rows = []
        for a in active:
            gap = {}
            for v in values:
                t, r = col(table.get((*at_value(v), *a))), col(table.get((*at_value(v), a[0], "随机", a[2], "无")))
                if t is not None and r is not None:
                    gap[v] = t - r
            if len(gap) > 1:
                ks = sorted(gap)
                rows.append(dict(zip(keys, a), gap=[num(gap[v].mean()) if v in gap else None for v in values], **pairs(gap[ks[-1]], gap[ks[0]])))
        holm(rows)
        return rows

    pools, orgs = cfg["pools"], cfg["origins"]
    sizes = [p for p in pools if p <= cfg["room"][str(same_origins)]]
    rows = trend(sizes, lambda v: (v, same_origins)) if len(sizes) > 1 else []
    g, b = count(rows)
    out.append(dict(title="假设 2：样本规模增大后，主动学习的优势进一步扩大", state=verdict(g, b, len(rows)) if rows else "未设置",
                    text=f"都标注 {n} 个，样本池从 {sizes[0]} 个增加到 {sizes[-1]} 个时，{len(rows)} 种方法中有 {sum(r['diff'] > 0 for r in rows)} 种比随机的优势变大，其中 {g} 种变化显著；{b} 种优势显著变小。" + few if rows else "新建实验时在“样本池大小”里填两个以上的数值，才能回答这个假设。",
                    tables=[dict(name="假设2 样本规模", cols=head + [(f"样本池{v}个时比随机好", "d") for v in sizes] + [("优势的变化", "d"), ("变大的重复次数", "i"), ("校正后p值", "p")],
                                 rows=[who(tuple(r[k] for k in keys)) + r["gap"] + [r["diff"], r["win"], r.get("p_adj")] for r in sorted(rows, key=lambda r: -r["diff"])])] if rows else []))

    sets = sorted({k[:2] for k in table}, key=lambda k: (k[1], k[0]))
    score = {s: {a: v for a in arms for v in [col(table.get((*s, *a)))] if v is not None} for s in sets}
    sets = [s for s in sets if len(score[s]) > 1]
    common = [a for a in arms if sets and all(a in score[s] for s in sets)]
    rank = {a: [] for a in common}
    best = []
    for s in sets:
        order = sorted(common, key=lambda a: -score[s][a].mean())
        for i, a in enumerate(order):
            rank[a].append(i + 1)
        if len(order) < 2:
            continue
        x, y = order[:2]
        rnd = score[s].get((x[0], "随机", x[2], "无"))
        gap = pairs(score[s][x], score[s][y])
        best.append([s[0], s[1] or "全部"] + who(x) + [num(sign * score[s][x].mean()), num((score[s][x] - rnd).mean()) if rnd is not None else None, title(y), gap["diff"], gap["p"]])
    order = sorted(common, key=lambda a: np.mean(rank[a]))
    tables, text = [], "至少选两种方法才能比较。"
    if best:
        lead = order[0]
        wins = sum(r == 1 for r in rank[lead])
        text = f"共 {len(sets)} 种样本池和产地数设置、{len(common)} 种组合。平均名次最好的是“{title(lead)}”，平均第 {np.mean(rank[lead]):.1f} 名，在 {wins} 种设置里排第一。"
        sc = [(s, a) for s in sets for a in active if a[0] == "池式" and a in score[s] and ("流式", *a[1:]) in score[s]]
        if sc:
            d = np.mean([(score[s][a] - score[s][("流式", *a[1:])]).mean() for s, a in sc])
            text += f"同一策略用于池式和流式时，池式平均比流式{'好' if d >= 0 else '差'} {abs(d):.3f}。"
        close = sum(r[-1] is None or r[-1] >= 0.05 for r in best)
        if close:
            text += f"有 {close} 种设置里第一名和第二名的差别不显著，不能只凭名次认定唯一最好。"
        tables = [dict(name="假设3 各设置最好的组合", cols=[("样本池", "i"), ("产地数", "i")] + head + [(f"标注{n}个时{metric}", "v"), ("比随机好", "d"), ("第二名", "s"), ("比第二名好", "d"), ("与第二名比的p值", "p")], rows=best),
                  dict(name="假设3 组合排名", cols=head + [("平均名次", "m"), ("排第一的次数", "i")] + [(f"{place(*s)}时{metric}", "v") for s in sets],
                       rows=[who(a) + [num(np.mean(rank[a]), 1), sum(r == 1 for r in rank[a])] + [num(sign * score[s][a].mean()) for s in sets] for a in order])]
    many = [o for o in orgs if same_pool <= cfg["room"][str(o)]]
    rows = trend(many, lambda v: (same_pool, v)) if len(many) > 1 else []
    if rows:
        g, b = count(rows)
        text += f"样本池都取 {same_pool} 个，产地从 {many[0]} 个增加到 {many[-1]} 个时，{len(rows)} 种方法中 {g} 种比随机的优势显著变大，{b} 种显著变小。"
        tables.append(dict(name="假设3 产地数", cols=head + [(f"{v}个产地时比随机好", "d") for v in many] + [("优势的变化", "d"), ("变大的重复次数", "i"), ("校正后p值", "p")],
                           rows=[who(tuple(r[k] for k in keys)) + r["gap"] + [r["diff"], r["win"], r.get("p_adj")] for r in sorted(rows, key=lambda r: -r["diff"])]))
    else:
        text += "没有设置多个产地数，不能回答是否与产地多样性有关。"
    out.append(dict(title="假设 3：哪种查询场景和采样策略组合最好，是否与样本量、产地数有关", state="见排名" if best else "未设置", text=text, tables=tables))

    rows = [r for r in semi if r["strategy"] != "随机" and r.get("diff") is not None]
    g, b = count(rows)
    less = sum(r["reach0"] is not None and r["reach1"] is not None and r["reach1"] < r["reach0"] for r in rows)
    more = sum(r["reach0"] is not None and (r["reach1"] is None or r["reach1"] > r["reach0"]) for r in rows)
    out.append(dict(title="假设 4：半监督能否进一步提高主动学习的效果、减少标注", state=verdict(g, b, len(rows)) if rows else "未设置",
                    text=f"{place(pool, origins)}，标注 {n} 个时，{len(rows)} 种主动学习与半监督的组合中，{g} 种显著好于不加半监督，{b} 种显著变差。达到目标值所需的标注数，{less} 种减少，{more} 种增加。" + few if rows else "新建实验时在“协同学习策略”里至少勾选一种半监督方法，才能回答这个假设。",
                    tables=[dict(name="假设4 半监督", cols=head + [(f"标注{n}个时比不加好", "d"), ("更好的重复次数", "i"), ("校正后p值", "p"), ("不加时达标需标注", "i"), ("加后达标需标注", "i")],
                                 rows=[who(tuple(r[k] for k in keys)) + [r["diff"], r["win"], r.get("p_adj"), when(r["reach0"]), when(r["reach1"])] for r in sorted(rows, key=lambda r: -r["diff"])])] if rows else []))
    return out


@lru_cache(maxsize=6)
def tables(folder, stamp, repeats, model, metric):
    r = read(Path(folder))
    if model != "全部":
        r = r[r.模型 == model]
    full = r[r.策略 == "全部标注"]
    r = r[r.策略 != "全部标注"]
    per = r.groupby(["样本池", "产地数"] + ARM + ["标注数", "重复"])[metric].mean().unstack("重复")
    per = per[per.notna().sum(axis=1) == repeats]
    return r, full, {k: t.droplevel(list(range(6))) for k, t in per.groupby(level=list(range(6)))}, sorted(r.标注数.unique().tolist())


def analyse(folder, cfg, **kw):
    return report(str(folder), (Path(folder) / "results.csv").stat().st_mtime_ns, json.dumps(cfg, ensure_ascii=False), **kw)


@lru_cache(maxsize=40)
def report(folder, stamp, cfg_text, model="全部", pool=None, origins=None, n=None, metric=None, goal=0.9):
    cfg = json.loads(cfg_text)
    metrics = ["准确率", "F1"] if cfg["task"] == "分类" else ["R2", "RMSE", "MAE"]
    metric = metric if metric in metrics else metrics[0]
    sign = -1 if metric in ("RMSE", "MAE") else 1
    pools, orgs = cfg["pools"], cfg["origins"] or [0]
    pool = pool if pool in pools else pools[-1]
    origins = origins if origins in orgs else orgs[-1]
    r, full, table, nodes = tables(folder, stamp, cfg["repeats"], model, metric)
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
    hyp = hypotheses(cfg, table, arms, at, versus, semi, sign, metric, n, pool, origins, same_pool, same_origins, reps, need, aim)
    return dict(hyp=hyp, metric=metric, metrics=metrics, higher=sign > 0, model=model, models=["全部"] + cfg["models"], pool=pool, pools=pools, origins=origins,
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
        summary = pd.DataFrame([(h["title"], h["state"], h["text"]) for h in a["hyp"]], columns=["假设", "结论", "依据"])
        summary.to_excel(w, sheet_name="四个假设", index=False)
        for t in (t for h in a["hyp"] for t in h["tables"]):
            pd.DataFrame(t["rows"], columns=[c for c, _ in t["cols"]]).to_excel(w, sheet_name=t["name"], index=False)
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
        wrap = w.book.add_format({"text_wrap": True, "valign": "top"})
        w.sheets["四个假设"].set_column(0, 0, 34, wrap)
        w.sheets["四个假设"].set_column(1, 1, 14, wrap)
        w.sheets["四个假设"].set_column(2, 2, 100, wrap)
    buf.seek(0)
    return buf
