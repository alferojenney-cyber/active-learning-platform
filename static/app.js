const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
const main = $("#main");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
let OPT, timer, charts = [], TB = [];

let visit = 0;
async function api(url, body, method) {
  const at = visit, stale = () => at !== visit, never = new Promise(() => {});
  try {
    const out = await send(url, body, method);
    if (url === "/api/runs" && body && !method) follow(out.id);
    return stale() ? never : out;
  } catch (e) {
    if (stale() && !body && !method) return never;
    throw e;
  }
}
async function send(url, body, method) {
  if (!window.LOCAL) return WEB.request(method || (body ? "POST" : "GET"), url, body);
  const form = body instanceof FormData;
  const r = await fetch(url, {method: method || (body ? "POST" : "GET"), body: body ? (form ? body : JSON.stringify(body)) : undefined,
    headers: body && !form ? {"Content-Type": "application/json"} : {}});
  const j = await r.json();
  if (!r.ok) throw Error(j.error || "请求失败");
  return j;
}
function toast(msg, kind = "danger", link = "") {
  $("#toast").innerHTML = `<div class="alert alert-${kind} alert-dismissible bg-white shadow mb-0"><i class="ti ${kind === "danger" ? "ti-alert-triangle text-danger" : "ti-circle-check text-success"} fs-3"></i><div>${esc(msg)}${link ? `<br><a href="${link}" onclick="this.closest('.alert').remove()"><b>查看结果</b></a>` : ""}</div><a class="btn-close" onclick="this.parentNode.remove()"></a></div>`;
  clearTimeout(toast.t);
  if (kind !== "danger") toast.t = setTimeout(() => $("#toast").innerHTML = "", link ? 12000 : 4000);
}
async function guard(btn, text, fn) {
  const old = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>${text}`; }
  try { return await fn(); } catch (e) { toast(e.message); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
}
const fmt = (v, k = 3) => v == null ? "—" : Number(v).toFixed(k);
const signed = (v, k = 3) => v == null ? "—" : `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${v.toFixed(k)}</span>`;
const pval = p => p == null ? "—" : p < 0.001 ? "&lt;0.001" : p.toFixed(3);
const stratName = id => OPT.strategies.find(s => s.id === id)?.name || id;
const dur = s => s == null ? "—" : s < 60 ? `${Math.max(1, Math.round(s))} 秒` : s < 3600 ? `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒` : `${Math.floor(s / 3600)} 小时 ${Math.round(s % 3600 / 60)} 分`;
const head = (t, right = "", sub = "") => `<div class="ph"><div><h1>${t}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="act">${right}</div></div>`;
const empty = (icon, text) => `<div class="card empty"><i class="ti ${icon}"></i>${text}</div>`;

function modal(html) {
  $("#modal").innerHTML = `<div class="mdl"><div class="card">${html}</div></div>`;
  $("#modal .mdl").onclick = e => { if (e.target.classList.contains("mdl") || e.target.closest("[data-close]")) closeModal(); };
}
function closeModal() {
  $("#modal").innerHTML = "";
  charts = charts.filter(c => document.body.contains(c.getDom()) || (c.dispose(), false));
}
addEventListener("keydown", e => e.key === "Escape" && $("#modal .mdl") && closeModal());

/* 数据 */
const FILES = {};
const drop = (k, t, d, req) => `<label class="drop" id="d-${k}" title="${d}"><input type="file" id="f-${k}" accept=".xlsx,.xls,.csv"><span class="ic"><i class="ti ti-file-spreadsheet"></i></span>
  <span class="flex-fill"><b>${t}${req ? `<span class="req">*</span>` : ""}</b><span class="note" id="n-${k}">点击选择，或把文件拖到这里</span></span></label><div id="s-${k}" class="file-opts"></div>`;
const dsCard = d => `<div class="card ds"><h3><i class="ti ti-file-spreadsheet"></i>${esc(d.name)}</h3>
  <div class="chips"><span class="chip"><i class="ti ti-flask"></i>${d.samples} 个样品</span><span class="chip"><i class="ti ti-chart-line"></i>${d.features} 个波长点</span>
  <span class="chip" title="${esc(Object.entries(d.groups).map(([k, v]) => `${k}：${v}`).join("，"))}"><i class="ti ti-layout-grid"></i>${Object.keys(d.groups).length ? Object.keys(d.groups).length + " 个产地或类别" : "没有产地或类别"}</span>
  <span class="chip"><i class="ti ti-table"></i>${d.targets.length ? d.targets.length + " 种化合物含量" : "没有含量"}</span></div>
  ${d.notes.length ? `<ul>${d.notes.map(n => `<li><i class="ti ti-info-circle"></i><span>${esc(n)}</span></li>`).join("")}</ul>` : ""}
  <div class="acts"><a class="btn btn-primary" href="#new/${d.id}"><i class="ti ti-player-play"></i>用它建实验</a><button class="btn" data-pv="${d.id}"><i class="ti ti-eye"></i>预览</button>
  <button class="btn btn-ghost-danger ms-auto" data-del="${d.id}"><i class="ti ti-trash"></i>删除</button></div></div>`;
async function pageData() {
  const ds = await api("/api/datasets");
  main.innerHTML = head("数据", `<button class="btn" data-demo><i class="ti ti-sparkles"></i>载入模拟数据</button>`) + `
  <div class="card mb-4"><div class="card-body">
    <h2 class="sec"><i class="ti ti-upload"></i>导入新数据</h2>
    <div class="row g-3">
      <div class="col-lg-6">${drop("spectra", "光谱数据", "每行一个样品。第一列可以是样品编号（如 1_1，下划线前为产地）或类别。", true)}</div>
      <div class="col-lg-6">${drop("content", "化合物含量（做回归时需要）", "第一行为化合物名称，每行一个样品，顺序与光谱一致。")}</div>
    </div>
    <div class="d-flex gap-3 align-items-end mt-3 flex-wrap"><div style="flex:1;min-width:260px"><label class="form-label">数据名称</label><input class="form-control" id="ds-name" placeholder="例如：600 个样品 SG 光谱"></div>
      <button class="btn btn-primary" id="ds-add" disabled><i class="ti ti-database-import"></i>导入并检查</button></div>
  </div></div>
  <h2 class="sec"><i class="ti ti-database"></i>已导入的数据</h2>
  ${ds.length ? `<div class="dsgrid">${ds.map(dsCard).join("")}</div>` : empty("ti-database-off", `还没有数据。先在上面选择光谱文件，再点“导入并检查”。<div class="mt-3"><button class="btn btn-outline-primary" data-demo><i class="ti ti-sparkles"></i>先用模拟数据试一试</button></div>`)}`;
  $$("[data-demo]").forEach(b => b.onclick = () => guard(b, "正在生成", async () => { await api("/api/demo", {}); await pageData(); toast("已载入模拟数据，点“用它建实验”就能试用", "success"); }));
  for (const k of ["spectra", "content"]) {
    delete FILES[k];
    const zone = $(`#d-${k}`), input = $(`#f-${k}`);
    zone.ondragover = e => { e.preventDefault(); zone.classList.add("over"); };
    zone.ondragleave = () => zone.classList.remove("over");
    zone.ondrop = e => { e.preventDefault(); zone.classList.remove("over"); if (e.dataTransfer.files.length) { input.files = e.dataTransfer.files; input.dispatchEvent(new Event("change")); } };
    input.onchange = async e => {
      delete FILES[k];
      const box = $(`#s-${k}`), f = e.target.files[0], note = $(`#n-${k}`);
      box.innerHTML = ""; zone.classList.remove("has"); $("#ds-add").disabled = !FILES.spectra;
      if (!f) return;
      note.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>正在读取 ${esc(f.name)}`;
      const form = new FormData(); form.append("file", f);
      try {
        FILES[k] = await api("/api/upload", form);
        zone.classList.add("has");
        note.innerHTML = `<i class="ti ti-circle-check text-success"></i> ${esc(f.name)}（${(f.size / 1048576).toFixed(1)} MB）`;
        box.innerHTML = `<div class="bar"><div><label>工作表</label><select class="form-select" data-k="sheet">${FILES[k].sheets.map(s => `<option>${esc(s)}</option>`).join("")}</select></div>
          <div><label>第一行是表头</label><select class="form-select" data-k="header"><option value="">自动判断</option><option value="1">是</option><option value="0">否</option></select></div>
          ${k === "spectra" ? `<div><label>第一列是编号或类别</label><select class="form-select" data-k="label"><option value="">自动判断</option><option value="1">是</option><option value="0">否</option></select></div>` : ""}</div>`;
        if (k === "spectra" && !$("#ds-name").value) $("#ds-name").value = f.name.replace(/\.\w+$/, "");
      } catch (err) { note.textContent = "点击选择，或把文件拖到这里"; toast(err.message); }
      $("#ds-add").disabled = !FILES.spectra;
    };
  }
  const src = k => {
    if (!FILES[k]) return null;
    const g = n => $(`#s-${k} [data-k=${n}]`)?.value, b = v => v ? v === "1" : null;
    return {file: FILES[k].file, sheet: g("sheet"), header: b(g("header")), label: b(g("label"))};
  };
  $("#ds-add").onclick = e => guard(e.currentTarget, "正在导入和检查", async () => {
    await api("/api/datasets", {name: $("#ds-name").value, spectra: src("spectra"), content: src("content")});
    await pageData(); toast("导入完成，请看卡片里的检查结果", "success");
  });
  $$("[data-del]").forEach(b => b.onclick = async () => await ask("删除这份数据？用它做过的实验结果不受影响。", "删除") && guard(b, "", async () => { await api("/api/datasets/" + b.dataset.del, null, "DELETE"); pageData(); }));
  $$("[data-pv]").forEach(b => b.onclick = () => preview(ds.find(d => d.id === b.dataset.pv)).catch(e => { closeModal(); toast(e.message); }));
}
async function preview(d) {
  modal(`<div class="d-flex align-items-center mb-3"><h2 class="sec mb-0"><i class="ti ti-eye"></i>${esc(d.name)}</h2><i class="ti ti-x x" data-close title="关闭"></i></div><div id="pv"><span class="spinner-border spinner-border-sm me-2"></span>正在读取</div>`);
  const p = await api(`/api/datasets/${d.id}/preview`);
  if (!$("#pv")) return;
  const many = p.mean.length > 1;
  $("#pv").innerHTML = `<div class="row g-3"><div class="${many ? "col-lg-8" : "col-12"}"><div class="chart" style="height:420px" id="pv1"></div></div>${many ? `<div class="col-lg-4"><div class="chart" style="height:420px" id="pv2"></div></div>` : ""}</div>`
    + (p.content.length ? `<div class="d-flex align-items-center gap-2 mt-3 flex-wrap"><b>化合物含量分布</b><select class="form-select w-auto" id="pv-c">${p.content.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join("")}</select><span class="note" id="pv-s"></span></div><div class="chart" style="height:320px" id="pv3"></div>` : "");
  chart("pv1", {title: {text: many ? "各产地或类别的平均光谱" : "全部样品的平均光谱", left: 0, textStyle: {fontSize: 13, fontWeight: 600}}, grid: {left: 64, right: 20, top: 44, bottom: 60},
    tooltip: {...tip, formatter: null}, xAxis: axis("序号", {type: "category", data: p.points, boundaryGap: false, axisLabel: {color: "#333", interval: Math.ceil(p.points.length / 8)}}), yAxis: yaxis("强度"),
    series: p.mean.map((m, i) => ({name: m.name, type: "line", showSymbol: false, data: m.values, lineStyle: {width: 1.4}, itemStyle: {color: COLORS[i % COLORS.length]}, emphasis: {focus: "series"}}))}, "数据预览");
  if (many) chart("pv2", {title: {text: "每个产地或类别的样品数", left: 0, textStyle: {fontSize: 13, fontWeight: 600}}, grid: {left: 70, right: 36, top: 44, bottom: 30}, tooltip: {trigger: "axis", axisPointer: {type: "shadow"}},
    xAxis: {type: "value", axisLabel: {color: "#333"}, splitLine: {lineStyle: {color: "#eee"}}}, yAxis: {type: "category", inverse: true, data: Object.keys(p.counts), axisTick: {show: false}, axisLabel: {color: "#333"}},
    series: [{type: "bar", barMaxWidth: 18, data: Object.values(p.counts), itemStyle: {color: "#3d8fbf", borderRadius: [0, 4, 4, 0]}, label: {show: true, position: "right", color: "#333"}}]}, "数据预览");
  if (!p.content.length) return;
  const one = () => {
    const c = p.content[+$("#pv-c").value], [lo, q1, md, q3, hi] = c.stats;
    $("#pv-s").textContent = `最小 ${+lo.toPrecision(4)}，中位数 ${+md.toPrecision(4)}，最大 ${+hi.toPrecision(4)}，平均 ${+c.mean.toPrecision(4)}`;
    charts = charts.filter(x => x.getDom().id !== "pv3" || (x.dispose(), false));
    chart("pv3", {grid: {left: 56, right: 20, top: 16, bottom: 46}, tooltip: {trigger: "axis", axisPointer: {type: "shadow"}},
      xAxis: axis(c.name, {type: "category", data: c.hist.map((_, i) => `${+c.edges[i].toPrecision(3)}–${+c.edges[i + 1].toPrecision(3)}`), axisLabel: {color: "#333", hideOverlap: true}}), yAxis: yaxis("样品数", {scale: false}),
      series: [{type: "bar", barCategoryGap: "8%", data: c.hist, itemStyle: {color: "#7fb1d3"}}]}, "含量分布");
  };
  $("#pv-c").onchange = one; one();
}

/* 新建实验 */
const DEF = {
  分类: {models: ["SVM"], strategies: ["随机", "最小间隔", "核心集", "典型聚类", "期望误差减少", "委员会", "间隔+多样性+密度"], semi: ["无", "协同训练"]},
  回归: {models: ["KRR"], strategies: ["随机", "高斯过程方差", "核心集", "典型聚类", "期望模型变化", "委员会", "委员会+多样性+密度"], semi: ["无", "协同训练"]}};
const rowT = (icon, t, small = "") => `<div class="t"><span><i class="ti ${icon}"></i>${t}</span>${small ? `<small>${small}</small>` : ""}</div>`;
async function pageNew(ds, from) {
  const [list, hist] = await Promise.all([api("/api/datasets"), api("/api/runs")]);
  if (!list.length) { main.innerHTML = head("新建实验") + empty("ti-database-off", `还没有数据，请先到<a href="#data">数据</a>页导入。`); return; }
  let P = null;
  if (from) {
    try { P = (await api("/api/runs/" + from)).config; } catch { P = null; }
    if (P && !list.some(d => d.id === P.dataset)) { toast("原实验用的数据已经删除，只能用默认设置"); P = null; }
    if (P) ds = P.dataset;
  }
  const checks = (name, items, on) => items.map(i => `<label class="form-check" title="${esc(i.desc || "")}"><input class="form-check-input" type="checkbox" name="${name}" value="${esc(i.id)}" ${on.includes(i.id) ? "checked" : ""}><span class="form-check-label">${esc(i.name || i.id)}${i.only ? `<em>仅池式</em>` : ""}</span></label>`).join("");
  const line = (t, body, id = "", tip = "") => `<div class="oline"><span title="${tip}">${t}</span><div class="opts" ${id ? `id="${id}"` : ""}>${body}</div></div>`;
  const num = (id, label, v, attr = "") => `<div><label>${label}</label><input class="form-control" id="${id}" value="${esc(v)}" ${attr}></div>`;
  const sel = (id, label, o, v) => `<div><label>${label}</label><select class="form-select" id="${id}">${o.map(x => `<option ${x === v ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></div>`;
  const pv = (k, d) => P && P[k] != null ? (Array.isArray(P[k]) ? P[k].join(", ") : P[k]) : d;
  const cpuDef = Math.max(1, Math.min(OPT.cpu - (window.LOCAL ? 2 : 0), window.LOCAL ? 64 : 6));
  main.innerHTML = head("新建实验", (P ? `<a class="btn" href="#run/${from}"><i class="ti ti-arrow-left"></i>回到原实验</a>` : "") + `<button class="btn btn-outline-primary" id="four"><i class="ti ti-list-check"></i>按 4 个假设填好设置</button>`) + `<div class="card" id="form">
    <div class="row-form">${rowT("ti-database", "数据与任务")}<div class="nums">
      <div><label>数据</label><select class="form-select" id="ds">${list.map(d => `<option value="${d.id}" ${d.id === ds ? "selected" : ""}>${esc(d.name)}</option>`).join("")}</select></div>
      <div><label>任务</label><select class="form-select" id="task"></select></div>
      <div id="tg-box"><label>预测的化合物</label><select class="form-select" id="target"></select></div>
      ${num("name", "实验名称", "", 'placeholder="可不填，自动命名"')}</div></div>
    <div class="row-form">${rowT("ti-route", "查询场景")}<div class="opts">${checks("scenarios", [{id: "池式", desc: "从全部未标注样品里挑最值得标注的"}, {id: "流式", desc: "样品逐个到来，当场决定标不标注"}], P ? P.scenarios : ["池式"])}</div></div>
    <div class="row-form">${rowT("ti-target", "采样策略", `<span class="grp p-0 m-0"><span class="lk" data-all="strategies">全选</span><span class="lk" data-none="strategies">只留随机</span></span>`)}<div id="strategies"></div></div>
    <div class="row-form">${rowT("ti-arrows-shuffle", "协同学习策略")}<div>${line("冷启动", checks("starts", Object.entries(OPT.starts).map(([id, desc]) => ({id, desc})), P ? P.starts : ["聚类"]), "", "起始样品怎么选")}${line("半监督", "", "semi", "怎么利用未标注样品")}</div></div>
    <div class="row-form">${rowT("ti-cpu", "模型")}<div><div class="opts" id="models"></div><details class="mt-3"><summary class="note">调整模型参数</summary><div class="nums mt-2" id="params"></div></details></div></div>
    <div class="row-form">${rowT("ti-flask", "样本设置", `<span id="room"></span>`)}<div class="nums">
      ${num("pools", "样本池大小，可填多个", pv("pools", ""), 'placeholder="全部；如 200, 400"')}${num("origins", "产地数，可填多个", pv("origins", ""), 'placeholder="全部；如 4, 7, 10"')}
      ${num("n_start", "起始标注数", pv("n_start", 20), 'type="number"')}${num("batch", "每轮标注数", pv("batch", 10), 'type="number"')}${num("n_max", "最多标注数", pv("n_max", 150), 'type="number"')}
      ${num("test_ratio", "测试集比例", pv("test_ratio", 0.2), 'type="number" step="0.05"')}${num("repeats", "重复次数", pv("repeats", 10), 'type="number"')}${sel("split", "测试集划分", ["每次重划", "固定"], pv("split", "每次重划"))}${num("seed", "随机种子", pv("seed", 0), 'type="number"')}</div></div>
    <div class="row-form">${rowT("ti-chart-area-line", "光谱处理与计算")}<div class="nums">${sel("pre", "散射校正", ["无", "SNV"], pv("pre", "无"))}${sel("scale", "缩放", ["中心化", "标准化"], pv("scale", "中心化"))}${num("pca", "主成分数", pv("pca", 20), 'type="number"')}${num("semi_keep", "自动标签保留比例", pv("semi_keep", 0.5), 'type="number" step="0.1"')}${num("workers", window.LOCAL ? "同时使用的 CPU 核数" : "同时计算的线程数", Math.min(pv("workers", cpuDef), OPT.cpu), 'type="number"')}</div></div>
    <div class="runbar"><div><div class="note">这次要计算</div><div class="big" id="plan-n">—</div></div><div class="note" id="plan"></div><div class="asks" id="asks"></div><button class="btn btn-primary btn-lg" id="go"><i class="ti ti-player-play"></i>开始运行</button></div></div>`;
  const cur = () => list.find(d => d.id === $("#ds").value);
  let first = true;
  const fillTask = () => {
    const t = $("#task").value, d = P && P.task === t && first ? P : DEF[t];
    $("#tg-box").style.display = t === "回归" ? "" : "none";
    const st = OPT.strategies.filter(s => s.tasks.includes(t));
    $("#strategies").innerHTML = [...new Set(st.map(s => s.kind))].map(k => line(k, checks("strategies", st.filter(s => s.kind === k).map(s => ({...s, only: !s.stream})), d.strategies))).join("");
    $('[name=strategies][value="随机"]').disabled = true;
    $("#semi").innerHTML = checks("semi", OPT.semi.filter(s => s.tasks.includes(t)), d.semi);
    $('[name=semi][value="无"]').disabled = true;
    $("#models").innerHTML = checks("models", Object.keys(OPT.params[t]).map(id => ({id})), d.models);
    $("#params").innerHTML = Object.entries(OPT.params[t]).flatMap(([m, p]) => Object.entries(p).map(([k, v]) => `<div><label>${m}：${k}</label><input class="form-control" type="number" step="any" data-m="${m}" data-p="${k}" value="${d === P && P.params?.[m]?.[k] != null ? P.params[m][k] : v}"></div>`)).join("");
    first = false;
  };
  const fillDs = () => {
    const d = cur(), ok = [...(Object.keys(d.groups).length ? ["分类"] : []), ...(d.targets.length ? ["回归"] : [])];
    $("#task").innerHTML = ok.map(t => `<option ${P && first && P.task === t ? "selected" : ""}>${t}</option>`).join("");
    $("#target").innerHTML = d.targets.map(t => `<option ${P && first && P.target === t ? "selected" : ""}>${esc(t)}</option>`).join("");
    if (ok.length) fillTask(); else toast("这份数据既没有类别也没有含量，不能做实验");
    room();
  };
  const room = () => { const d = cur(); $("#room").textContent = `样本池最多 ${Math.round(d.samples * (1 - $("#test_ratio").value))} 个`; };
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
  const rates = hist.filter(r => r.state === "完成" && r.seconds && r.total).map(r => r.seconds * Math.min(r.workers || 1, r.total) / r.total).sort((a, b) => a - b);
  const rate = rates.length ? rates[Math.floor(rates.length / 2)] : null;
  let wait;
  const plan = () => { clearTimeout(wait); wait = setTimeout(async () => {
    try {
      const q = collect(), r = await api("/api/check", q);
      $("#plan-n").textContent = `${r.total} 组`; asks(q);
      const est = rate ? dur(rate * r.total / Math.max(1, Math.min(q.workers, r.total))) : null;
      $("#plan").innerHTML = [est ? `约需 ${est}` : "",
        r.skipped.length ? "样品不够，自动跳过：" + r.skipped.map(([p, o]) => `${o} 个产地配 ${p} 个样品`).join("，") : ""].filter(Boolean).join("<br>");
      $("#go").disabled = false;
    } catch (e) { if ($("#plan")) { $("#plan-n").textContent = "—"; $("#asks").innerHTML = ""; $("#plan").innerHTML = `<span class="text-danger"><i class="ti ti-alert-triangle"></i> ${esc(e.message)}</span>`; $("#go").disabled = true; } }
  }, 250); };
  $("#ds").onchange = () => { fillDs(); plan(); };
  $("#task").onchange = () => { fillTask(); plan(); };
  $("#form").addEventListener("input", () => { room(); plan(); });
  $$("[data-all],[data-none]").forEach(a => a.onclick = e => { e.preventDefault(); $$(`[name=${a.dataset.all || a.dataset.none}]`).forEach(i => { if (!i.disabled) i.checked = !!a.dataset.all; }); plan(); });
  const layout = () => {
    const d = cur(), sizes = Object.values(d.groups).sort((a, b) => a - b), total = sizes.length, ratio = +$("#test_ratio").value;
    const space = o => (o ? sizes.slice(0, o) : [d.samples]).reduce((t, v) => t + v - Math.max(1, Math.round(v * ratio)), 0), ten = v => Math.floor(v / 10) * 10;
    const orgs = total > 3 ? [Math.max(2, Math.round(total * .4)), Math.round(total * .7), total] : [], most = space(total);
    const pools = [...new Set([...(orgs.length ? [ten(space(orgs[0]))] : []), ten(most * 2 / 3), most])].filter(v => v > 0).sort((a, b) => a - b);
    return {pools, orgs, cap: Math.min(150, ten(pools[0]))};
  };
  const asks = q => {
    const F = fourChecks(q, OPT.strategies, Object.keys(cur().groups).length > 3);
    $("#asks").innerHTML = `<span>能回答</span>` + F.list.map((x, i) => x ? `<button class="ask" data-fix="${i}" title="点一下自动补上：${x}"><i class="ti ti-circle-plus"></i>假设 ${i + 1}<em>${x}</em></button>` : `<span class="ask ok" title="${HYP.ask[i]}"><i class="ti ti-circle-check"></i>假设 ${i + 1}</span>`).join("");
    $$("[data-fix]").forEach(b => b.onclick = () => {
      const i = +b.dataset.fix, L = layout(), done = [];
      if (q.strategies.length < 2) { DEF[q.task].strategies.forEach(s => { const e = $(`[name=strategies][value="${s}"]`); if (e) e.checked = true; }); done.push("选了常用策略"); }
      if (i < 3 && i > 0 && new Set(q.pools).size < 2) { $("#pools").value = L.pools.join(", "); $("#n_max").value = Math.min(+$("#n_max").value || 150, L.cap); done.push(`样本池 ${L.pools.join("、")} 个`); }
      if (i === 2 && new Set(q.origins).size < 2 && L.orgs.length) { $("#origins").value = L.orgs.join(", "); done.push(`产地 ${L.orgs.join("、")} 个`); }
      if (i === 3 && q.semi.length < 2) { const e = $('[name=semi][value="协同训练"]') || $$("[name=semi]").find(x => x.value !== "无"); e.checked = true; done.push(`半监督选了${e.value}`); }
      if (i !== 2 && q.repeats < F.need) { $("#repeats").value = Math.max(10, F.need); done.push(`重复 ${$("#repeats").value} 次`); }
      tipOff(); plan(); toast("已补上：" + done.join("，"), "success");
    });
  };
  $("#four").onclick = () => {
    const {pools, orgs, cap} = layout();
    fillTask();
    $$("[name=scenarios]").forEach(i => i.checked = true);
    $$("[name=starts]").forEach(i => i.checked = i.value === "聚类");
    $("#pools").value = pools.join(", "); $("#origins").value = orgs.join(", ");
    $("#n_max").value = cap; $("#repeats").value = Math.max(10, +$("#repeats").value || 0);
    room(); plan();
    toast(`已填好：池式和流式、${on("strategies").length} 种策略、样本池 ${pools.join("、")} 个${orgs.length ? `、产地 ${orgs.join("、")} 个` : ""}、加与不加半监督`, "success");
  };
  $("#go").onclick = e => { askNotice(); return guard(e.currentTarget, "正在提交", async () => { const r = await api("/api/runs", collect()); location.hash = "#run/" + r.id; }); };
  fillDs(); plan();
}

/* 实验列表 */
const left = s => { if (!s.done || !s.seconds) return "正在准备"; const t = s.seconds / s.done * (s.total - s.done); return t > 90 ? `约剩 ${Math.ceil(t / 60)} 分钟` : `约剩 ${Math.ceil(t)} 秒`; };
const badge = s => ({运行中: "blue", 完成: "green", 出错: "red", 已停止: "secondary"}[s]);
async function pageRuns() {
  const rs = await api("/api/runs");
  const F = pageRuns.f ??= {q: "", task: "", pick: new Set()};
  F.pick.forEach(k => rs.some(r => r.id === k && r.state === "完成") || F.pick.delete(k));
  const row = r => `<tr data-row="${esc([r.name, r.data_name, r.target, ...(r.strategies || []).map(stratName), ...(r.models || [])].join(" ").toLowerCase())}" data-task="${r.task}"><td class="ck"><input class="form-check-input m-0" type="checkbox" data-pick="${r.id}" ${F.pick.has(r.id) ? "checked" : ""} ${r.state === "完成" ? "" : "disabled"} aria-label="选中这个实验" title="${r.state === "完成" ? "勾选后可以比较" : "完成后才能比较"}"></td><td><a class="nm" href="#run/${r.id}">${esc(r.name)}</a><div class="note">${esc(r.data_name)} · ${r.task}${r.target ? "：" + esc(r.target) : ""}</div></td>
    <td><div class="d-flex flex-wrap gap-1">${(r.scenarios || []).map(s => `<span class="chip pri">${s}</span>`).join("")}<span class="chip">${(r.strategies || []).length} 种策略</span><span class="chip">${(r.models || []).join("、")}</span><span class="chip">重复 ${r.repeats} 次</span></div></td>
    <td class="text-nowrap">${r.created}</td>
    <td class="text-nowrap"><span class="status status-${badge(r.state)}">${r.state}</span>${r.state === "运行中" ? `<div class="mini"><div style="width:${100 * r.done / r.total}%"></div></div><div class="note">${r.done}/${r.total}，${left(r)}</div>` : ""}</td>
    <td class="text-end text-nowrap"><a class="btn" href="#run/${r.id}"><i class="ti ti-eye"></i>查看</a> <a class="btn" href="#new/${r.dataset}/${r.id}" title="用相同设置新建一个实验"><i class="ti ti-copy"></i>再做一次</a> <button class="btn btn-ghost-danger" data-del="${r.id}" title="删除"><i class="ti ti-trash m-0"></i></button></td></tr>`;
  main.innerHTML = head("实验结果", `<a class="btn btn-primary" href="#new"><i class="ti ti-plus"></i>新建实验</a>`)
    + (rs.length ? `<div class="toolbar"><div class="find"><i class="ti ti-search"></i><input class="form-control" id="rq" placeholder="搜索名称、数据、化合物、策略" value="${esc(F.q)}"></div>${new Set(rs.map(r => r.task)).size > 1 ? `<div class="btn-group" id="rt">${["", "分类", "回归"].map(t => `<button class="btn ${F.task === t ? "active" : ""}" data-t="${t}">${t || "全部"}</button>`).join("")}</div>` : ""}<span class="note" id="rn"></span><button class="btn btn-primary ms-auto" id="cmp" disabled><i class="ti ti-git-compare"></i>比较</button></div>
      <div class="card"><div class="table-responsive"><table class="table table-vcenter card-table runs"><thead><tr><th></th><th>实验</th><th>设置</th><th>时间</th><th>状态</th><th></th></tr></thead><tbody>${rs.map(row).join("")}</tbody></table></div></div>`
      : empty("ti-chart-line", `还没有实验。<div class="mt-3"><a class="btn btn-primary" href="#new"><i class="ti ti-plus"></i>新建实验</a></div>`));
  $$("[data-del]").forEach(b => b.onclick = async () => await ask("删除这个实验和它的结果？", "删除") && guard(b, "", async () => { await api("/api/runs/" + b.dataset.del, null, "DELETE"); pageRuns(); }));
  const sift = () => {
    let n = 0;
    $$("[data-row]").forEach(tr => { const ok = (!F.task || tr.dataset.task === F.task) && F.q.toLowerCase().split(/\s+/).every(w => tr.dataset.row.includes(w)); tr.hidden = !ok; n += ok; });
    if ($("#rn")) $("#rn").textContent = F.q || F.task ? `找到 ${n} 个` : "";
    const tasks = new Set(rs.filter(r => F.pick.has(r.id)).map(r => r.task)), b = $("#cmp"), k = F.pick.size;
    if (b) { b.disabled = k < 2 || k > 6 || tasks.size > 1; b.innerHTML = `<i class="ti ti-git-compare"></i>${tasks.size > 1 ? "分类和回归不能一起比" : k > 6 ? "最多比较 6 个" : k ? `比较选中的 ${k} 个` : "勾选实验来比较"}`; }
  };
  if (rs.length) {
    $("#rq").oninput = e => { F.q = e.target.value; sift(); };
    $$("#rt [data-t]").forEach(b => b.onclick = () => { F.task = b.dataset.t; $$("#rt .btn").forEach(x => x.classList.toggle("active", x === b)); sift(); });
    $$("[data-pick]").forEach(c => c.onchange = () => { c.checked ? F.pick.add(c.dataset.pick) : F.pick.delete(c.dataset.pick); sift(); });
    $("#cmp").onclick = () => location.hash = "#cmp/" + [...F.pick].join(",");
    sift();
  }
  const idle = () => { if (!location.hash.startsWith("#runs")) return; document.activeElement?.id === "rq" ? timer = setTimeout(idle, 1500) : pageRuns(); };
  if (rs.some(r => r.state === "运行中")) timer = setTimeout(idle, 3000);
}

/* 结果 */
const COLORS = ["#1f5f8b", "#d1603d", "#3a8f6b", "#8a5aa8", "#c69214", "#3d9db8", "#b0476c", "#6b7f2a", "#7a5c43", "#4f6bd0", "#c97ba5", "#2f7f7a", "#9a9a3a", "#a3552b"];
const FONT = {fontFamily: '"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif', color: "#333"};
let V = {}, R, C;
async function pageRun(id) {
  const {config, status: s} = await api("/api/runs/" + id);
  C = config;
  const title = esc(config.name), sub = `${esc(config.data_name)} · ${config.task}${config.target ? "：" + esc(config.target) : ""}`;
  const again = `<a class="btn" href="#new/${config.dataset}/${id}"><i class="ti ti-copy"></i>再做一次</a>`;
  if (s.state !== "完成") {
    const pct = Math.floor(100 * s.done / s.total), run = s.state === "运行中", again1 = () => { timer = setTimeout(() => location.hash === "#run/" + id && pageRun(id).catch(e => toast(e.message)), 1500); };
    const facts = `<div>已完成<b>${s.done} / ${s.total} 组</b></div><div>已用时间<b>${dur(run && s.begin ? Math.max(0, Date.now() / 1000 - s.begin) : s.seconds || 0)}</b></div>${run ? `<div>预计<b>${left(s)}</b></div>` : ""}<div>同时计算<b>${config.workers} 个${window.LOCAL ? "核" : "线程"}</b></div>`;
    if (run && $("#prog-" + id)) {
      $("#prog-" + id + " .pct").textContent = pct + "%"; $("#prog-" + id + " .progress-bar").style.width = Math.max(pct, 2) + "%"; $("#prog-" + id + " .facts").innerHTML = facts;
      await livePlot(id).catch(() => {});
      return again1();
    }
    main.innerHTML = head(title, `<a class="btn" href="#runs"><i class="ti ti-arrow-left"></i>返回列表</a>${run ? "" : again}`, sub) + `<div class="card prog" id="${run ? "prog-" + id : ""}">
      <div class="d-flex align-items-end gap-3"><div class="pct">${pct}%</div><span class="status status-${badge(s.state)} mb-1">${s.state}</span></div>
      <div class="progress mt-3"><div class="progress-bar ${run ? "progress-bar-striped progress-bar-animated" : ""}" style="width:${Math.max(pct, run ? 2 : 0)}%"></div></div>
      <div class="facts">${facts}</div>
      ${s.error ? `<div class="alert alert-danger"><i class="ti ti-alert-triangle"></i> ${esc(s.error)}</div>` : ""}
      ${run ? `<div class="d-flex gap-2 align-items-center"><button class="btn" id="stop"><i class="ti ti-player-stop"></i>停止</button><span class="warn"><i class="ti ti-info-circle"></i>可以先去看别的页面，进度一直显示在顶部${window.LOCAL ? "" : "；不要关闭或刷新这个网页"}</span></div>` : ""}</div>${run ? `<div class="card card-body mt-3" hidden><h2 class="sec"><i class="ti ti-activity"></i>目前的学习曲线</h2><p class="note mb-2" id="live-t"></p><div class="chart" id="live"></div></div>` : ""}`;
    if ($("#stop")) $("#stop").onclick = async () => await ask("停止这个实验？已经算完的部分不会保留。", "停止") && guard($("#stop"), "正在停止", async () => { await api(`/api/runs/${id}/stop`, {}); pageRun(id); });
    if (run) { await livePlot(id).catch(() => {}); again1(); }
    return;
  }
  charts.forEach(c => c.dispose()); charts = [];
  if (V.id !== id) {
    V = {id, model: "全部", goal: 0.95, tab: "hyp", scene: config.scenarios[0], start: config.starts[0], semi: "无", band: false, hide: []};
    try { Object.assign(V, JSON.parse(sessionStorage.getItem("view:" + id))); } catch { }
  }
  R = null;
  const tabs = [["hyp", "ti-list-check", "四个假设"], ["curve", "ti-chart-line", "学习曲线"], ["versus", "ti-chart-bar", "与随机对比"], ["size", "ti-arrows-shuffle", "样本池与产地数"], ["combo", "ti-layout-grid", "组合比较"], ["semi", "ti-checks", "半监督与冷启动"], ["play", "ti-player-play", "挑样过程"]];
  main.innerHTML = head(title, `${again}<button class="btn btn-primary" id="xls"><i class="ti ti-download"></i>导出 Excel</button>`, sub)
    + `<div class="kpis" id="kpis"></div><div class="card"><div class="card-body pb-2"><div class="bar" id="bar"></div><div class="nbar" id="nbar"></div><div class="warn mt-2" id="info"></div><div class="pills mt-2" id="pills"></div></div>
    <div class="tabs" id="tabs">${tabs.map(([k, i, t]) => `<a data-tab="${k}" role="tab" tabindex="0"><i class="ti ${i}"></i>${t}</a>`).join("")}</div>
    <div class="card-body" id="view"><span class="spinner-border spinner-border-sm me-2"></span>正在整理结果</div></div>`;
  $$("[data-tab]").forEach((a, i, all) => {
    a.onclick = () => { V.tab = a.dataset.tab; draw(); if ($("#tabs").getBoundingClientRect().top <= stuck()) $("#view").scrollIntoView({block: "start"}); };
    a.onkeydown = e => { const k = {ArrowRight: 1, ArrowLeft: -1}[e.key]; if (k) all[(i + k + all.length) % all.length].focus(); else if (e.key === "Enter") a.click(); };
  });
  await refresh();
}
const stuck = () => $(".topbar").offsetHeight + 2;
const query = () => new URLSearchParams(Object.entries({model: V.model, metric: V.metric, pool: V.pool, origins: V.origins, n: V.n, goal: V.goal}).filter(([, v]) => v != null && v !== ""));
async function refresh() {
  const seq = refresh.seq = (refresh.seq || 0) + 1;
  $("#view").classList.add("busy");
  let got;
  try { got = await api(`/api/runs/${V.id}/results?` + query()); } finally { $("#view")?.classList.remove("busy"); }
  if (seq !== refresh.seq || !$("#bar")) return;
  R = got;
  Object.assign(V, {metric: R.metric, pool: R.pool, origins: R.origins, n: R.n});
  const sel = (k, label, o, text = x => x) => `<div><label>${label}</label><select class="form-select" data-v="${k}">${o.map(x => `<option value="${esc(x)}" ${String(x) === String(V[k] ?? "") ? "selected" : ""}>${esc(text(x))}</option>`).join("")}</select></div>`;
  const all = o => o.length > 1 ? [...o, ""] : o;
  $("#bar").innerHTML = (R.models.length > 2 ? sel("model", "模型", R.models, x => x === "全部" ? "全部模型平均" : x) : "") + sel("metric", "指标", R.metrics)
    + (R.pools.length > 1 ? sel("pool", "样本池", R.pools) : "") + (R.origin_list.length > 1 ? sel("origins", "产地数", R.origin_list) : "")
    + sel("goal", "目标（占全部标注时）", [0.8, 0.85, 0.9, 0.95, 0.98], x => Math.round(x * 100) + "%")
    + (C.scenarios.length > 1 ? sel("scene", "查询场景", all(C.scenarios), x => x || "都显示") : "") + (C.starts.length > 1 ? sel("start", "起始选样", all(C.starts), x => x || "都显示") : "") + (C.semi.length > 1 ? sel("semi", "半监督", all(C.semi), x => x || "都显示") : "");
  $$("#bar [data-v]").forEach(s => s.onchange = () => {
    const k = s.dataset.v, local = ["scene", "start", "semi"].includes(k);
    V[k] = ["pool", "origins", "n", "goal"].includes(k) ? +s.value : s.value;
    local ? draw() : refresh().catch(e => toast(e.message));
  });
  const last = R.nodes.length - 1, setN = i => { i = Math.max(0, Math.min(last, i)); if (R.nodes[i] === V.n) return; V.n = R.nodes[i]; $("#n-r").value = i; $("#n-v").textContent = V.n; clearTimeout(refresh.wait); refresh.wait = setTimeout(() => refresh().catch(e => toast(e.message)), 180); };
  refresh.setN = setN;
  if ($("#n-r")) { $("#n-r").value = R.nodes.indexOf(R.n); $("#n-v").textContent = R.n; }
  else $("#nbar").innerHTML = `<label for="n-r">比较时的标注数</label><button class="btn btn-icon" data-n="-1" title="减少（←）"><i class="ti ti-minus"></i></button><input type="range" class="form-range" id="n-r" min="0" max="${last}" value="${R.nodes.indexOf(R.n)}"><button class="btn btn-icon" data-n="1" title="增加（→）"><i class="ti ti-plus"></i></button><button class="btn btn-icon" id="n-go" title="自动播放：标注数从少到多，看结果怎么变"><i class="ti ti-player-play"></i></button><b><span id="n-v">${R.n}</span> 个</b>`;
  $("#n-r").oninput = e => { autoStop(); setN(+e.target.value); };
  $("#n-go").onclick = autoGo;
  $$("[data-n]").forEach(b => b.onclick = () => { autoStop(); setN(+$("#n-r").value + +b.dataset.n); });
  $("#info").textContent = "";
  if (!R.curves.length) $("#info").textContent = `取 ${R.origins} 个产地时，凑不够 ${R.pool} 个样品，这个组合没有计算，请换一个样本池或产地数。`;
  kpis();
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
const fullName = a => [stratName(a.strategy), C.scenarios.length > 1 ? a.scene : "", C.starts.length > 1 ? a.start + "起始" : ""].filter(Boolean).join("｜") + (a.semi !== "无" ? "＋" + a.semi : "");
const sigOf = r => r.p_adj != null && r.p_adj < 0.05 && r.diff > 0;
function kpis() {
  const arms = R.versus.filter(r => !(r.strategy === "随机" && r.semi === "无"));
  const better = (a, b) => R.higher ? a > b : a < b;
  const best = arms.filter(r => r.at != null).reduce((m, r) => !m || better(r.at, m.at) ? r : m, null);
  const save = arms.filter(r => r.saved > 0).reduce((m, r) => !m || r.saved > m.saved ? r : m, null);
  const early = save ? null : arms.filter(r => r.reach != null && r.saved == null).reduce((m, r) => !m || r.reach < m.reach ? r : m, null);
  const sig = arms.filter(sigOf).length, tested = arms.filter(r => r.diff != null).length;
  const two = a => { const [x, ...rest] = fullName(a).split(/(?=[｜＋])/); return esc(x) + (rest.length ? `<br>${esc(rest.join("").slice(1))}` : ""); };
  const tile = (ic, cls, l, v, d) => `<div class="card kpi"><div class="ic ${cls}"><i class="ti ${ic}"></i></div><div><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div></div>`;
  $("#kpis").innerHTML = !R.curves.length ? "" : tile("ti-target", "", `全部标注时的${M()}`, fmt(R.full), `目标值 ${fmt(R.aim)}`)
    + tile("ti-trophy", "o", `标注 ${R.n} 个时最好的方法`, best ? fmt(best.at) : "—", best ? `${two(best)}<br>比随机 ${signed(best.diff)}` : "")
    + tile("ti-scale", "g", early ? "最早达到目标" : "达到目标时最多少标注", early ? `${early.reach} 个` : save ? `${save.saved} 个` : "—", early ? `${two(early)}<br>随机没有达标` : save ? `${two(save)}<br>标注 ${save.reach} 个达标` : "没有方法比随机更早达标")
    + tile("ti-checks", "p", "显著好于随机的方法", tested ? `${sig} / ${tested}` : "—", R.repeats < R.need ? `至少要重复 ${R.need} 次` : "");
}
const shown = a => !V.hide.includes(a.strategy) && (!V.scene || a.scene === V.scene) && (!V.start || a.start === V.start);
const shownSemi = a => shown(a) && (!V.semi || a.semi === V.semi);
const label = a => stratName(a.strategy) + (V.scene ? "" : "｜" + a.scene) + (V.start ? "" : "｜" + a.start) + (a.semi !== "无" ? "＋" + a.semi : "");
const colorOf = s => s === "随机" ? "#8b929c" : COLORS[(C.strategies.filter(x => x !== "随机").indexOf(s) + COLORS.length) % COLORS.length];
const lineType = a => a.semi !== "无" ? "dashed" : a.scene === "流式" && !V.scene ? "dotted" : "solid";
const BIG = {fontSize: 15}, AX = {axisLabel: BIG, nameTextStyle: BIG};
const THEME = {categoryAxis: AX, valueAxis: AX, legend: {textStyle: BIG}, tooltip: {textStyle: BIG}, visualMap: {textStyle: BIG}};
function chart(id, o, file) {
  const old = KEEP[id], slot = $("#" + id), {pick, ...rest} = o;
  let c;
  if (old) {
    delete KEEP[id];
    const dom = old.getDom();
    dom.style.height = slot.style.height;
    slot.replaceWith(dom);
    c = old; c.resize();
    ["click", "updateAxisPointer", "globalout", "axisareaselected"].forEach(k => c.off(k));
    if (c.tap) c.getZr().off("click", c.tap);
  } else c = echarts.init(slot, THEME);
  o = rest;
  if (pick) c.on("click", p => { const a = pick(p); if (!a) return; c.hit = Date.now(); if (id === "big") closeModal(); openArm(a); });
  c.setOption({textStyle: FONT, animationDuration: 400, grid: {left: 78, right: 28, top: 28, bottom: 110}, backgroundColor: "#fff",
    toolbox: {right: 8, top: -4, itemGap: 14, feature: {...zoomTool(id, {...o, pick}, file), saveAsImage: {title: "保存图片", pixelRatio: 4, name: file || C?.name || "图"}}}, legend: {show: false}, ...o}, {notMerge: true});
  const names = [...new Set((o.series || []).map(s => s.name).filter(Boolean))];
  if (names.length > 1 || (names.length && o.legendAlways)) {
    let rows = 1, x = 0; const w = c.getWidth() - 20;
    names.forEach(n => { const k = 52 + [...n].reduce((t, ch) => t + (ch.charCodeAt(0) > 255 ? 15 : 9), 0); if (x + k > w) { rows++; x = 0; } x += k; });
    c.setOption({grid: {bottom: (o.grid?.bottom ?? 66) + rows * 28}, legend: {show: true, bottom: 0, itemWidth: 22, itemGap: 12, itemHeight: 9, data: names}});
  }
  charts.push(c);
  return c;
}
const axis = (name, o = {}) => ({name, nameLocation: "middle", nameGap: o.type === "value" && o.y ? 54 : 36, axisLine: {show: true, onZero: false, lineStyle: {color: "#555"}}, axisTick: {show: true, inside: true}, splitLine: {show: false}, nameTextStyle: {color: "#333"}, axisLabel: {color: "#333"}, ...o});
const yaxis = (name, o = {}) => axis(name, {type: "value", scale: true, y: 1, nameGap: 54, nameRotate: 90, axisLabel: {color: "#333", formatter: v => +v.toFixed(3)}, splitLine: {show: true, lineStyle: {color: "#f0f2f5"}}, ...o});
const tip = {trigger: "axis", valueFormatter: v => v == null ? "—" : typeof v === "number" ? v.toFixed(3) : v, confine: true};
function table(cols, rows, sortable = true) {
  if (rows.length > 1) cols = cols.filter(c => !c.u || new Set(rows.map(c.v)).size > 1);
  const t = {cols, rows, by: -1, dir: 1, sortable};
  TB.push(t);
  return `<div class="table-wrap border rounded" data-tb="${TB.length - 1}">${tableHtml(t)}</div>`;
}
function tableHtml(t) {
  let rows = t.rows;
  if (t.by >= 0) {
    const v = t.cols[t.by].v;
    rows = [...rows].sort((a, b) => { const x = v(a), y = v(b); if (x == null || y == null) return (x == null) - (y == null); return (typeof x === "string" ? x.localeCompare(y, "zh") : x - y) * t.dir; });
  }
  t.now = rows;
  const can = c => t.sortable && c.v;
  return `<table class="table table-vcenter mb-0"><thead><tr>${t.cols.map((c, i) => `<th class="${c.n ? "n" : ""} ${t.by === i ? "on" : ""}" ${can(c) ? `data-sort="${i}" title="点击排序"` : ""}>${c.t}${can(c) ? `<i class="ti ${t.by === i ? (t.dir > 0 ? "ti-sort-ascending" : "ti-sort-descending") : "ti-arrows-sort"} ar"></i>` : ""}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr ${armOf(r) ? `class="pick"` : ""}>${t.cols.map(c => `<td class="${c.n ? "n" : ""} ${c.best && c.best(r) ? "best" : ""}">${c.f(r)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${t.cols.length}" class="text-center text-secondary py-3">当前筛选下没有结果</td></tr>`}</tbody></table>`;
}
document.addEventListener("click", e => {
  const th = e.target.closest("th[data-sort]");
  if (!th) return;
  const w = th.closest("[data-tb]"), t = TB[+w.dataset.tb], i = +th.dataset.sort;
  t.dir = t.by === i ? -t.dir : t.cols[i].n ? -1 : 1;
  t.by = i;
  w.innerHTML = tableHtml(t);
});
const armCols = [{t: "采样策略", f: r => esc(stratName(r.strategy)), v: r => stratName(r.strategy)}, {t: "查询场景", u: 1, f: r => r.scene, v: r => r.scene}, {t: "起始选样", u: 1, f: r => r.start, v: r => r.start}, {t: "半监督", u: 1, f: r => r.semi, v: r => r.semi}];
const M = () => /^[A-Z]/.test(R.metric) ? ` ${R.metric} ` : R.metric;
const statCols = [{t: "更好的次数", n: 1, f: r => r.win == null ? "—" : `${r.win}/${r.reps}`, v: r => r.win}, {t: "p 值", n: 1, f: r => pval(r.p), v: r => r.p},
  {t: "校正后 p 值", n: 1, f: r => pval(r.p_adj) + (sigOf(r) ? `<span class="sig">显著</span>` : ""), v: r => r.p_adj}];
const CELL = {s: v => v == null ? "—" : esc(v), v: v => fmt(v), d: v => signed(v), p: v => pval(v) + (v != null && v < 0.05 ? `<span class="sig">显著</span>` : ""), i: v => v ?? "—", m: v => fmt(v, 1)};
const VIEW = {
  play: v => { viewPlay(v); },
  hyp: v => { viewHyp(v); },
  curve(v) {
    const cs = R.curves.filter(shownSemi), hit = R.nodes.indexOf(R.n);
    v.innerHTML = `<div class="viewbar"><label class="form-check form-switch"><input class="form-check-input" type="checkbox" id="band" ${V.band ? "checked" : ""}><span class="form-check-label">显示 95% 置信区间</span></label></div><div class="chart" title="点图上的位置，可以改变比较时的标注数" id="c1"></div>`;
    $("#band").onchange = e => { V.band = e.target.checked; draw(); };
    const byName = {};
    cs.forEach(a => byName[label(a)] = a);
    const series = cs.flatMap((a, i) => {
      const col = colorOf(a.strategy), nm = label(a), main = {id: "m" + i, name: nm, type: "line", triggerLineEvent: true, showSymbol: false, symbolSize: 6, data: a.n.map((x, j) => [x, a.mean[j]]), lineStyle: {width: a.strategy === "随机" ? 2 : 2.2, type: lineType(a)}, itemStyle: {color: col}, emphasis: {focus: "series", lineStyle: {width: 3.2}}, z: 3,
        markLine: i ? undefined : {silent: true, symbol: "none", lineStyle: {color: "#b3372f", type: "dashed", width: 1}, label: {fontSize: 15, formatter: "全部标注", position: "insideEndTop", color: "#b3372f"}, data: [{yAxis: R.full, lineStyle: {color: "#b3372f"}}, ...(hit > 0 ? [{xAxis: R.n, lineStyle: {color: "#8a6410", type: "solid", width: 1.2}, label: {fontSize: 15, formatter: `${R.n} 个`, position: "insideStartTop", color: "#8a6410", rotate: 0}}] : [])]}};
      if (!V.band) return [main];
      return [main, {id: "l" + i, name: nm, type: "line", stack: "b" + i, silent: true, symbol: "none", lineStyle: {opacity: 0}, data: a.n.map((x, j) => [x, a.low[j]]), z: 1},
        {id: "h" + i, name: nm, type: "line", stack: "b" + i, silent: true, symbol: "none", lineStyle: {opacity: 0}, areaStyle: {color: col, opacity: 0.13}, data: a.n.map((x, j) => [x, a.high[j] - a.low[j]]), z: 1}];
    });
    const c = chart("c1", {pick: p => armOf(byName[p.seriesName]), tooltip: {...tip, formatter: ps => `标注 ${ps[0].value[0]} 个<br>` + ps.filter(p => String(p.seriesId).startsWith("m")).sort((a, b) => (b.value[1] - a.value[1]) * (R.higher ? 1 : -1)).map(p => { const a = byName[p.seriesName], i = a.n.indexOf(p.value[0]); return `${p.marker}${esc(p.seriesName)} <b>${fmt(p.value[1])}</b> <span style="color:#888">（${fmt(a.low[i])}–${fmt(a.high[i])}）</span>`; }).join("<br>")},
      xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(R.metric), series,
      ...(cs.length ? {} : {title: {text: "当前筛选下没有结果", left: "center", top: "middle", textStyle: {fontSize: 14, color: "#888"}}})});
    c.getZr().on("click", c.tap = e => {
      if (Date.now() - (c.hit || 0) < 60) return;
      const p = [e.offsetX, e.offsetY];
      if (!c.containPixel("grid", p)) return;
      const x = c.convertFromPixel({seriesIndex: 0}, p)[0];
      refresh.setN(R.nodes.reduce((m, n, i) => Math.abs(n - x) < Math.abs(R.nodes[m] - x) ? i : m, 0));
    });
    const vals = cs.flatMap(a => V.band ? [...a.low, ...a.high] : a.mean).concat(R.full).filter(x => x != null);
    if (vals.length) { const lo = Math.min(...vals), hi = Math.max(...vals), p = (hi - lo) * .05; c.setOption({yAxis: {min: +(lo - p).toFixed(2), max: +(hi + p).toFixed(2)}}); }
  },
  versus(v) {
    const rows = R.versus.filter(shownSemi).sort((a, b) => ((b.at ?? -9e9) - (a.at ?? -9e9)) * (R.higher ? 1 : -1));
    const top = rows[0]?.at, bars = rows.filter(r => r.reach).sort((a, b) => a.reach - b.reach), miss = rows.filter(r => !r.reach);
    v.innerHTML = `<h2 class="sec"><i class="ti ti-chart-bar"></i>达到目标值 ${fmt(R.aim)} 需要标注多少个</h2><div class="chart" style="height:${80 + Math.max(bars.length, 1) * 42}px" id="c2"></div>
      <div class="legendbar"><span><i style="background:#1f5f8b"></i>显著好于随机</span><span><i style="background:#8fb6d1"></i>不显著</span><span><i style="background:#a3aab3"></i>随机</span>${miss.length ? `<span>没有达到目标：${miss.map(r => esc(label(r))).join("、")}</span>` : ""}</div>
      <h2 class="sec mt-5"><i class="ti ti-table"></i>标注 ${R.n} 个时的比较</h2>` + table([...armCols,
      {t: R.metric, n: 1, f: r => fmt(r.at), best: r => r.at != null && r.at === top, v: r => r.at}, {t: "标准差", n: 1, f: r => fmt(r.sd), v: r => r.sd}, {t: "比随机好", n: 1, f: r => signed(r.diff), v: r => r.diff}, ...statCols,
      {t: "曲线平均值", n: 1, f: r => fmt(r.area), v: r => r.area}, {t: "达到目标所需标注数", n: 1, f: r => r.reach ?? "未达到", v: r => r.reach}, {t: "比随机少标注", n: 1, f: r => r.saved ?? "—", v: r => r.saved}], rows);
    chart("c2", {pick: p => armOf(bars[p.dataIndex]), grid: {left: 10, right: 56, top: 8, bottom: 30, containLabel: true}, tooltip: {trigger: "axis", axisPointer: {type: "shadow"}, formatter: ps => { const r = bars[ps[0].dataIndex]; return `${esc(label(r))}<br>达到目标需标注 <b>${r.reach}</b> 个${r.saved != null ? `，比随机少 ${r.saved} 个` : ""}${r.p_adj != null ? `<br>校正后 p 值 ${pval(r.p_adj)}` : ""}`; }},
      xAxis: {type: "value", name: "标注数", nameLocation: "middle", nameGap: 24, axisLabel: {color: "#333"}, splitLine: {lineStyle: {color: "#f0f2f5"}}}, yAxis: {type: "category", inverse: true, data: bars.map(label), axisTick: {show: false}, axisLabel: {color: "#333"}},
      series: [{type: "bar", barMaxWidth: 26, label: {show: true, position: "right", color: "#333", fontSize: 15}, itemStyle: {borderRadius: [0, 4, 4, 0]},
        data: bars.map(r => ({value: r.reach, itemStyle: {color: r.strategy === "随机" ? "#a3aab3" : sigOf(r) ? "#1f5f8b" : "#8fb6d1"}}))}],
      ...(bars.length ? {} : {title: {text: "在已有的标注数范围内都没有达到目标，可以把目标调低", left: "center", top: "middle", textStyle: {fontSize: 13, color: "#888"}}})});
  },
  size(v) {
    const part = (k, t, xs, cond) => xs.length > 1 ? `<h2 class="sec ${k === "o" ? "mt-5" : ""}"><i class="ti ti-chart-line"></i>${t}，标注 ${R.n} 个时${cond}</h2><div class="row"><div class="col-lg-6"><div class="chart" style="height:460px" id="${k}a"></div></div><div class="col-lg-6"><div class="chart" style="height:460px" id="${k}b"></div></div></div>`
      : `<div class="hint"><i class="ti ti-info-circle"></i><span>这个实验只设了一个${t === "不同样本池" ? "样本池大小" : "产地数"}。新建实验时在“${t === "不同样本池" ? "样本池大小" : "产地数"}”里填多个数值，例如 ${t === "不同样本池" ? "200, 400" : "4, 7, 10"}，就能在这里比较。</span></div>`;
    v.innerHTML = part("p", "不同样本池", R.pools, R.origin_list.length > 1 ? `（${R.same_origins} 个产地）` : "") + part("o", "不同产地数", R.origin_list, `（样本池都是 ${R.same_pool} 个）`);
    for (const [k, rows, xs, nm] of [["p", R.by_pool, R.pools, "样本池大小"], ["o", R.by_origins, R.origin_list, "产地数"]]) {
      if (xs.length < 2) continue;
      const show = rows.filter(shownSemi), arms = [...new Set(show.map(label))], tx = xs.map(x => x || "全部");
      for (const [c, f, yn] of [["a", "value", R.metric], ["b", "diff", M() + "比随机好"]])
        chart(k + c, {pick: p => armOf(show.find(r => label(r) === p.seriesName)), tooltip: tip, xAxis: axis(nm, {type: "category", data: tx}), yAxis: yaxis(yn), series: arms.map(a => { const s = show.filter(r => label(r) === a); return {name: a, type: "line", symbolSize: 7, emphasis: {focus: "series"}, data: xs.map(x => s.find(r => r.x === x)?.[f] ?? null), itemStyle: {color: colorOf(s[0].strategy)}, lineStyle: {type: lineType(s[0])}}; })});
    }
  },
  combo(v) {
    const strat = C.strategies.filter(s => !V.hide.includes(s)), cols = C.scenarios.flatMap(sc => C.starts.flatMap(b => C.semi.map(se => [sc, b, se])));
    const name = ([sc, b, se]) => [C.scenarios.length > 1 ? sc : "", C.starts.length > 1 ? b + "起始" : "", se === "无" ? "不加半监督" : se].filter(Boolean).join("\n");
    const data = [], val = [];
    const pool = R.versus.filter(r => r.at != null && strat.includes(r.strategy));
    if (!pool.length) { v.innerHTML = empty("ti-filter-off", "没有选中任何策略，请在上面点亮至少一种。"); return; }
    pool.forEach(r => { const x = cols.findIndex(c => c[0] === r.scene && c[1] === r.start && c[2] === r.semi), y = strat.indexOf(r.strategy); if (r.at != null && x >= 0) { data.push([x, y, r.at]); val.push(r.at); } });
    const best = R.higher ? Math.max(...val) : Math.min(...val);
    const rank = [...pool].sort((a, b) => (b.at - a.at) * (R.higher ? 1 : -1));
    const rankTable = (rows, title) => `<h2 class="sec mt-5"><i class="ti ti-trophy"></i>${title}</h2>` + table([...armCols, {t: R.metric, n: 1, f: r => fmt(r.at), best: r => r.at === best, v: r => r.at}, {t: "标准差", n: 1, f: r => fmt(r.sd), v: r => r.sd}, {t: "比随机好", n: 1, f: r => signed(r.diff), v: r => r.diff}, ...statCols, {t: "达标需标注", n: 1, f: r => r.reach ?? "未达到", v: r => r.reach}], rows);
    v.innerHTML = `<h2 class="sec"><i class="ti ti-layout-grid"></i>标注 ${R.n} 个时各种组合的${M()}</h2><div class="chart" style="height:${150 + strat.length * 46}px" id="c4"></div>` + (pool.length > 2 ? `<h2 class="sec mt-5"><i class="ti ti-filter"></i>框选组合<span class="tag">在竖轴上拖动选范围，点竖轴取消</span></h2><div class="chart" style="height:420px" id="c7"></div>` : "") + `<div id="rank">${rankTable(rank.slice(0, 10), rank.length > 10 ? "最好的 10 种组合" : "组合排名")}</div>`;
    if (pool.length > 2) parallelPlot("c7", rank, on => { $("#rank").innerHTML = on ? rankTable(on, `选中的 ${on.length} 种组合`) : rankTable(rank.slice(0, 10), rank.length > 10 ? "最好的 10 种组合" : "组合排名"); });
    const lo = Math.min(...val), hi = Math.max(...val);
    chart("c4", {pick: p => { const x = cols[p.value[0]]; return {strategy: strat[p.value[1]], scene: x[0], start: x[1], semi: x[2]}; }, grid: {left: 230, right: 100, top: 12, bottom: 74}, tooltip: {formatter: p => `${esc(stratName(strat[p.value[1]]))}<br>${esc(name(cols[p.value[0]]).replaceAll("\n", "，"))}<br><b>${fmt(p.value[2])}</b>`},
      xAxis: {type: "category", data: cols.map(name), axisTick: {show: false}, axisLabel: {interval: 0, color: "#333", lineHeight: 21}}, yAxis: {type: "category", data: strat.map(stratName), inverse: true, axisTick: {show: false}, axisLabel: {color: "#333"}},
      visualMap: {min: lo, max: hi, right: 8, top: "middle", precision: 3, calculable: false, inRange: {color: R.higher ? ["#f3f7fa", "#9cc3dc", "#1f5f8b"] : ["#1f5f8b", "#9cc3dc", "#f3f7fa"]}},
      series: [{type: "heatmap", itemStyle: {borderColor: "#fff", borderWidth: 2, borderRadius: 4}, emphasis: {itemStyle: {borderColor: "#c69214", borderWidth: 2}}, data: data.map(d => { const t = (d[2] - lo) / (hi - lo || 1), dark = (R.higher ? t : 1 - t) > .65; return {value: d, label: {show: true, fontSize: 16, color: dark ? "#fff" : "#222", fontWeight: d[2] === best ? 700 : 400, formatter: fmt(d[2])}}; })}]});
  },
  semi(v) {
    const rows = R.semi.filter(a => shown(a) && (!V.semi || V.semi === "无" || a.semi === V.semi)), cls = C.task === "分类";
    const st = R.starts.filter(a => !V.scene || a.scene === V.scene);
    v.innerHTML = (rows.length ? `<h2 class="sec"><i class="ti ti-checks"></i>半监督</h2><div class="row"><div class="col-lg-6"><div class="chart" style="height:460px" id="c5"></div></div><div class="col-lg-6"><div class="chart" style="height:460px" id="c6"></div></div></div><div class="mt-3"></div>` + table([...armCols,
      {t: `标注 ${R.n} 个时比不加高`, n: 1, f: r => signed(r.diff), v: r => r.diff}, ...statCols, {t: "不加时达标需标注", n: 1, f: r => r.reach0 ?? "未达到", v: r => r.reach0}, {t: "加后达标需标注", n: 1, f: r => r.reach1 ?? "未达到", v: r => r.reach1}], rows)
      : `<div class="hint"><i class="ti ti-info-circle"></i><span>这个实验没有选半监督方法。新建实验时在“协同学习策略”里勾选自训练、协同训练或标签传播，就能在这里比较。</span></div>`)
      + (st.length ? `<h2 class="sec mt-4"><i class="ti ti-player-play"></i>冷启动</h2>` + table([...armCols.slice(0, 3), {t: `只有起始样品（${R.nodes[0]} 个）时比随机起始高`, n: 1, f: r => signed(r.first?.diff), v: r => r.first?.diff}, {t: `标注 ${R.n} 个时比随机起始高`, n: 1, f: r => signed(r.now?.diff), v: r => r.now?.diff}], st) : "");
    if (!rows.length) return;
    const many = new Set(rows.map(a => a.semi)).size > 1, nm = a => label({...a}), ty = a => many ? ["solid", "dashed", "dotted"][C.semi.filter(x => x !== "无").indexOf(a.semi) % 3] : "solid";
    const line = f => rows.map(a => ({name: nm(a), type: "line", triggerLineEvent: true, showSymbol: false, emphasis: {focus: "series"}, data: a.n.map((x, i) => [x, a[f][i] ?? null]), itemStyle: {color: colorOf(a.strategy)}, lineStyle: {type: ty(a)}}));
    chart("c5", {pick: p => armOf(rows[p.seriesIndex]), tooltip: tip, xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(M() + "比不加半监督高"), series: line("gain").map((s, i) => i ? s : {...s, markLine: {silent: true, symbol: "none", label: {show: false}, data: [{yAxis: 0}], lineStyle: {color: "#999", type: "dashed"}}})});
    chart("c6", {pick: p => armOf(rows[p.seriesIndex]), tooltip: tip, xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1)}), yAxis: yaxis(cls ? "自动标签正确率" : "自动标签误差"), series: line("quality")});
  }
};
function saveView() {
  const {keys, focus, ...keep} = V;
  try { sessionStorage.setItem("view:" + V.id, JSON.stringify(keep)); } catch { }
}
function draw() {
  if (!R || !$("#view")) return;
  clearInterval(playTimer); playTimer = null; V.keys = null;
  saveView();
  const free = ["hyp", "play"].includes(V.tab);
  $("#nbar").hidden = V.tab === "play";
  $("#pills").hidden = free || C.strategies.length < 3;
  $("#pills").innerHTML = `` + C.strategies.map(s => `<button class="pill ${V.hide.includes(s) ? "" : "on"}" data-s="${esc(s)}" title="点击显示或隐藏，双击只看这一种和随机"><i class="dot" style="background:${colorOf(s)}"></i>${esc(stratName(s))}</button>`).join("") + (V.hide.length ? `<button class="pill all" data-s="*">全部显示</button>` : "");
  $$("#pills [data-s]").forEach(b => b.onclick = e => {
    const s = b.dataset.s;
    if (s === "*") V.hide = [];
    else if (draw.last === s && Date.now() - draw.time < 350) V.hide = C.strategies.filter(x => x !== s && x !== "随机");
    else V.hide = V.hide.includes(s) ? V.hide.filter(x => x !== s) : [...V.hide, s];
    draw.last = s; draw.time = Date.now();
    draw();
  });
  const same = draw.at === V.id + V.tab && V.tab !== "play";
  draw.at = V.id + V.tab;
  charts.forEach(c => { const d = c.getDom(); if ((same || $("#side")?.contains(d)) && d.isConnected && d.id !== "big" && d.id !== "c7") KEEP[d.id] = c; else c.dispose(); });
  charts = []; TB = [];
  if (V.tab === "play") autoStop();
  $$("[data-tab]").forEach(a => { const on = a.dataset.tab === V.tab; a.classList.toggle("active", on); a.setAttribute("aria-selected", on); });
  VIEW[V.tab]($("#view"));
  paintSide();
  dropKeep();
}

/* 方法说明 */
function pageHelp() {
  main.innerHTML = head("方法说明") + `<div class="helpbox"><nav class="toc" id="toc" aria-label="目录"></nav><div class="card card-body help">
  <h2 class="sec"><i class="ti ti-file-spreadsheet"></i>数据格式</h2><p>支持 xlsx、xls、csv，每行一个样品。光谱表第一列可以是样品编号（如 1_1，下划线前为产地）或类别；含量表第一行为化合物名称，样品顺序与光谱一致。数据只在本机计算和保存，不会上传。</p>
  <h2 class="sec"><i class="ti ti-route"></i>实验怎么做</h2><p>样品先分成测试集和样本池，测试集只用来评分，从不参与挑样和建模。假设样本池的标签都不知道，先标注少量起始样品，再按所选策略逐轮标注，每轮重新建模并在测试集上评分。每种方法用相同的划分和起始样品，重复多次取平均。</p>
  <h2 class="sec"><i class="ti ti-arrows-shuffle"></i>查询场景</h2><p><b>池式</b>：每轮比较全部未标注样品，挑分数最高的标注。<br><b>流式</b>：样品按随机顺序到来，每个只看一次，分数相对之前见过的样品足够高才标注；标注名额按总预算均匀分配。需要看到全部样品才能计算的策略不能用于流式。</p>
  <h2 class="sec"><i class="ti ti-target"></i>采样策略</h2>${table([{t: "类别", f: r => r.kind}, {t: "策略", f: r => `<b>${esc(r.name)}</b>`}, {t: "适用任务", f: r => r.tasks.replace(" ", "、")}, {t: "流式", f: r => r.stream ? "可以" : "不可以"}, {t: "做法", f: r => esc(r.desc)}], OPT.strategies, false)}
  <p class="note mt-2">委员会由固定的三个模型组成：分类为 ${OPT.committee.分类.join("、")}，回归为 ${OPT.committee.回归.join("、")}。</p>
  <h2 class="sec"><i class="ti ti-checks"></i>协同学习策略</h2><p>${Object.entries(OPT.starts).map(([k, v]) => `<b>${k}起始</b>：${v}`).join("<br>")}</p><p>${OPT.semi.filter(s => s.id !== "无").map(s => `<b>${s.id}</b>（${s.tasks.replace(" ", "、")}）：${esc(s.desc)}`).join("<br>")}</p>
  <h2 class="sec"><i class="ti ti-chart-bar"></i>结果怎么看</h2><p><b>四个假设</b>：按假设列出结论、图和数据表，数据表点“查看数据表”展开。假设 2 先算每种方法比随机好多少，再检验样本池变大后这个差距是否变大。样本池不含测试集：共 600 个样品、测试集占 20% 时样本池是 480 个，共 400 个样品时是 320 个。<br><b>学习曲线</b>：横轴是已标注的样品数，纵轴是测试集上的成绩，曲线越早升高越好。<br><b>与随机对比</b>：同样标注数下比随机好多少，以及达到目标成绩要标注多少个。p 值用 Wilcoxon 符号秩检验，并在同组策略之间做 Holm 校正。<br><b>样本池与产地数</b>：样本池大小或产地数变化时，主动学习的优势怎么变。<br><b>组合比较</b>：各种场景、起始和半监督组合放在一起比较。<br><b>半监督与冷启动</b>：加半监督、换起始选样各带来多少提高。<br><b>挑样过程</b>：一轮一轮回放两种方法各挑了哪些样品，可以看出方法之间差在哪里。<br><b>方法详情</b>：点图上的柱子、线、格子，或者点表格里的一行，右边会打开这种方法的详细结果。<br><b>快捷键</b>：在结果页，← → 改变标注数，数字键 1 到 7 切换标签页，Esc 关闭详情。图右上角可以放大和保存。<br><b>比较实验</b>：在实验列表里勾选两个以上的实验，可以把曲线、结果和设置放在一起看。</p>
  <h2 class="sec"><i class="ti ti-scale"></i>结论和 p 值</h2><p>“支持”指全部方法都显著更好；“部分支持”指一部分方法显著更好，没有方法显著变差；“结果不一致”指有的显著更好，有的显著变差；“未得到支持”指没有方法显著更好。<br>每种方法与相同场景、相同起始样品、不加半监督的随机挑样比较，p 值用 Wilcoxon 符号秩检验。同时比较多种策略容易碰巧出现小 p 值，所以在场景、起始、半监督都相同的策略之间做了 Holm 校正，校正后小于 0.05 为显著；“与第二名比的 p 值”没有校正。<br>组合很多时，排在前面的几种差别可能只是偶然，请结合标准差和 p 值判断。“挑样过程”只画一次重复，成绩波动比平均曲线大，不能用来下结论。</p>
  <h2 class="sec"><i class="ti ti-book"></i>开源来源</h2><p class="mb-0">界面使用 Tabler（MIT 许可），图表使用 Apache ECharts（Apache-2.0 许可），典型聚类、不确定性分数、投票熵和流式预算控制使用 scikit-activeml（BSD-3-Clause 许可），模型使用 scikit-learn（BSD-3-Clause 许可）。</p></div></div>`;
  const hs = $$(".help h2.sec"), toc = $("#toc");
  toc.innerHTML = hs.map((h, i) => `<button data-i="${i}">${h.textContent}</button>`).join("");
  $$("button", toc).forEach((b, i) => b.onclick = () => hs[i].scrollIntoView({behavior: "smooth", block: "start"}));
  const mark = () => { if (!toc.isConnected) return removeEventListener("scroll", mark); const y = hs.filter(h => h.getBoundingClientRect().top < 160).length - 1, end = innerHeight + scrollY >= document.body.scrollHeight - 4; $$("button", toc).forEach((b, i) => b.classList.toggle("on", i === (end ? hs.length - 1 : Math.max(0, y)))); };
  addEventListener("scroll", mark, {passive: true}); mark();
}
function pageLocal() {
  main.innerHTML = head("本地版") + `<div class="row g-3"><div class="col-lg-7"><div class="card card-body h-100">
  <h2 class="sec"><i class="ti ti-device-desktop"></i>为什么用本地版</h2>
  <p>功能和界面与网页版一样，计算快 3 到 4 倍，适合大实验。</p>
  <div class="mb-3"><a class="btn btn-primary btn-lg" href="download/al-platform-local.zip" download="主动学习实验平台_本地版.zip"><i class="ti ti-download"></i>下载本地版（Windows）</a></div>
  <p class="mb-0">本地版和网页版的数据互不相通，需要重新导入。</p></div></div>
  <div class="col-lg-5"><div class="card card-body h-100"><h2 class="sec"><i class="ti ti-list-details"></i>使用步骤</h2><ol class="mb-0" style="line-height:1.9">
    <li>电脑需要安装 Python 3.10 或更高版本。没有的话到 <a href="https://www.python.org/downloads/" target="_blank" rel="noopener">python.org</a> 下载安装，安装时勾选 Add Python to PATH。</li>
    <li>把下载的压缩包解压到任意文件夹，路径里最好没有空格。</li>
    <li>双击文件夹里的“启动平台.bat”。第一次启动会自动安装所需组件，需要联网，大约几分钟；以后启动不需要联网。</li>
    <li>浏览器会自动打开平台，用法和网页版一样。黑色窗口不要关，关掉它平台就停止。</li></ol></div></div></div>`;
}

function env(text, kind) { $("#env").className = "env " + (kind || ""); $("#env").innerHTML = `<span class="dot"></span>${text}`; }
async function route() {
  visit++;
  clearTimeout(timer); clearInterval(playTimer); playTimer = null;
  closeModal(); closeArm(); autoStop(); tipOff(); $("#ask")?.remove(); $("#jobcard")?.remove();
  charts.forEach(c => c.dispose()); charts = []; TB = []; draw.at = "";
  const [p, id, from] = (location.hash.slice(1) || "data").split("/");
  $$("#nav a").forEach(a => a.classList.toggle("active", a.hash === "#" + (["run", "cmp"].includes(p) ? "runs" : p)));
  seen(id);
  try {
    OPT ??= await api("/api/options");
    if (window.LOCAL) env(`本地版 · ${OPT.cpu} 核`, "ok");
    await ({data: pageData, new: () => pageNew(id, from), runs: pageRuns, run: () => pageRun(id), cmp: () => pageCompare(id), help: pageHelp, local: pageLocal}[p] || pageData)();
    scrollTo(0, 0);
  } catch (e) { toast(e.message); }
}
if (window.LOCAL) $("#nav-local").remove();
else {
  env("计算环境加载中");
  WEB.boot.then(() => env(`网页版 · ${WEB.cpu} 线程`, "ok"), () => env("计算环境加载失败", "bad"));
}
addEventListener("hashchange", route);
watch();
addEventListener("resize", () => charts.forEach(c => c.resize()));
route();
