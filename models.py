import numpy as np
from sklearn.cross_decomposition import PLSRegression
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import RBF, WhiteKernel
from sklearn.kernel_ridge import KernelRidge
from sklearn.linear_model import LogisticRegression
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor
from sklearn.svm import SVC, SVR

PARAMS = {
    "分类": {"SVM": {"C": 100.0}, "KNN": {"近邻数": 3}, "PLS-DA": {"成分数": 15}, "RF": {"树数": 100}, "逻辑回归": {"C": 100.0}},
    "回归": {"KRR": {"alpha": 0.1}, "SVR": {"C": 10.0, "epsilon": 0.05}, "KNN": {"近邻数": 5}, "PLSR": {"成分数": 15}, "RF": {"树数": 100}, "GPR": {}},
}
COMMITTEE = {"分类": ["SVM", "KNN", "PLS-DA"], "回归": ["KNN", "SVR", "KRR"]}


def softmax(s):
    e = np.exp(s - s.max(1, keepdims=True))
    return e / e.sum(1, keepdims=True)


class Classifier:
    def __init__(self, name, p, seed=0):
        self.name, self.p, self.seed = name, p, seed

    def fit(self, x, y, n_class):
        self.n_class, self.seen = n_class, np.unique(y)
        if len(self.seen) < 2:
            self.m = DummyClassifier(strategy="prior").fit(x, y)
        elif self.name == "SVM":
            self.m = SVC(C=self.p["C"], decision_function_shape="ovr").fit(x, y)
        elif self.name == "KNN":
            self.m = KNeighborsClassifier(min(int(self.p["近邻数"]), len(y)), weights="distance").fit(x, y)
        elif self.name == "RF":
            self.m = RandomForestClassifier(int(self.p["树数"]), random_state=self.seed).fit(x, y)
        elif self.name == "逻辑回归":
            self.m = LogisticRegression(C=self.p["C"], max_iter=500).fit(x, y)
        else:
            k = max(1, min(int(self.p["成分数"]), len(y) - 1, x.shape[1]))
            self.m = PLSRegression(k).fit(x, (y[:, None] == self.seen[None]).astype(float))
        return self

    def proba(self, x):
        if isinstance(self.m, SVC):
            s = self.m.decision_function(x)
            p = softmax(np.c_[-s, s] if s.ndim == 1 else s)
        elif isinstance(self.m, PLSRegression):
            p = np.clip(self.m.predict(x).reshape(len(x), -1), 1e-6, None)
            p = p / p.sum(1, keepdims=True)
        else:
            p = self.m.predict_proba(x)
        out = np.zeros((len(x), self.n_class))
        out[:, self.seen] = p
        return out

    def predict(self, x):
        return self.proba(x).argmax(1)


class Regressor:
    def __init__(self, name, p, seed=0):
        self.name, self.p, self.seed = name, p, seed

    def fit(self, x, y):
        self.mu, self.sd = y.mean(), y.std() or 1.0
        t = (y - self.mu) / self.sd
        if self.name == "KRR":
            m = KernelRidge(alpha=self.p["alpha"], kernel="rbf", gamma=1.0)
        elif self.name == "SVR":
            m = SVR(C=self.p["C"], epsilon=self.p["epsilon"], gamma=1.0)
        elif self.name == "KNN":
            m = KNeighborsRegressor(min(int(self.p["近邻数"]), len(y)), weights="distance")
        elif self.name == "RF":
            m = RandomForestRegressor(int(self.p["树数"]), random_state=self.seed)
        elif self.name == "GPR":
            m = GaussianProcessRegressor(RBF(1.0, (0.3, 10)) + WhiteKernel(0.1, (1e-4, 1)), random_state=self.seed)
        else:
            m = PLSRegression(max(1, min(int(self.p["成分数"]), len(y) - 1, x.shape[1])))
        self.m = m.fit(x, t)
        return self

    def predict(self, x):
        return np.asarray(self.m.predict(x)).reshape(len(x)) * self.sd + self.mu

    def std(self, x):
        return self.m.predict(x, return_std=True)[1] * self.sd
