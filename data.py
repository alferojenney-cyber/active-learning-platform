import hashlib
import json
import os
import re
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
DATASETS = Path(os.environ.get("DATA_DIR") or ROOT) / "datasets"


def sheets(path):
    if Path(path).suffix.lower() == ".csv":
        return ["csv"]
    with pd.ExcelFile(path, engine="calamine") as f:
        return [s for s in f.sheet_names if not f.parse(s, header=None, nrows=1).empty]


def read_raw(path, sheet):
    if Path(path).suffix.lower() == ".csv":
        for enc in ("utf-8-sig", "gbk"):
            try:
                raw = pd.read_csv(path, header=None, low_memory=False, encoding=enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError("CSV 文件编码无法识别，请另存为 UTF-8 或 xlsx")
    else:
        raw = pd.read_excel(path, sheet_name=sheet, header=None, engine="calamine")
    raw = raw.dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)
    raw.columns = range(raw.shape[1])
    if raw.empty:
        raise ValueError(f"工作表“{sheet}”是空的")
    return raw


def is_number(v):
    if "_" in str(v):
        return False
    try:
        float(v)
        return True
    except (TypeError, ValueError):
        return False


def guess(raw):
    head = [v for v in raw.iloc[0] if not pd.isna(v)]
    header = np.mean([not is_number(v) for v in head]) > 0.5
    col = raw.iloc[int(header):, 0]
    name = str(raw.iloc[0, 0]).strip().lower() if header else "-"
    text = np.mean([not is_number(v) for v in col]) > 0.5
    label = text or name in ("", "nan", "category", "label", "class", "产地", "类别", "标签", "编号")
    return bool(header), bool(label)


def numeric(frame, what):
    out = frame.apply(pd.to_numeric, errors="coerce").to_numpy(float)
    bad = np.argwhere(~np.isfinite(out))
    if len(bad):
        r, c = bad[0]
        raise ValueError(f"{what}有 {len(bad)} 个空值或非数字，第一个在第 {frame.index[r] + 1} 行第 {frame.columns[c] + 1} 列")
    return out


def clean_label(v):
    return str(int(v)) if isinstance(v, (int, float)) and float(v).is_integer() else str(v).strip()


def to_class(ids):
    short = [re.sub(r"[_\-]\d+$", "", s) for s in ids]
    return ids if len(set(ids)) < len(ids) / 2 else short


def build(folder, name, spectra, content=None):
    raw = read_raw(**{k: spectra[k] for k in ("path", "sheet")})
    g_head, g_label = guess(raw)
    header = g_head if spectra.get("header") is None else spectra["header"]
    label = g_label if spectra.get("label") is None else spectra["label"]
    body = raw.iloc[int(header):]
    ids = [clean_label(v) for v in body.iloc[:, 0]] if label else [str(i + 1) for i in range(len(body))]
    x = numeric(body.iloc[:, int(label):], "光谱表")
    groups = to_class(ids) if label else None
    notes, y, names = [], None, []

    if content:
        c = read_raw(**{k: content[k] for k in ("path", "sheet")})
        c_head, c_label = guess(c)
        cbody = c.iloc[int(c_head):]
        names = [str(v).strip() for v in c.iloc[0, int(c_label):]] if c_head else [f"含量{i + 1}" for i in range(c.shape[1] - int(c_label))]
        y = numeric(cbody.iloc[:, int(c_label):], "含量表")
        if len(y) != len(x):
            raise ValueError(f"光谱表有 {len(x)} 个样品，含量表有 {len(y)} 个，数量对不上")
        cid = [clean_label(v) for v in cbody.iloc[:, 0]] if c_label else None
        if label and cid and len(set(ids)) == len(ids) and set(cid) == set(ids):
            pos = {s: i for i, s in enumerate(cid)}
            y = y[[pos[s] for s in ids]]
            notes.append("光谱和含量已按样品编号对应")
        else:
            notes.append("含量表没有可用的样品编号，光谱和含量按行的先后顺序对应，请确认两张表顺序一致")
        leak = []
        for j in range(x.shape[1]):
            hit = [k for k in range(y.shape[1]) if np.std(y[:, k]) > 0 and np.allclose(x[:, j], y[:, k], rtol=1e-6, atol=0)]
            if hit:
                leak.append((j, names[hit[0]]))
        if leak:
            x = np.delete(x, [j for j, _ in leak], axis=1)
            for j, n in leak:
                notes.append(f"光谱表第 {j + 1 + int(label)} 列与含量“{n}”完全相同，不是光谱，已自动去掉")

    if groups is not None and len(set(groups)) < 2:
        groups = None
    keep = x.std(0) > 0
    if (~keep).any():
        notes.append(f"{int((~keep).sum())} 个波长点在所有样品中数值相同，不含信息，已去掉，剩 {int(keep.sum())} 个")
    x = x[:, keep]
    seen = {}
    for i, row in enumerate(x):
        seen.setdefault(hashlib.md5(row.tobytes()).hexdigest(), []).append(ids[i] if label else f"第{i + 1}行")
    for rows in seen.values():
        if len(rows) > 1:
            notes.append(f"样品 {'、'.join(rows)} 的光谱完全相同，请核对原始数据")
    if not len(x) or not x.shape[1]:
        raise ValueError("光谱表里没有可用的数值列")

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(folder / "data.npz", x=x.astype(np.float32), ids=np.array(ids, str),
                        groups=np.array(groups if groups is not None else [], str),
                        y=y if y is not None else np.zeros((len(x), 0)), names=np.array(names, str))
    counts = pd.Series(groups).value_counts(sort=False).to_dict() if groups is not None else {}
    info = dict(id=folder.name, name=name, samples=len(x), features=int(x.shape[1]), groups={k: int(v) for k, v in counts.items()},
                targets=names, notes=notes, header=bool(header), label=bool(label))
    (folder / "info.json").write_text(json.dumps(info, ensure_ascii=False), encoding="utf-8")
    return info


def load(ds):
    with np.load(DATASETS / ds / "data.npz") as f:
        return {k: f[k] for k in f.files}


def infos():
    out = [json.loads(p.read_text(encoding="utf-8")) for p in DATASETS.glob("*/info.json")]
    return sorted(out, key=lambda d: d["id"], reverse=True)
