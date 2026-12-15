const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
const main = $("#main");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
let OPT, timer, charts = [];

async function api(url, body, method) {
  if (!window.LOCAL) return WEB.request(method || (body ? "POST" : "GET"), url, body);
  const form = body instanceof FormData;
  const r = await fetch(url, {method: method || (body ? "POST" : "GET"), body: body ? (form ? body : JSON.stringify(body)) : undefined,
    headers: body && !form ? {"Content-Type": "application/json"} : {}});
  const j = await r.json();
  if (!r.ok) throw Error(j.error || "请求失败");
  return j;
}
function toast(msg, kind = "danger") {
  $("#toast").innerHTML = `<div class="alert alert-${kind} alert-dismissible bg-white shadow mb-0">${esc(msg)}<a class="btn-close" onclick="this.parentNode.remove()"></a></div>`;
  if (kind !== "danger") setTimeout(() => $("#toast").innerHTML = "", 4000);
}
async function guard(btn, text, fn) {
  const old = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>${text}`; }
  try { return await fn(); } catch (e) { toast(e.message); } finally { if (btn) { btn.disabled = false; btn.innerHTML = old; } }
}
const fmt = (v, k = 3) => v == null ? "—" : Number(v).toFixed(k);
const signed = (v, k = 3) => v == null ? "—" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${v.toFixed(k)}</span>`;
const pval = p => p == null ? "—" : p < 0.001 ? "&lt;0.001" : p.toFixed(3);
const stratName = id => OPT.strategies.find(s => s.id === id)?.name || id;
const head = (t, right = "") => `<div class="d-flex align-items-center mb-3"><h1 class="page-title">${t}</h1><div class="ms-auto d-flex gap-2">${right}</div></div>`;

/* 数据 */
const FILES = {};
async function pageData() {
  const ds = await api("/api/datasets");
  main.innerHTML = head("数据") + `
  <div class="card mb-4"><div class="card-body">
    <h2 class="sec">上传数据</h2>
    <div class="row g-3">
      <div class="col-md-6"><label class="form-label required">光谱数据</label><input type="file" class="form-control" id="f-spectra" accept=".xlsx,.xls,.csv">
        <div class="note mt-1">每行一个样品。第一列可以是样品编号（如 1_1，下划线前为产地）或类别。</div><div id="s-spectra" class="mt-2"></div></div>
      <div class="col-md-6"><label class="form-label">化合物含量（做回归时需要）</label><input type="file" class="form-control" id="f-content" accept=".xlsx,.xls,.csv">
        <div class="note mt-1">第一行为化合物名称，每行一个样品，顺序与光谱一致。</div><div id="s-content" class="mt-2"></div></div>
      <div class="col-md-6"><label class="form-label">数据名称</label><input class="form-control" id="ds-name" placeholder="例如：600 个样品 SG 光谱"></div>
      <div class="col-md-6 d-flex align-items-end"><button class="btn btn-primary" id="ds-add">导入</button></div>
    </div></div></div>
  <div class="card"><div class="table-responsive"><table class="table table-vcenter card-table"><thead><tr><th>名称</th><th class="n">样品</th><th class="n">波长点</th><th class="n">产地或类别</th><th class="n">化合物</th><th>检查结果</th><th></th></tr></thead><tbody>
  ${ds.map(d => `<tr><td>${esc(d.name)}</td><td class="n">${d.samples}</td><td class="n">${d.features}</td><td class="n" title="${esc(Object.entries(d.groups).map(([k, v]) => `${k}：${v}`).join("，"))}">${Object.keys(d.groups).length || "无"}</td><td class="n">${d.targets.length || "无"}</td>
    <td class="note">${d.notes.map(esc).join("<br>") || "没有发现问题"}</td><td class="text-end text-nowrap"><a class="btn btn-sm" href="#new/${d.id}">建实验</a> <button class="btn btn-sm btn-ghost-danger" data-del="${d.id}">删除</button></td></tr>`).join("") || `<tr><td colspan="7" class="text-center text-secondary py-4">还没有数据</td></tr>`}
  </tbody></table></div></div>`;
  for (const k of ["spectra", "content"]) {
    delete FILES[k];
    $(`#f-${k}`).onchange = async e => {
      delete FILES[k];
      const box = $(`#s-${k}`), f = e.target.files[0];
      box.innerHTML = "";
      if (!f) return;
      box.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>正在读取`;
      const form = new FormData(); form.append("file", f);
      try {
        FILES[k] = await api("/api/upload", form);
        box.innerHTML = `<div class="bar"><div><label>工作表</label><select class="form-select form-select-sm" data-k="sheet">${FILES[k].sheets.map(s => `<option>${esc(s)}</option>`).join("")}</select></div>
          <div><label>第一行是表头</label><select class="form-select form-select-sm" data-k="header"><option value="">自动判断</option><option value="1">是</option><option value="0">否</option></select></div>
          ${k === "spectra" ? `<div><label>第一列是编号或类别</label><select class="form-select form-select-sm" data-k="label"><option value="">自动判断</option><option value="1">是</option><option value="0">否</option></select></div>` : ""}</div>`;
        if (k === "spectra" && !$("#ds-name").value) $("#ds-name").value = f.name.replace(/\.\w+$/, "");
      } catch (err) { box.innerHTML = ""; toast(err.message); }
    };
  }
  const src = k => {
    if (!FILES[k]) return null;
    const g = n => $(`#s-${k} [data-k=${n}]`)?.value, b = v => v ? v === "1" : null;
    return {file: FILES[k].file, sheet: g("sheet"), header: b(g("header")), label: b(g("label"))};
  };
  $("#ds-add").onclick = e => guard(e.target, "正在导入", async () => {
    await api("/api/datasets", {name: $("#ds-name").value, spectra: src("spectra"), content: src("content")});
    await pageData(); toast("导入完成，请看检查结果", "success");
  });
  $$("[data-del]").forEach(b => b.onclick = () => confirm("删除这份数据？") && guard(b, "", async () => { await api("/api/datasets/" + b.dataset.del, null, "DELETE"); pageData(); }));
}

/* 新建实验 */
const DEF = {
  分类: {models: ["SVM"], strategies: ["随机", "最小间隔", "核心集", "典型聚类", "期望误差减少", "委员会", "间隔+多样性+密度"], semi: ["无", "协同训练"]},
  回归: {models: ["KRR"], strategies: ["随机", "高斯过程方差", "核心集", "典型聚类", "期望模型变化", "委员会", "委员会+多样性+密度"], semi: ["无", "协同训练"]}};
async function pageNew(ds) {
  const list = await api("/api/datasets");
  if (!list.length) { main.innerHTML = head("新建实验") + `<div class="card card-body">请先到<a href="#data">数据</a>页导入数据。</div>`; return; }
  const checks = (name, items, on, desc = true) => items.map(i => `<label class="form-check"><input class="form-check-input" type="checkbox" name="${name}" value="${esc(i.id)}" ${on.includes(i.id) ? "checked" : ""}><span class="form-check-label">${esc(i.name || i.id)}${desc && i.desc ? `<small>${esc(i.desc)}</small>` : ""}</span></label>`).join("");
  const num = (id, label, v, attr = "") => `<div><label>${label}</label><input class="form-control" id="${id}" value="${v}" ${attr}></div>`;
  const sel = (id, label, o) => `<div><label>${label}</label><select class="form-select" id="${id}">${o.map(x => `<option>${esc(x)}</option>`).join("")}</select></div>`;
  main.innerHTML = head("新建实验") + `<div class="card" id="form">
    <div class="row-form"><div class="t">数据与任务</div><div class="nums">
      <div><label>数据</label><select class="form-select" id="ds">${list.map(d => `<option value="${d.id}" ${d.id === ds ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
      <div><label>任务</label><select class="form-select" id="task"></select></div>
      <div id="tg-box"><label>预测的化合物</label><select class="form-select" id="target"></select></div>
      ${num("name", "实验名称", "", 'placeholder="可不填"')}</div></div>
    <div class="row-form"><div class="t">查询场景</div><div class="opts">${checks("scenarios", [{id: "池式", desc: "从全部未标注样品里挑最值得标注的"}, {id: "流式", desc: "样品逐个到来，当场决定标不标注"}], ["池式"])}</div></div>
    <div class="row-form"><div class="t">采样策略<small>随机为基准，始终参与</small></div><div class="opts" id="strategies"></div></div>
    <div class="row-form"><div class="t">协同学习策略</div><div><div class="grp">冷启动：起始样品怎么选</div><div class="opts mb-2">${checks("starts", Object.entries(OPT.starts).map(([id, desc]) => ({id, desc})), ["聚类"])}</div><div class="grp">半监督：怎么利用未标注样品</div><div class="opts" id="semi"></div></div></div>
    <div class="row-form"><div class="t">模型</div><div><div class="opts" id="models"></div><details class="mt-3"><summary class="note">调整模型参数</summary><div class="nums mt-2" id="params"></div></details></div></div>
    <div class="row-form"><div class="t">样本设置<small id="room"></small></div><div class="nums">
      ${num("pools", "样本池大小，可填多个", "", 'placeholder="全部；如 200, 400"')}${num("origins", "产地数，可填多个", "", 'placeholder="全部；如 4, 7, 10"')}
      ${num("n_start", "起始标注数", 20, 'type="number"')}${num("batch", "每轮标注数", 10, 'type="number"')}${num("n_max", "最多标注数", 150, 'type="number"')}
      ${num("test_ratio", "测试集比例", 0.2, 'type="number" step="0.05"')}${num("repeats", "重复次数", 10, 'type="number"')}${sel("split", "测试集划分", ["每次重划", "固定"])}${num("seed", "随机种子", 0, 'type="number"')}</div></div>
    <div class="row-form"><div class="t">光谱处理</div><div class="nums">${sel("pre", "散射校正", ["无", "SNV"])}${sel("scale", "缩放", ["中心化", "标准化"])}${num("pca", "主成分数", 20, 'type="number"')}${num("semi_keep", "自动标签保留比例", 0.5, 'type="number" step="0.1"')}${num("workers", window.LOCAL ? "同时使用的 CPU 核数" : "同时计算的线程数", Math.max(1, Math.min(OPT.cpu - (window.LOCAL ? 2 : 0), window.LOCAL ? 64 : 6)), 'type="number"')}</div></div>
    <div class="card-footer d-flex align-items-center gap-3"><button class="btn btn-primary" id="go">开始运行</button><span class="note" id="plan"></span></div></div>
    ${window.LOCAL ? "" : `<div class="note mt-3">计算在这台电脑的浏览器里进行。组数很多时可以改用<a href="#local">本地版</a>，速度约快 3 到 4 倍。</div>`}`;
  const cur = () => list.find(d => d.id === $("#ds").value);
  const fillTask = () => {
    const t = $("#task").value, d = DEF[t];
    $("#tg-box").style.display = t === "回归" ? "" : "none";
    const st = OPT.strategies.filter(s => s.tasks.includes(t));
    $("#strategies").innerHTML = [...new Set(st.map(s => s.kind))].map(k => `<div class="grp">${k}</div>` + checks("strategies", st.filter(s => s.kind === k).map(s => ({...s, desc: s.desc + (s.stream ? "" : "（只能用于池式）")})), d.strategies)).join("");
    $('[name=strategies][value="随机"]').disabled = true;
    $("#semi").innerHTML = checks("semi", OPT.semi.filter(s => s.tasks.includes(t)), d.semi);
    $('[name=semi][value="无"]').disabled = true;
    $("#models").innerHTML = checks("models", Object.keys(OPT.params[t]).map(id => ({id})), d.models);
    $("#params").innerHTML = Object.entries(OPT.params[t]).flatMap(([m, p]) => Object.entries(p).map(([k, v]) => `<div><label>${m}：${k}</label><input class="form-control" type="number" step="any" data-m="${m}" data-p="${k}" value="${v}"></div>`)).join("");
  };
  const fillDs = () => {
    const d = cur(), ok = [...(Object.keys(d.groups).length ? ["分类"] : []), ...(d.targets.length ? ["回归"] : [])];
    $("#task").innerHTML = ok.map(t => `<option>${t}</option>`).join("");
    $("#target").innerHTML = d.targets.map(t => `<option>${esc(t)}</option>`).join("");
    if (ok.length) fillTask(); else toast("这份数据既没有类别也没有含量，不能做实验");
    room();
  };
  const room = () => { const d = cur(); $("#room").textContent = `共 ${d.samples} 个样品，去掉测试集后约 ${Math.round(d.samples * (1 - $("#test_ratio").value))} 个可挑选`; };
  const ints = id => $(id).value.split(/[,，、\s]+/).filter(Boolean).map(v => { if (!/^\d+$/.test(v)) throw Error(`“${v}”不是整数`); return +v; });
  const on = n => $$(`[name=${n}]:checked`).map(e => e.value);
  const collect = () => {
    const q = {dataset: $("#ds").value, task: $("#task").value, target: $("#task").value === "回归" ? $("#target").value : null, name: $("#name").value.trim(),
      split: $("#split").value, pre: $("#pre").value, scale: $("#scale").value, pools: ints("#pools"), origins: ints("#origins"), params: {}};
    for (const n of ["scenarios", "strategies", "starts", "semi", "models"]) q[n] = on(n);
    for (const n of ["n_start", "batch", "n_max", "repeats", "seed", "pca", "workers"]) { q[n] = parseInt($("#" + n).value); if (isNaN(q[n])) throw Error("有数字没有填"); }
    for (const n of ["test_ratio", "semi_keep"]) { q[n] = parseFloat($("#" + n).value); if (isNaN(q[n])) throw Error("有数字没有填"); }
    $$("#params input").forEach(i => { if (i.value !== "") (q.params[i.dataset.m] ??= {})[i.dataset.p] = +i.value; });
    q.name ||= `${cur().name} ${q.task}${q.target ? " " + q.target : ""}`;
    return q;
  };
  let wait;
  const plan = () => { clearTimeout(wait); wait = setTimeout(async () => {
    try { const r = await api("/api/check", collect()); $("#plan").innerHTML = `共 ${r.total} 组计算，样本池 ${r.pools.join("、")} 个${r.skipped.length ? "；样品不够、自动跳过：" + r.skipped.map(([p, o]) => `${o} 个产地配 ${p} 个样品`).join("，") : ""}`; } catch (e) { if ($("#plan")) $("#plan").innerHTML = `<span class="text-danger">${esc(e.message)}</span>`; }
  }, 300); };
  $("#ds").onchange = () => { fillDs(); plan(); };
  $("#task").onchange = () => { fillTask(); plan(); };
  $("#form").addEventListener("input", () => { room(); plan(); });
  $("#go").onclick = e => guard(e.target, "正在提交", async () => { const r = await api("/api/runs", collect()); location.hash = "#run/" + r.id; });
  fillDs(); plan();
}

/* 实验列表 */
const left = s => { if (!s.done || !s.seconds) return "正在准备"; const t = s.seconds / s.done * (s.total - s.done); return t > 90 ? `约剩 ${Math.ceil(t / 60)} 分钟` : `约剩 ${Math.ceil(t)} 秒`; };
const badge = s => ({运行中: "blue", 完成: "green", 出错: "red", 已停止: "secondary"}[s]);
async function pageRuns() {
  const rs = await api("/api/runs");
  main.innerHTML = head("实验结果", `<a class="btn btn-primary" href="#new">新建实验</a>`) + `<div class="card"><div class="table-responsive"><table class="table table-vcenter card-table"><thead><tr><th>实验</th><th>数据</th><th>任务</th><th class="n">重复</th><th>时间</th><th>状态</th><th></th></tr></thead><tbody>
  ${rs.map(r => `<tr><td><a href="#run/${r.id}">${esc(r.name)}</a></td><td>${esc(r.data_name)}</td><td>${r.task}${r.target ? "：" + esc(r.target) : ""}</td><td class="n">${r.repeats}</td><td class="text-nowrap">${r.created}</td>
  <td class="text-nowrap"><span class="status status-${badge(r.state)}">${r.state}</span> ${r.state === "运行中" ? `<span class="note">${r.done}/${r.total}，${left(r)}</span>` : ""}</td><td class="text-end"><button class="btn btn-sm btn-ghost-danger" data-del="${r.id}">删除</button></td></tr>`).join("") || `<tr><td colspan="7" class="text-center text-secondary py-4">还没有实验</td></tr>`}</tbody></table></div></div>`;
  $$("[data-del]").forEach(b => b.onclick = () => confirm("删除这个实验和它的结果？") && guard(b, "", async () => { await api("/api/runs/" + b.dataset.del, null, "DELETE"); pageRuns(); }));
  if (rs.some(r => r.state === "运行中")) timer = setTimeout(() => location.hash.startsWith("#runs") && pageRuns(), 3000);
}

/* 结果 */
const COLORS = ["#1f5f8b", "#d1603d", "#3a8f6b", "#8a5aa8", "#c69214", "#3d9db8", "#b0476c", "#6b7f2a", "#7a5c43", "#4f6bd0", "#c97ba5", "#2f7f7a", "#9a9a3a", "#a3552b"];
const FONT = {fontFamily: '"Microsoft YaHei","Noto Sans CJK SC",sans-serif', color: "#333"};
let V = {}, R, C;
async function pageRun(id) {
  const {config, status: s} = await api("/api/runs/" + id);
  C = config;
  const title = esc(config.name);
  if (s.state !== "完成") {
    main.innerHTML = head(title) + `<div class="card card-body"><div class="mb-2"><span class="status status-${badge(s.state)}">${s.state}</span> ${s.done}/${s.total} 组 ${s.state === "运行中" ? "，" + left(s) : ""}</div>
      <div class="progress mb-3"><div class="progress-bar" style="width:${100 * s.done / s.total}%"></div></div>${s.error ? `<div class="text-danger mb-3">${esc(s.error)}</div>` : ""}
      <div>${s.state === "运行中" ? `<button class="btn" id="stop">停止</button>` : `<a class="btn" href="#runs">返回列表</a>`}</div></div>`;
    if ($("#stop")) $("#stop").onclick = e => guard(e.target, "正在停止", async () => { await api(`/api/runs/${id}/stop`, {}); pageRun(id); });
    if (s.state === "运行中") timer = setTimeout(() => location.hash === "#run/" + id && pageRun(id), 1500);
    return;
  }
  if (V.id !== id) V = {id, model: "全部", goal: 0.95, tab: "curve", scene: config.scenarios[0], start: config.starts[0], semi: "无"};
  R = null;
  main.innerHTML = head(title, `<button class="btn btn-primary" id="xls"><i class="ti ti-download me-1"></i>导出 Excel</button>`) + `<div class="card"><div class="card-body pb-2"><div class="bar" id="bar"></div><div class="note mt-2" id="info"></div></div>
    <div class="card-header"><ul class="nav nav-tabs card-header-tabs" id="tabs">${[["curve", "学习曲线"], ["versus", "与随机对比"], ["size", "样本池与产地数"], ["combo", "组合比较"], ["semi", "半监督与冷启动"]].map(([k, t]) => `<li class="nav-item"><a class="nav-link" href="javascript:" data-tab="${k}">${t}</a></li>`).join("")}</ul></div>
    <div class="card-body" id="view"><span class="spinner-border spinner-border-sm me-2"></span>正在整理结果</div></div>`;
  $$("[data-tab]").forEach(a => a.onclick = () => { V.tab = a.dataset.tab; draw(); });
  await refresh();
}
const query = () => new URLSearchParams(Object.entries({model: V.model, metric: V.metric, pool: V.pool, origins: V.origins, n: V.n, goal: V.goal}).filter(([, v]) => v != null && v !== ""));
async function refresh() {
  R = await api(`/api/runs/${V.id}/results?` + query());
  Object.assign(V, {metric: R.metric, pool: R.pool, origins: R.origins, n: R.n});
  const sel = (k, label, o, text = x => x) => `<div><label>${label}</label><select class="form-select form-select-sm" data-v="${k}">${o.map(x => `<option value="${esc(x)}" ${String(x) === String(V[k]) ? "selected" : ""}>${esc(text(x))}</option>`).join("")}</select></div>`;
  const all = (o, t) => o.length > 1 ? [...o, ""] : o;
  $("#bar").innerHTML = (R.models.length > 2 ? sel("model", "模型", R.models, x => x === "全部" ? "全部模型平均" : x) : "") + sel("metric", "指标", R.metrics)
    + (R.pools.length > 1 ? sel("pool", "样本池", R.pools) : "") + (R.origin_list.length > 1 ? sel("origins", "产地数", R.origin_list) : "") + sel("n", "比较时的标注数", R.nodes)
    + sel("goal", "目标（占全部标注时）", [0.8, 0.85, 0.9, 0.95, 0.98], x => Math.round(x * 100) + "%")
    + (C.scenarios.length > 1 ? sel("scene", "查询场景", all(C.scenarios), x => x || "都显示") : "") + (C.starts.length > 1 ? sel("start", "起始选样", all(C.starts), x => x || "都显示") : "") + (C.semi.length > 1 ? sel("semi", "半监督", all(C.semi), x => x || "都显示") : "");
  $$("#bar [data-v]").forEach(s => s.onchange = () => {
    const k = s.dataset.v, local = ["scene", "start", "semi"].includes(k);
    V[k] = ["pool", "origins", "n", "goal"].includes(k) ? +s.value : s.value;
    local ? draw() : refresh().catch(e => toast(e.message));
  });
  $("#info").textContent = `${C.data_name}，${C.task}${C.target ? "（" + C.target + "）" : ""}，样本池 ${R.pool} 个，重复 ${R.repeats} 次。样本池全部标注时${M()}为 ${fmt(R.full)}，目标值 ${fmt(R.aim)}。`;
  if (!R.curves.length) $("#info").textContent = `取 ${R.origins} 个产地时，凑不够 ${R.pool} 个样品，这个组合没有计算，请换一个样本池或产地数。`;
  $("#xls").onclick = e => guard(e.currentTarget, "正在导出", async () => {
    let blob, name = C.name.replace(/[\\/:*?"<>|]/g, "_") + ".xlsx";
    if (window.LOCAL) {
      const r = await fetch(`/api/runs/${V.id}/export?` + query());
      if (!r.ok) throw Error((await r.json()).error);
      blob = await r.blob();
    } else ({blob, name} = await WEB.download(`/api/runs/${V.id}/export?` + query()));
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  draw();
}
const shown = a => (!V.scene || a.scene === V.scene) && (!V.start || a.start === V.start);
const shownSemi = a => shown(a) && (!V.semi || a.semi === V.semi);
const label = a => stratName(a.strategy) + (V.scene ? "" : "｜" + a.scene) + (V.start ? "" : "｜" + a.start) + (a.semi !== "无" ? "＋" + a.semi : "");
const colorOf = s => s === "随机" ? "#8b929c" : COLORS[(C.strategies.filter(x => x !== "随机").indexOf(s) + COLORS.length) % COLORS.length];
const lineType = a => a.semi !== "无" ? "dashed" : a.scene === "流式" && !V.scene ? "dotted" : "solid";
function chart(id, o) {
  const c = echarts.init($("#" + id));
  c.setOption({textStyle: FONT, animation: false, grid: {left: 62, right: 24, top: 24, bottom: 96}, backgroundColor: "#fff",
    toolbox: {right: 8, top: -4, feature: {saveAsImage: {title: "保存图片", pixelRatio: 4, name: C.name}}}, legend: {show: false}, ...o});
  const names = (o.series || []).map(s => s.name).filter(Boolean);
  if (names.length) {
    let rows = 1, x = 0; const w = c.getWidth() - 20;
    names.forEach(n => { const k = 46 + [...n].reduce((t, ch) => t + (ch.charCodeAt(0) > 255 ? 12 : 7), 0); if (x + k > w) { rows++; x = 0; } x += k; });
    c.setOption({grid: {bottom: 56 + rows * 22}, legend: {show: true, bottom: 0, itemWidth: 22, itemGap: 12, itemHeight: 9}});
  }
  charts.push(c);
}
const axis = (name, o = {}) => ({name, nameLocation: "middle", nameGap: o.type === "value" && o.y ? 44 : 30, axisLine: {show: true, onZero: false, lineStyle: {color: "#555"}}, axisTick: {show: true, inside: true}, splitLine: {show: false}, nameTextStyle: {color: "#333"}, axisLabel: {color: "#333"}, ...o});
const yaxis = (name, o = {}) => axis(name, {type: "value", scale: true, y: 1, nameGap: 44, nameRotate: 90, axisLabel: {color: "#333", formatter: v => +v.toFixed(3)}, ...o});
const tip = {trigger: "axis", valueFormatter: v => v == null ? "—" : typeof v === "number" ? v.toFixed(3) : v, confine: true};
function table(cols, rows) {
  return `<div class="table-wrap border rounded"><table class="table table-sm table-vcenter mb-0"><thead><tr>${cols.map(c => `<th class="${c.n ? "n" : ""}">${c.t}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td class="${c.n ? "n" : ""} ${c.best && c.best(r) ? "best" : ""}">${c.f(r)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="text-center text-secondary py-3">当前筛选下没有结果</td></tr>`}</tbody></table></div>`;
}
const armCols = [{t: "采样策略", f: r => esc(stratName(r.strategy))}, {t: "查询场景", f: r => r.scene}, {t: "起始选样", f: r => r.start}, {t: "半监督", f: r => r.semi}];
const M = () => /^[A-Z]/.test(R.metric) ? ` ${R.metric} ` : R.metric;
const statCols = [{t: "更好的次数", n: 1, f: r => r.win == null ? "—" : `${r.win}/${r.reps}`}, {t: "p 值", n: 1, f: r => pval(r.p)}, {t: "校正后 p 值", n: 1, f: r => pval(r.p_adj)}];
const VIEW = {
  curve(v) {
    const cs = R.curves.filter(shownSemi);
    v.innerHTML = `<div class="chart" id="c1"></div><p class="note mb-0 mt-2">线为 ${R.repeats} 次重复的平均值，鼠标停在线上可看 95% 置信区间。点图例可以隐藏或显示某条线。</p>`;
    const band = {};
    cs.forEach(a => band[label(a)] = a);
    chart("c1", {tooltip: {...tip, formatter: ps => `标注 ${ps[0].value[0]} 个<br>` + ps.filter(p => band[p.seriesName]).sort((a, b) => b.value[1] - a.value[1]).map(p => { const a = band[p.seriesName], i = a.n.indexOf(p.value[0]); return `${p.marker}${esc(p.seriesName)} <b>${fmt(p.value[1])}</b>（${fmt(a.low[i])}–${fmt(a.high[i])}）`; }).join("<br>")},
      xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(R.metric),
      series: cs.map((a, i) => ({name: label(a), type: "line", showSymbol: false, data: a.n.map((x, j) => [x, a.mean[j]]), lineStyle: {width: a.strategy === "随机" ? 2 : 2.2, type: lineType(a)}, itemStyle: {color: colorOf(a.strategy)},
        markLine: i ? undefined : {silent: true, symbol: "none", data: [{yAxis: R.full}], lineStyle: {color: "#b3372f", type: "dashed", width: 1}, label: {formatter: "全部标注", position: "insideEndBottom", color: "#b3372f"}}})),
      ...(cs.length ? {} : {title: {text: "当前筛选下没有结果", left: "center", top: "middle", textStyle: {fontSize: 14, color: "#888"}}})});
    const c = charts.at(-1), vals = cs.flatMap(a => a.mean).concat(R.full).filter(x => x != null);
    if (vals.length) { const lo = Math.min(...vals), hi = Math.max(...vals), p = (hi - lo) * .05; c.setOption({yAxis: {min: +(lo - p).toFixed(2), max: +(hi + p).toFixed(2)}}); }
  },
  versus(v) {
    const rows = R.versus.filter(shownSemi).sort((a, b) => ((b.at ?? -9e9) - (a.at ?? -9e9)) * (R.higher ? 1 : -1));
    const top = rows[0]?.at;
    v.innerHTML = `<div class="chart" style="height:300px" id="c2"></div><h2 class="sec mt-3">标注 ${R.n} 个时的比较</h2>` + table([...armCols,
      {t: R.metric, n: 1, f: r => fmt(r.at), best: r => r.at != null && r.at === top}, {t: "标准差", n: 1, f: r => fmt(r.sd)}, {t: "比随机好", n: 1, f: r => signed(r.diff)}, ...statCols,
      {t: "曲线平均值", n: 1, f: r => fmt(r.area)}, {t: "达到目标所需标注数", n: 1, f: r => r.reach ?? "未达到"}, {t: "比随机少标注", n: 1, f: r => r.saved ?? "—"}], rows)
      + `<p class="note mt-2 mb-0">与相同场景、相同起始样品、不加半监督的随机挑样比较。p 值为 Wilcoxon 符号秩检验；同时比较多种策略容易碰巧出现小 p 值，因此在场景、起始、半监督都相同的策略之间做了 Holm 校正，校正后小于 0.05 为差异显著。${R.repeats < R.need ? `现在重复 ${R.repeats} 次，次数太少，校正后不可能显著；这个实验至少要重复 ${R.need} 次。` : ""}</p>`;
    const bars = rows.filter(r => r.reach).sort((a, b) => a.reach - b.reach);
    chart("c2", {title: {text: `达到目标值 ${fmt(R.aim)} 所需标注数`, left: 0, textStyle: {fontSize: 13, fontWeight: 600}}, grid: {left: 50, right: 20, top: 56, bottom: 76}, tooltip: {trigger: "axis", axisPointer: {type: "shadow"}},
      xAxis: {type: "category", data: bars.map(label), axisLabel: {interval: 0, rotate: bars.length > 6 ? 24 : 0, color: "#333", width: 130, overflow: "break"}, axisTick: {show: false}}, yAxis: axis("", {type: "value"}),
      series: [{type: "bar", barMaxWidth: 34, label: {show: true, position: "top", color: "#333"}, data: bars.map(r => ({value: r.reach, itemStyle: {color: r.strategy === "随机" ? "#8b929c" : "#1f5f8b"}}))}]});
  },
  size(v) {
    const part = (k, t, xs, cond) => xs.length > 1 ? `<h2 class="sec">${t}${cond}</h2><div class="row"><div class="col-lg-6"><div class="chart" style="height:380px" id="${k}a"></div></div><div class="col-lg-6"><div class="chart" style="height:380px" id="${k}b"></div></div></div>` : `<p class="note">这个实验只设了一个${t === "不同样本池" ? "样本池大小" : "产地数"}。新建实验时填多个数值，就能在这里比较。</p>`;
    v.innerHTML = part("p", "不同样本池", R.pools, R.origin_list.length > 1 ? `（${R.same_origins} 个产地）` : "") + part("o", "不同产地数", R.origin_list, `（样本池都是 ${R.same_pool} 个）`) + `<p class="note mb-0">都在标注 ${R.n} 个时比较，取 ${R.repeats} 次重复的平均。</p>`;
    for (const [k, rows, xs, nm] of [["p", R.by_pool, R.pools, "样本池大小"], ["o", R.by_origins, R.origin_list, "产地数"]]) {
      if (xs.length < 2) continue;
      const show = rows.filter(shownSemi), arms = [...new Set(show.map(label))], tx = xs.map(x => x || "全部");
      for (const [c, f, yn] of [["a", "value", R.metric], ["b", "diff", M() + "比随机好"]])
        chart(k + c, {tooltip: tip, xAxis: axis(nm, {type: "category", data: tx}), yAxis: yaxis(yn), series: arms.map(a => { const s = show.filter(r => label(r) === a); return {name: a, type: "line", symbolSize: 7, data: xs.map(x => s.find(r => r.x === x)?.[f] ?? null), itemStyle: {color: colorOf(s[0].strategy)}, lineStyle: {type: lineType(s[0])}}; })});
    }
  },
  combo(v) {
    const strat = C.strategies, cols = C.scenarios.flatMap(sc => C.starts.flatMap(b => C.semi.map(se => [sc, b, se])));
    const name = ([sc, b, se]) => [C.scenarios.length > 1 ? sc : "", C.starts.length > 1 ? b + "起始" : "", se === "无" ? "不加半监督" : se].filter(Boolean).join("\n");
    const data = [], val = [];
    R.versus.forEach(r => { const x = cols.findIndex(c => c[0] === r.scene && c[1] === r.start && c[2] === r.semi), y = strat.indexOf(r.strategy); if (r.at != null && x >= 0) { data.push([x, y, r.at]); val.push(r.at); } });
    const best = R.higher ? Math.max(...val) : Math.min(...val);
    const rank = R.versus.filter(r => r.at != null).sort((a, b) => (b.at - a.at) * (R.higher ? 1 : -1)).slice(0, 10);
    v.innerHTML = `<h2 class="sec">标注 ${R.n} 个时各种组合的${M()}</h2><div class="chart" style="height:${130 + strat.length * 34}px" id="c4"></div><h2 class="sec mt-3">最好的 10 种组合</h2>` + table([...armCols, {t: R.metric, n: 1, f: r => fmt(r.at), best: r => r.at === best}, {t: "标准差", n: 1, f: r => fmt(r.sd)}, {t: "比随机好", n: 1, f: r => signed(r.diff)}, ...statCols], rank)
      + `<p class="note mt-2 mb-0">加粗为最高结果。空白格表示该策略不能用于流式。组合较多时，排在前面的几种差别可能只是偶然，请结合标准差和 p 值判断。</p>`;
    const lo = Math.min(...val), hi = Math.max(...val);
    chart("c4", {grid: {left: 190, right: 90, top: 12, bottom: 64}, tooltip: {formatter: p => `${esc(stratName(strat[p.value[1]]))}<br>${esc(name(cols[p.value[0]]).replaceAll("\n", "，"))}<br><b>${fmt(p.value[2])}</b>`},
      xAxis: {type: "category", data: cols.map(name), axisTick: {show: false}, axisLabel: {interval: 0, color: "#333"}}, yAxis: {type: "category", data: strat.map(stratName), inverse: true, axisTick: {show: false}, axisLabel: {color: "#333"}},
      visualMap: {min: lo, max: hi, right: 8, top: "middle", precision: 3, calculable: false, inRange: {color: R.higher ? ["#f3f7fa", "#9cc3dc", "#1f5f8b"] : ["#1f5f8b", "#9cc3dc", "#f3f7fa"]}},
      series: [{type: "heatmap", itemStyle: {borderColor: "#fff", borderWidth: 2}, data: data.map(d => { const t = (d[2] - lo) / (hi - lo || 1), dark = (R.higher ? t : 1 - t) > .65; return {value: d, label: {show: true, color: dark ? "#fff" : "#222", fontWeight: d[2] === best ? 700 : 400, formatter: fmt(d[2])}}; })}]});
  },
  semi(v) {
    const rows = R.semi.filter(a => shown(a) && (!V.semi || V.semi === "无" || a.semi === V.semi)), cls = C.task === "分类";
    const st = R.starts.filter(a => !V.scene || a.scene === V.scene);
    v.innerHTML = (rows.length ? `<h2 class="sec">半监督</h2><div class="row"><div class="col-lg-6"><div class="chart" style="height:380px" id="c5"></div></div><div class="col-lg-6"><div class="chart" style="height:380px" id="c6"></div></div></div>` + table([...armCols,
      {t: `标注 ${R.n} 个时比不加高`, n: 1, f: r => signed(r.diff)}, ...statCols, {t: "不加时达标需标注", n: 1, f: r => r.reach0 ?? "未达到"}, {t: "加后达标需标注", n: 1, f: r => r.reach1 ?? "未达到"}], rows)
      + `<p class="note mt-2">比较的是同一种挑样方法加与不加半监督。${cls ? "自动标签正确率是模型给未标注样品打的标签与真实类别一致的比例。" : "自动标签误差是模型给未标注样品填的含量与真实含量的均方根误差。"}</p>` : `<p class="note">这个实验没有选半监督方法。</p>`)
      + (st.length ? `<h2 class="sec mt-4">冷启动</h2>` + table([...armCols.slice(0, 3), {t: `只有起始样品（${R.nodes[0]} 个）时比随机起始高`, n: 1, f: r => signed(r.first?.diff)}, {t: `标注 ${R.n} 个时比随机起始高`, n: 1, f: r => signed(r.now?.diff)}], st) : `<p class="note mb-0">起始选样同时选“随机”和其他方法，就能在这里看冷启动的作用。</p>`);
    if (!rows.length) return;
    const many = new Set(rows.map(a => a.semi)).size > 1, nm = a => label({...a}), ty = a => many ? ["solid", "dashed", "dotted"][C.semi.filter(x => x !== "无").indexOf(a.semi) % 3] : "solid";
    const line = f => rows.map(a => ({name: nm(a), type: "line", showSymbol: false, data: a.n.map((x, i) => [x, a[f][i] ?? null]), itemStyle: {color: colorOf(a.strategy)}, lineStyle: {type: ty(a)}}));
    chart("c5", {tooltip: tip, xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(M() + "比不加半监督高"), series: line("gain").map((s, i) => i ? s : {...s, markLine: {silent: true, symbol: "none", label: {show: false}, data: [{yAxis: 0}], lineStyle: {color: "#999", type: "dashed"}}})});
    chart("c6", {tooltip: tip, xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(cls ? "自动标签正确率" : "自动标签误差"), series: line("quality")});
  }
};
function draw() {
  if (!R) return;
  charts.forEach(c => c.dispose()); charts = [];
  $$("[data-tab]").forEach(a => a.classList.toggle("active", a.dataset.tab === V.tab));
  VIEW[V.tab]($("#view"));
}

/* 方法说明 */
function pageHelp() {
  const kinds = [...new Set(OPT.strategies.map(s => s.kind))];
  main.innerHTML = head("方法说明") + `<div class="card card-body">
  <h2 class="sec">实验怎么做</h2><p>样品先分成测试集和样本池，测试集只用来评分，从不参与挑样和建模。假设样本池的标签都不知道，先标注少量起始样品，再按所选策略逐轮标注，每轮重新建模并在测试集上评分。每种方法用相同的划分和起始样品，重复多次取平均。</p>
  <h2 class="sec mt-2">查询场景</h2><p><b>池式</b>：每轮比较全部未标注样品，挑分数最高的标注。<br><b>流式</b>：样品按随机顺序到来，每个只看一次，分数相对之前见过的样品足够高才标注；标注名额按总预算均匀分配。需要看到全部样品才能计算的策略不能用于流式。</p>
  <h2 class="sec mt-2">采样策略</h2>${table([{t: "类别", f: r => r.kind}, {t: "策略", f: r => esc(r.name)}, {t: "适用任务", f: r => r.tasks.replace(" ", "、")}, {t: "流式", f: r => r.stream ? "可以" : "不可以"}, {t: "做法", f: r => esc(r.desc)}], OPT.strategies)}
  <p class="note mt-2">委员会由固定的三个模型组成：分类为 ${OPT.committee.分类.join("、")}，回归为 ${OPT.committee.回归.join("、")}。</p>
  <h2 class="sec mt-2">协同学习策略</h2><p>${Object.entries(OPT.starts).map(([k, v]) => `<b>${k}起始</b>：${v}`).join("<br>")}</p><p>${OPT.semi.filter(s => s.id !== "无").map(s => `<b>${s.id}</b>（${s.tasks.replace(" ", "、")}）：${esc(s.desc)}`).join("<br>")}</p>
  <h2 class="sec mt-2">开源来源</h2><p class="mb-0">界面使用 Tabler（MIT 许可），图表使用 Apache ECharts（Apache-2.0 许可），典型聚类、不确定性分数、投票熵和流式预算控制使用 scikit-activeml（BSD-3-Clause 许可），模型使用 scikit-learn（BSD-3-Clause 许可）。</p></div>`;
}

function pageLocal() {
  main.innerHTML = head("本地版") + `<div class="card card-body">
  <p>本地版和网页版的功能、界面完全一样，区别是用电脑上安装的 Python 计算，不经过浏览器，同样的实验快 3 到 4 倍，并且能用上电脑的全部 CPU 核。适合组数很多、重复次数多的大实验。数据和计算都在本机，不会上传。</p>
  <div class="mb-3"><a class="btn btn-primary" href="download/al-platform-local.zip" download="主动学习实验平台_本地版.zip"><i class="ti ti-download me-1"></i>下载本地版（Windows）</a></div>
  <h2 class="sec">使用步骤</h2>
  <ol>
    <li>电脑需要安装 Python 3.10 或更高版本。没有的话到 <a href="https://www.python.org/downloads/" target="_blank" rel="noopener">python.org</a> 下载安装，安装时勾选 Add Python to PATH。</li>
    <li>把下载的压缩包解压到任意文件夹，路径里最好没有空格。</li>
    <li>双击文件夹里的“启动平台.bat”。第一次启动会自动安装所需组件，需要联网，大约几分钟；以后启动不需要联网。</li>
    <li>浏览器会自动打开平台，用法和网页版一样。黑色窗口不要关，关掉它平台就停止。</li>
  </ol>
  <h2 class="sec">注意</h2>
  <p class="mb-0">本地版的数据和结果保存在解压的文件夹里，和网页版互不相通，在本地版里要重新导入数据。网页版做的实验需要的话可以先导出 Excel。</p></div>`;
}

async function route() {
  clearTimeout(timer);
  charts.forEach(c => c.dispose()); charts = [];
  const [p, id] = (location.hash.slice(1) || "data").split("/");
  $$("#nav .nav-link").forEach(a => a.classList.toggle("active", a.hash === "#" + (p === "run" ? "runs" : p)));
  try {
    OPT ??= await api("/api/options");
    await ({data: pageData, new: () => pageNew(id), runs: pageRuns, run: () => pageRun(id), help: pageHelp, local: pageLocal}[p] || pageData)();
  } catch (e) { toast(e.message); }
}
if (window.LOCAL) $("#nav-local").remove();
addEventListener("hashchange", route);
addEventListener("resize", () => charts.forEach(c => c.resize()));
route();
