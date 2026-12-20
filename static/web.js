const WEB = (() => {
  const cpu = Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
  let seq = 0, boot;
  const waits = {}, running = {};

  let src = null;
  function spawn(role, onBoot, from = src) {
    const w = new Worker(`static/pyworker.js?role=${role}&src=${from ?? ""}&v=6`, {type: "module"});
    let up, down;
    const ready = new Promise((a, b) => { up = a; down = b; });
    w.onmessage = e => {
      const m = e.data;
      if (m.kind === "boot") return onBoot && onBoot(m);
      if (m.kind === "ready") return up();
      if (m.kind === "fail") return down(Error("计算环境加载失败：" + m.text));
      const p = waits[m.id];
      delete waits[m.id];
      m.error ? p.no(Error(m.error)) : p.ok(m.value);
    };
    w.onerror = e => down(Error("计算环境加载失败：" + (e.message || "浏览器不支持")));
    const call = (msg, transfer = []) => ready.then(() => new Promise((ok, no) => { const id = ++seq; waits[id] = {ok, no}; w.postMessage({...msg, id}, transfer); }));
    return {w, ready, call};
  }

  const STEPS = ["下载计算环境", "启动 Python", "加载计算库", "准备数据存储"];
  let t0 = Date.now(), tick;
  const mb = b => (b / 1048576).toFixed(1);
  function cover(m) {
    let el = document.getElementById("boot");
    if (!m) { clearInterval(tick); return el && el.remove(); }
    if (!el) {
      el = document.createElement("div");
      el.id = "boot";
      el.innerHTML = `<div class="card"><div class="d-flex align-items-center gap-2"><div class="spinner-border spinner-border-sm text-primary"></div><b>正在准备计算环境</b><span class="ms-auto note" id="boot-s"></span></div><ol id="boot-l"></ol><div class="progress mb-2" style="height:6px"><div class="progress-bar" id="boot-p" style="width:0"></div></div><div class="note" id="boot-t"></div><div class="note mt-2">第一次打开要下载约 40 MB，之后会缓存在浏览器里，再打开只要几秒。数据只在这台电脑的浏览器里计算，不会上传。</div></div>`;
      document.body.append(el);
      tick = setInterval(() => { const s = document.getElementById("boot-s"); if (s) s.textContent = `${Math.round((Date.now() - t0) / 1000)} 秒`; }, 1000);
    }
    const text = m.text || "", now = /下载|连接/.test(text) && !text.includes("备用") ? 0 : text.includes("Python") ? 1 : text.includes("准备") ? 3 : 2;
    document.getElementById("boot-l").innerHTML = STEPS.map((t, i) => `<li class="${i < now ? "done" : i === now ? "now" : ""}"><i class="ti ${i < now ? "ti-circle-check" : i === now ? "ti-loader-2" : "ti-circle"}"></i>${t}${i === 0 && m.total ? `<span class="note ms-2">${mb(m.got)} / ${mb(m.total)} MB</span>` : ""}</li>`).join("");
    if (m.total) document.getElementById("boot-p").style.width = `${Math.min(100, 100 * m.got / m.total)}%`;
    if (now > 0) document.getElementById("boot-p").style.width = `${[0, 100, 100, 100][now]}%`;
    document.getElementById("boot-t").textContent = m.note || (text.includes("备用") ? text : src ? "正在从备用线路（jsDelivr）下载" : "");
  }

  let main;
  boot = new Promise((ok, no) => {
    let tries = 0;
    const attempt = from => {
      tries++;
      let last = Date.now(), dog;
      const m = spawn("main", info => { last = Date.now(); if (info.src != null) src = info.src; cover(info); }, from);
      dog = setInterval(() => {
        if (Date.now() - last < 40000) return;
        clearInterval(dog);
        m.w.terminate();
        if (tries >= 3) return no(Error("计算环境下载一直没有进展，多半是网络不稳定，或者中途开关了代理。请刷新页面重试，或者换一个网络。"));
        src = ((src ?? 0) + 1) % 3;
        cover({text: "正在下载", note: "下载卡住了，正在换一条线路重新下载"});
        attempt(src);
      }, 5000);
      m.ready.then(() => { clearInterval(dog); main = m; ok(); }, e => { clearInterval(dog); no(e); });
    };
    attempt(null);
  }).then(() => cover(null), e => { cover(null); throw e; });

  async function request(method, url, body) {
    await boot;
    const u = new URL(url, location.href);
    const path = u.pathname.replace(/^.*\/api/, "");
    const key = (path.match(/^\/runs\/([\w-]+)/) || [])[1];
    if (key && running[key] && (path.endsWith("/stop") || method === "DELETE")) running[key].cancel();
    if (key && running[key] && path.endsWith("/live")) return running[key].live();
    let raw = body;
    if (body instanceof FormData) {
      const f = body.get("file");
      raw = {name: f.name, bytes: new Uint8Array(await f.arrayBuffer())};
    }
    const out = await main.call({op: "request", method, path, query: Object.fromEntries(u.searchParams), body: raw, cpu, alive: Object.keys(running)},
      raw && raw.bytes ? [raw.bytes.buffer] : []);
    if (method === "POST" && path === "/runs") start(out.id).catch(e => toast(e.message));
    return out;
  }

  async function start(key) {
    const pool = [], rows = [], picks = [], t0 = Date.now();
    let next = 0, done = 0, stopped = false, last = 0;
    const sums = {};
    running[key] = {live: () => ({curves: []}), cancel() { stopped = true; pool.forEach(p => p.w.terminate()); delete running[key]; }};
    const {cfg, units, npz} = await main.call({op: "units", key});
    const n = Math.max(1, Math.min(cfg.workers, cpu, units.length));
    const metric = cfg.task === "分类" ? "准确率" : "R2", pool0 = cfg.pools.at(-1), org0 = (cfg.origins.length ? cfg.origins : [0]).at(-1), per = cfg.models.length * cfg.starts.length;
    const add = r => r.forEach(x => {
      if (x.半监督 !== "无" || x.策略 === "全部标注" || x.样本池 !== pool0 || x.产地数 !== org0) return;
      const t = sums[[x.场景, x.策略, x.标注数]] ??= {scene: x.场景, strategy: x.策略, n: x.标注数, sum: 0, c: 0};
      t.sum += x[metric]; t.c++;
    });
    if (running[key]) running[key].live = () => ({metric, pool: pool0, origins: org0, curves: Object.values(sums).sort((a, b) => a.n - b.n).map(t => ({scene: t.scene, strategy: t.strategy, n: t.n, mean: t.sum / t.c, reps: t.c / per}))});
    const end = async error => {
      if (stopped) return;
      stopped = true;
      pool.forEach(p => p.w.terminate());
      const seconds = (Date.now() - t0) / 1000;
      try {
        await main.call({op: "finish", key, rows: JSON.stringify(rows), picks: JSON.stringify(picks), seconds, error});
      } catch (e) {
        await main.call({op: "finish", key, rows: "[]", picks: "[]", seconds, error: "保存结果失败：" + e.message}).catch(() => {});
      } finally {
        delete running[key];
      }
    };
    const worker = async () => {
      const p = spawn("compute");
      pool.push(p);
      await p.call({op: "load", cfg: JSON.stringify(cfg), dataset: cfg.dataset, npz: npz.slice()});
      while (!stopped && next < units.length) {
        const [r, k] = await p.call({op: "unit", unit: units[next++]});
        rows.push(...r); picks.push(...k); add(r); done++;
        if (Date.now() - last > 1500 || done === units.length) { last = Date.now(); main.call({op: "progress", key, done, seconds: (Date.now() - t0) / 1000}); }
      }
    };
    try {
      await Promise.all(Array.from({length: n}, worker));
      await end();
    } catch (e) {
      await end(String(e.message || e));
    }
  }

  async function download(url) {
    const out = await request("GET", url);
    return {name: out.name, blob: new Blob([out.bytes], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"})};
  }

  addEventListener("beforeunload", e => { if (Object.keys(running).length) { e.preventDefault(); e.returnValue = ""; } });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  return {request, download, cpu, boot};
})();
