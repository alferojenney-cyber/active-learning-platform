import numpy as np
from scipy.spatial.distance import cdist
from skactiveml.pool import TypiClust, uncertainty_scores, vote_entropy
from skactiveml.stream.budgetmanager import BalancedIncrementalQuantileFilter
from sklearn.cluster import KMeans
from sklearn.linear_model import LogisticRegression, Ridge

from models import COMMITTEE, Classifier, Regressor

S = [
    ("随机", "随机", "基准", "分类 回归", True, False, "随便抽取样品，作为比较的基准"),
    ("最小置信度", "最小置信度", "不确定性", "分类", True, True, "最高类别概率越低越先标注"),
    ("最小间隔", "最小间隔", "不确定性", "分类", True, True, "前两类概率越接近越先标注"),
    ("熵", "熵", "不确定性", "分类", True, True, "各类概率越分散越先标注"),
    ("高斯过程方差", "高斯过程方差", "不确定性", "回归", True, False, "高斯过程给出的预测标准差越大越先标注"),
    ("核心集", "核心集（GSx）", "代表性与多样性", "分类 回归", True, False, "离已标注样品最远的先标注"),
    ("典型聚类", "典型聚类（TypiClust）", "代表性与多样性", "分类 回归", False, False, "聚类后，从还没有标注样品的类里挑最典型的"),
    ("期望误差减少", "期望误差减少", "影响力", "分类", False, False, "估计标注后全体样品的误差会降低多少"),
    ("期望梯度长度", "期望梯度长度", "影响力", "分类", True, False, "估计标注后模型参数会变化多少"),
    ("期望模型变化", "期望模型变化（EMCM）", "影响力", "回归", True, True, "估计标注后模型参数会变化多少"),
    ("委员会", "委员会查询", "委员会", "分类 回归", True, False, "多个模型的预测分歧越大越先标注"),
    ("间隔+多样性+密度", "不确定性 × 多样性 × 密度", "混合", "分类", False, True, "概率接近、离已标注样品远、周围样品多的先标注"),
    ("委员会+多样性", "委员会 × 多样性", "混合", "分类 回归", True, False, "模型分歧大、离已标注样品远的先标注"),
    ("委员会+多样性+密度", "委员会 × 多样性 × 密度", "混合", "分类 回归", False, False, "模型分歧大、离已标注样品远、周围样品多的先标注"),
    ("改进贪婪采样", "改进贪婪采样（iGS）", "混合", "回归", True, True, "光谱和预测含量都与已标注样品差别大的先标注"),
]
STRATEGIES = {s[0]: dict(zip(("name", "kind", "tasks", "stream", "own_model", "desc"), s[1:])) for s in S}
STARTS = {"随机": "随机抽取起始样品", "聚类": "K 均值聚类，每类取离中心最近的样品", "典型": "聚类后每类取周围最密集的样品", "最远点": "每次取离已选样品最远的样品"}
DISTANCE = {"核心集", "间隔+多样性+密度", "委员会+多样性", "委员会+多样性+密度"}


def start(method, z, d, k, rng):
    n = len(z)
    if method == "随机":
        return rng.choice(n, k, replace=False).tolist()
    if method == "最远点":
        lab = [int(rng.integers(n))]
        while len(lab) < k:
            lab.append(int(np.argmax(np.where(np.isin(np.arange(n), lab), -1, d[:, lab].min(1)))))
        return lab
    km = KMeans(k, n_init=5, random_state=int(rng.integers(2 ** 31))).fit(z)
    if method == "聚类":
        far = cdist(z, km.cluster_centers_)
    else:
        near = np.sort(d, axis=1)[:, 1:min(21, n)].mean(1)
        far = np.repeat(near[:, None], k, 1)
    lab = []
    for c in range(k):
        for i in np.argsort(np.where(km.labels_ == c, far[:, c], np.inf)):
            if i not in lab:
                lab.append(int(i))
                break
    return lab


class Scorer:
    def __init__(self, strategy, task, model, params, z, d, y, n_class, rng):
        self.s, self.task, self.model, self.params = strategy, task, model, params
        self.z, self.d, self.y, self.n_class, self.rng = z, d, y, n_class, rng
        off = d[np.triu_indices(len(d), 1)]
        self.width = np.median(off) or 1.0
        self.density = np.exp(-d ** 2 / (2 * self.width ** 2)).mean(1)

    def fit(self, name, lab):
        if self.task == "分类":
            return Classifier(name, self.params[name]).fit(self.z[lab], self.y[lab], self.n_class)
        return Regressor(name, self.params[name]).fit(self.z[lab], self.y[lab])

    def base(self, lab, c):
        s, z = self.s, self.z
        if s == "随机":
            return self.rng.random(len(c))
        if s == "核心集":
            return np.ones(len(c))
        if s in ("最小置信度", "最小间隔", "熵", "间隔+多样性+密度"):
            p = self.fit(self.model, lab).proba(z[c])
            method = {"最小置信度": "least_confident", "熵": "entropy"}.get(s, "margin_sampling")
            return uncertainty_scores(p / p.sum(1, keepdims=True), method=method)
        if s == "高斯过程方差":
            return Regressor("GPR", {}).fit(z[lab], self.y[lab]).std(z[c])
        if s.startswith("委员会"):
            team = [self.fit(m, lab) for m in COMMITTEE[self.task]]
            if self.task == "回归":
                return np.std([m.predict(z[c]) for m in team], axis=0)
            p = np.array([m.proba(z[c]) for m in team])
            votes = vote_entropy(p.argmax(2).T, np.arange(self.n_class))
            q = p.mean(0)
            kl = (p * np.log((p + 1e-12) / (q + 1e-12))).sum(2).mean(0)
            return votes + kl
        if s == "期望梯度长度":
            if len(np.unique(self.y[lab])) < 2:
                return np.ones(len(c))
            p = LogisticRegression(C=10.0, max_iter=300).fit(z[lab], self.y[lab]).predict_proba(z[c])
            norm = np.sqrt(np.maximum((p ** 2).sum(1, keepdims=True) - 2 * p + 1, 0))
            return (p * norm).sum(1) * np.sqrt((z[c] ** 2).sum(1) + 1)
        if s == "期望模型变化":
            f = self.fit(self.model, lab).predict(z[c])
            boot = []
            for _ in range(6):
                b = self.rng.choice(lab, len(lab))
                boot.append(Ridge(0.01).fit(z[b], self.y[b]).predict(z[c]))
            return np.abs(np.array(boot) - f).mean(0) * np.sqrt((z[c] ** 2).sum(1) + 1)
        if s == "期望误差减少":
            kernel = np.exp(-2.0 * self.d ** 2)
            votes = kernel[:, lab] @ np.eye(self.n_class)[self.y[lab]] + 1e-3
            risk = np.empty(len(c))
            for i, j in enumerate(c):
                p = votes[j] / votes[j].sum()
                after = np.repeat(votes[c][None], self.n_class, 0)
                after[np.arange(self.n_class), :, np.arange(self.n_class)] += kernel[c, j]
                risk[i] = p @ (1 - after.max(2) / after.sum(2)).mean(1)
            return risk.max() - risk
        raise ValueError(s)

    def utility(self, lab, c, u=None):
        u = self.base(lab, c) if u is None else u
        if self.s in DISTANCE:
            u = u * self.d[np.ix_(c, lab)].min(1)
        if self.s.endswith("密度"):
            u = u * self.density[c]
        return u

    def pick(self, lab, c, k):
        seed = int(self.rng.integers(2 ** 31))
        if self.s == "典型聚类":
            y = np.full(len(self.z), np.nan)
            y[lab] = self.y[lab]
            return [int(i) for i in TypiClust(random_state=seed, cluster_algo_dict={"n_init": 1}).query(self.z, y, candidates=c, batch_size=k)]
        if self.s == "改进贪婪采样":
            f = self.fit(self.model, lab).predict(self.z)
            known = list(self.y[lab])
            out = []
            for _ in range(k):
                ref = lab + out
                u = self.d[np.ix_(c, ref)].min(1) * np.abs(f[c][:, None] - np.array(known)[None]).min(1)
                u[np.isin(c, out)] = -1
                out.append(int(c[np.argmax(u)]))
                known.append(f[out[-1]])
            return out
        u, out = self.base(lab, c), []
        tie = self.rng.random(len(c)) * 1e-9
        for _ in range(k):
            v = self.utility(lab + out, c, u) + tie
            v[np.isin(c, out)] = -np.inf
            out.append(int(c[np.argmax(v)]))
        return out

    def stream_utility(self, lab, c):
        if self.s == "改进贪婪采样":
            f = self.fit(self.model, lab).predict(self.z[c])
            return self.d[np.ix_(c, lab)].min(1) * np.abs(f[:, None] - self.y[lab][None]).min(1)
        return self.utility(lab, c)


def pool_run(scorer, lab, batch, limit):
    lab, n = list(lab), len(scorer.z)
    while len(lab) < limit:
        c = np.setdiff1d(np.arange(n), lab)
        lab += scorer.pick(lab, c, min(batch, limit - len(lab)))
    return lab, [n] * (len(lab) + 1), np.arange(n)


def stream_run(scorer, lab, batch, limit):
    lab, n = list(lab), len(scorer.z)
    first = len(lab)
    order = scorer.rng.permutation(np.setdiff1d(np.arange(n), lab))
    arrive = np.r_[lab, order].astype(int)
    budget = min(1.0, (limit - first) / max(len(order), 1))
    if budget >= 1:
        return arrive[:limit].tolist(), list(range(limit + 1)), arrive
    gate = BalancedIncrementalQuantileFilter(budget=budget, w=100, w_tol=10)
    arrived = [first] * (first + 1)
    i = 0
    while i < len(order) and len(lab) < limit:
        u = np.nan_to_num(scorer.stream_utility(lab, order[i:]))
        added = 0
        for v in u:
            hit = gate.query_by_utility(np.array([v]))
            if not hit and len(order) - i <= limit - len(lab):
                hit = [0]
            gate.update(np.zeros((1, 1)), hit, np.array([v]))
            i += 1
            if hit:
                lab.append(int(order[i - 1]))
                arrived.append(first + i)
                added += 1
                if added == batch or len(lab) >= limit:
                    break
    return lab, arrived, arrive
