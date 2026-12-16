const WEB = (() => {
  const cpu = Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
  let seq = 0, boot;
  const waits = {}, running = {};

  function spawn(role, onBoot) {
    const w = new Worker(`static/pyworker.js?role=${role}&v=5`, {type: "module"});
    let up, down;
    const ready = new Promise((a, b) => { up = a; down = b; });
    w.onmessage = e => {
      const m = e.data;
      if (m.kind === "boot") return onBoot && onBoot(m.text);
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

  const STEPS = ["启动 Python", "加载计算库", "准备数据存储"];
  let t0 = Date.now(), tick;
  function cover(text) {
    let el = document.getElementById("boot");
    if (!text) { clearInterval(tick); return el && el.remove(); }
    if (!el) {
      el = document.createElement("div");
      el.id = "boot";
      el.innerHTML = `<div class="card"><div class="d-flex align-items-center gap-2"><div class="spinner-border spinner-border-sm text-primary"></div><b>正在准备计算环境</b><span class="ms-auto note" id="boot-s"></span></div><ol id="boot-l"></ol><div class="note" id="boot-t"></div><div class="note mt-2">第一次打开要下载约 40 MB，之后会缓存在浏览器里，再打开只要几秒。数据只在这台电脑的浏览器里计算，不会上传。</div></div>`;
      document.body.append(el);
      tick = setInterval(() => { const s = document.getElementById("boot-s"); if (s) s.textContent = `${Math.round((Date.now() - t0) / 1000)} 秒`; }, 1000);
    }
    const now = text.includes("Python") ? 0 : text.includes("准备") ? 2 : 1;
    document.getElementById("boot-l").innerHTML = STEPS.map((t, i) => `<li class="${i < now ? "done" : i === now ? "now" : ""}"><i class="ti ${i < now ? "ti-circle-check" : i === now ? "ti-loader-2" : "ti-circle"}"></i>${t}</li>`).join("");
    document.getElementById("boot-t").textContent = text.includes("备用") ? text : "";
  }

  const main = spawn("main", cover);
  boot = main.ready.then(() => cover(""), e => { cover(""); throw e; });

  async function request(method, url, body) {
    await boot;
    const u = new URL(url, location.href);
    const path = u.pathname.replace(/^.*\/api/, "");
    const key = (path.match(/^\/runs\/([\w-]+)/) || [])[1];
    if (key && running[key] && (path.endsWith("/stop") || method === "DELETE")) running[key].cancel();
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
    running[key] = {cancel() { stopped = true; pool.forEach(p => p.w.terminate()); delete running[key]; }};
    const {cfg, units, npz} = await main.call({op: "units", key});
    const n = Math.max(1, Math.min(cfg.workers, cpu, units.length));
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
        rows.push(...r); picks.push(...k); done++;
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
