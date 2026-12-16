const Q = new URL(self.location).searchParams, ROLE = Q.get("role");
const BASE = new URL("../", self.location).href;
const MODULES = ["data.py", "models.py", "strategies.py", "engine.py", "analysis.py", "service.py"];
const PACKAGES = ["numpy", "scipy", "pandas", "scikit-learn", "python-calamine", "joblib", "threadpoolctl"];
const WHEELS = ["scikit_activeml-1.0.1-py3-none-any.whl", "makefun-1.16.0-py2.py3-none-any.whl", "xlsxwriter-3.3.6-py3-none-any.whl"];
const GH = "/gh/alferojenney-cyber/active-learning-platform@main/pyodide/";
const SRC = [{pkg: BASE + "pyodide/", own: BASE + "pyodide/"},
  {pkg: "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/", own: "https://cdn.jsdelivr.net" + GH},
  {pkg: "https://fastly.jsdelivr.net/pyodide/v314.0.8/full/", own: "https://fastly.jsdelivr.net" + GH}];
const OWN = {skactiveml: WHEELS[0], makefun: WHEELS[1], xlsxwriter: WHEELS[2]};
let py, ready, queue = Promise.resolve(), src = Q.get("src") === null || Q.get("src") === "" ? null : +Q.get("src");
const say = (text, extra = {}) => self.postMessage({kind: "boot", text, src, ...extra});

async function pick() {
  const ask = i => Promise.race([fetch(SRC[i].pkg + "pyodide-lock.json", {method: "HEAD", cache: "no-store"}).then(r => { if (!r.ok) throw Error(); return i; }), new Promise((_, no) => setTimeout(no, 8000))]);
  return Promise.any([ask(0), ask(1)]).catch(() => 0);
}

async function prefetch() {
  const list = await (await fetch(BASE + "pyodide/files.json")).json();
  const total = list.reduce((t, x) => t + x.size, 0);
  let got = 0, next = 0, last = 0;
  const one = async x => {
    const r = await fetch((x.own ? SRC[src].own : SRC[src].pkg) + x.f);
    if (!r.ok) throw Error(r.status);
    const reader = r.body.getReader();
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      got += value.length;
      if (Date.now() - last > 300) { last = Date.now(); say("正在下载", {got, total}); }
    }
  };
  await Promise.all(Array.from({length: 4}, async () => {
    while (next < list.length) { const x = list[next++]; try { await one(x); } catch { } }
  }));
  say("正在下载", {got: total, total});
}

async function libraries() {
  const quiet = {messageCallback: () => say("正在加载计算库"), errorCallback: () => {}};
  await py.loadPackage([...PACKAGES, ...WHEELS.map(w => SRC[src].own + w)], quiet).catch(() => {});
  const lock = (await (await fetch(SRC[src].pkg + "pyodide-lock.json")).json()).packages, need = {}, add = n => {
    const p = lock[n.toLowerCase()];
    if (!p || need[p.imports[0]]) return;
    need[p.imports[0]] = p.file_name;
    p.depends.forEach(add);
  };
  PACKAGES.forEach(add);
  const missing = () => py.runPython(`import importlib.util as u; [m for m in ${JSON.stringify([...Object.keys(need), ...Object.keys(OWN)])} if u.find_spec(m) is None]`).toJs();
  for (const alt of SRC.filter((_, i) => i !== src)) {
    const left = missing();
    if (!left.length) return;
    say("部分计算库没下载完整，正在换备用线路下载");
    for (const m of left) await py.loadPackage(need[m] ? alt.pkg + need[m] : alt.own + OWN[m], quiet).catch(() => {});
  }
  const left = missing();
  if (left.length) throw Error(`计算库没有下载完整（缺 ${left.join("、")}），多半是网络不稳定。请刷新页面重试；建议用 Chrome 或 Edge 浏览器打开，不要用微信、QQ 里自带的浏览器。`);
}

async function boot() {
  if (src === null) { say("正在连接"); src = await pick(); }
  if (ROLE === "main") await prefetch();
  say("正在启动 Python");
  const {loadPyodide} = await import(SRC[src].pkg + "pyodide.mjs");
  py = await loadPyodide({indexURL: SRC[src].pkg});
  say("正在加载计算库");
  await libraries();
  py.FS.mkdirTree("/app");
  await Promise.all(MODULES.map(async m => py.FS.writeFile("/app/" + m, await (await fetch(BASE + m, {cache: "no-cache"})).text())));
  if (ROLE === "main") {
    py.FS.mkdirTree("/data");
    py.FS.mount(py.FS.filesystems.IDBFS, {}, "/data");
    await sync(true);
  }
  say("正在准备");
  await py.runPythonAsync(`
import sys, json, math
sys.path.insert(0, "/app")
import service, engine, data
ALIVE = set()
def clean(v):
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    return v
def call(method, path, query, body):
    try:
        out = service.handle(method, path, json.loads(query), json.loads(body) if isinstance(body, str) else body)
        return out if path.endswith("/export") else json.dumps(clean(out), ensure_ascii=False)
    except ValueError as e:
        return json.dumps({"__error": str(e)}, ensure_ascii=False)
    except LookupError:
        return json.dumps({"__error": "没有这个功能"}, ensure_ascii=False)
service.setup("/data" if "${ROLE}" == "main" else "/work")
service.HOST.update(launch=lambda folder, cfg: None, alive=lambda key: key in ALIVE)
`);
  self.postMessage({kind: "ready"});
}

function sync(load) {
  return new Promise((ok, bad) => py.FS.syncfs(load, e => e ? bad(e) : ok()));
}

async function request({method, path, query, body, cpu, alive}) {
  py.globals.get("service").HOST.set("cpu", cpu);
  py.globals.get("ALIVE").clear();
  alive.forEach(k => py.globals.get("ALIVE").add(k));
  const arg = body && body.bytes ? py.toPy([body.name, body.bytes]) : JSON.stringify(body ?? null);
  const out = py.globals.get("call")(method, path, JSON.stringify(query || {}), arg);
  if (method !== "GET" || path.includes("/runs")) await sync(false);
  if (typeof out === "string") {
    const j = JSON.parse(out);
    if (j && j.__error) throw Error(j.__error);
    return j;
  }
  const [name, raw] = out.toJs();
  out.destroy();
  return {name, bytes: raw};
}

async function job(m) {
  if (m.op === "request") return request(m);
  if (m.op === "units") {
    const out = py.runPython(`
_f = service.RUNS / ${JSON.stringify(m.key)}
_c = json.loads((_f / "config.json").read_text(encoding="utf-8"))
json.dumps([_c, engine.units(_c)], ensure_ascii=False)`);
    const [cfg, units] = JSON.parse(out);
    return {cfg, units, npz: py.FS.readFile(`/data/datasets/${cfg.dataset}/data.npz`)};
  }
  if (m.op === "progress") { py.globals.get("service").progress(m.key, m.done, m.seconds); await sync(false); return true; }
  if (m.op === "finish") {
    py.globals.set("_finish", JSON.stringify([m.key, m.rows, m.picks, m.seconds, m.error || ""]));
    py.runPython(`_k, _r, _p, _s, _e = json.loads(_finish)
service.finish(_k, json.loads(_r), json.loads(_p), _s, _e or None)`);
    await sync(false); return true;
  }
  if (m.op === "load") {
    py.FS.mkdirTree(`/work/datasets/${m.dataset}`);
    py.FS.writeFile(`/work/datasets/${m.dataset}/data.npz`, m.npz);
    py.globals.set("_cfg", m.cfg);
    py.runPython("engine.dataset.cache_clear(); engine.prepare.cache_clear()");
    return true;
  }
  if (m.op === "unit") {
    py.globals.set("_unit", JSON.stringify(m.unit));
    const out = py.runPython("json.dumps(clean(engine.unit(_cfg, json.loads(_unit))), ensure_ascii=False)");
    return JSON.parse(out);
  }
}

self.onmessage = e => {
  const m = e.data;
  queue = queue.then(() => ready).then(() => job(m)).then(
    value => self.postMessage({id: m.id, value}, value && value.bytes ? [value.bytes.buffer] : []),
    err => self.postMessage({id: m.id, error: String(err.message || err).split("\n").filter(Boolean).slice(-1)[0]}));
};
ready = boot().catch(e => { self.postMessage({kind: "fail", text: String(e.message || e)}); throw e; });
