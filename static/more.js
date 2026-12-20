let KEEP = {};

/* 确认框 */
function ask(text, ok = "确定") {
  return new Promise(done => {
    $("#ask")?.remove();
    const el = document.createElement("div"), back = document.activeElement;
    el.id = "ask";
    el.innerHTML = `<div class="card" role="alertdialog" aria-modal="true" aria-label="${esc(text)}"><i class="ti ti-alert-triangle"></i><p>${esc(text)}</p><div class="acts"><button class="btn" data-no>取消</button><button class="btn btn-danger" data-ok>${esc(ok)}</button></div></div>`;
    document.body.append(el);
    const end = v => { el.remove(); removeEventListener("keydown", key, true); back?.focus?.({preventScroll: true}); done(v); };
    const key = e => {
      if (e.key === "Escape") { e.stopPropagation(); end(false); }
      if (e.key === "Tab") { e.preventDefault(); (document.activeElement === $("[data-ok]", el) ? $("[data-no]", el) : $("[data-ok]", el)).focus(); }
    };
    addEventListener("keydown", key, true);
    el.onclick = e => { if (e.target === el || e.target.closest("[data-no]")) end(false); else if (e.target.closest("[data-ok]")) end(true); };
    $("[data-ok]", el).focus();
  });
}

/* 提示框 */
const TIP = {};
function tipOff() { clearTimeout(TIP.t); TIP.el?.remove(); TIP.el = TIP.of = null; }
addEventListener("pointerover", e => {
  if (e.pointerType !== "mouse" || !e.target.closest) return;
  const of = e.target.closest("[title],[data-tip]");
  if (of === TIP.of) return;
  tipOff();
  if (!of || of.matches(".chart") || of.closest(".chart")) return;
  if (of.hasAttribute("title")) { const t = of.getAttribute("title"); of.removeAttribute("title"); of.dataset.tip = t; if (!of.textContent.trim() && !of.hasAttribute("aria-label")) of.setAttribute("aria-label", t); }
  if (!of.dataset.tip) return;
  TIP.of = of;
  TIP.t = setTimeout(() => {
    if (!of.isConnected) return;
    const el = TIP.el = document.createElement("div"), r = of.getBoundingClientRect();
    el.className = "tipbox"; el.textContent = of.dataset.tip;
    document.body.append(el);
    const up = r.top > el.offsetHeight + 90;
    el.style.left = Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, r.left + r.width / 2 - el.offsetWidth / 2)) + "px";
    el.style.top = (up ? r.top - el.offsetHeight - 8 : r.bottom + 8) + "px";
  }, 160);
});
addEventListener("pointerdown", tipOff, true);
addEventListener("scroll", () => TIP.el && tipOff(), {passive: true, capture: true});

/* 图：放大、两图联动 */
const ZOOM = "path://M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6";
function zoomTool(id, o, file) {
  return id === "big" ? {} : {myBig: {show: true, title: "放大", icon: ZOOM, onclick: () => bigChart(id, o, file)}};
}
function bigChart(id, o, file) {
  const from = echarts.getInstanceByDom($("#" + id)), now = from.getOption();
  modal(`<div class="d-flex align-items-center mb-3"><h2 class="sec mb-0"><i class="ti ti-chart-line"></i>${esc(file || (typeof R !== "undefined" && R && C?.name) || "图")}</h2><i class="ti ti-x x" data-close title="关闭（Esc）"></i></div><div class="chart" id="big" style="height:min(78vh,900px)"></div>`);
  const c = chart("big", o, file);
  if (now.yAxis?.length) c.setOption({yAxis: now.yAxis.map(y => ({min: y.min, max: y.max}))});
  if (now.legend?.length) c.setOption({legend: {itemWidth: now.legend[0].itemWidth}});
}
function twin(a, b) {
  a = echarts.getInstanceByDom($("#" + a)); b = echarts.getInstanceByDom($("#" + b));
  let lock = false;
  for (const [x, y] of [[a, b], [b, a]]) {
    x.on("updateAxisPointer", e => {
      const at = e.axesInfo?.[0]?.value;
      if (lock || at == null || y.isDisposed()) return;
      lock = true; y.dispatchAction({type: "showTip", seriesIndex: y.getOption().series.length > 4 ? 2 : 0, dataIndex: at}); lock = false;
    });
    x.on("globalout", () => { if (!y.isDisposed()) { lock = true; y.dispatchAction({type: "hideTip"}); y.dispatchAction({type: "updateAxisPointer", currTrigger: "leave"}); lock = false; } });
  }
}

/* 方法详情 */
const sameArm = (a, b) => a && b && ["scene", "strategy", "start", "semi"].every(k => a[k] === b[k]);
function armOf(r) {
  if (!r || !R || !location.hash.startsWith("#run/")) return null;
  if (Array.isArray(r)) {
    if (typeof r[0] === "number") r = r.slice(2);
    const s = OPT.strategies.find(x => x.name === r[0]);
    return s ? {strategy: s.id, scene: r[1], start: r[2], semi: r[3]} : null;
  }
  return r.strategy && r.scene ? {strategy: r.strategy, scene: r.scene, start: r.start, semi: r.semi ?? "无"} : null;
}
function openArm(a) {
  if (!a) return;
  V.focus = a;
  keepSide();
  paintSide();
  dropKeep();
}
function closeArm() {
  if (!V.focus && !$("#side")) return;
  V.focus = null;
  charts = charts.filter(c => $("#side")?.contains(c.getDom()) ? (c.dispose(), false) : true);
  $("#side")?.remove();
}
function keepSide() {
  charts = charts.filter(c => { if (!$("#side")?.contains(c.getDom())) return true; KEEP[c.getDom().id] = c; return false; });
}
function dropKeep() { Object.values(KEEP).forEach(c => c.dispose()); KEEP = {}; }
function paintSide() {
  const a = V.focus;
  if (!a || !R) return;
  const r = R.versus.find(x => sameArm(x, a)), cv = R.curves.find(x => sameArm(x, a)), s = OPT.strategies.find(x => x.id === a.strategy);
  const list = [...R.versus].filter(x => x.at != null).sort((x, y) => (y.at - x.at) * (R.higher ? 1 : -1)), at = list.findIndex(x => sameArm(x, a));
  let el = $("#side");
  if (!el) { el = document.createElement("aside"); el.id = "side"; el.setAttribute("aria-label", "方法详情"); el.className = "slidein"; document.body.append(el); }
  const isBase = a.strategy === "随机" && a.semi === "无", base = R.curves.find(x => sameArm(x, {...a, strategy: "随机", semi: "无"}));
  const cell = (l, v, d = "") => `<div><span>${l}</span><b>${v}</b>${d ? `<em>${d}</em>` : ""}</div>`;
  const grow = [["pool", R.by_pool, R.pools, "样本池大小"], ["org", R.by_origins, R.origin_list, "产地数"]].map(([k, rows, xs, nm]) => [k, xs.map(x => rows.find(y => y.x === x && sameArm(y, a))?.diff ?? null), xs, nm]).filter(([, d, xs]) => !isBase && xs.length > 1 && d.some(v => v != null));
  el.innerHTML = `<div class="sh"><i class="dot" style="background:${colorOf(a.strategy)}"></i><h2>${esc(stratName(a.strategy))}</h2><button class="btn btn-icon" data-mv="-1" title="上一名" ${at < 1 ? "disabled" : ""}><i class="ti ti-chevron-left"></i></button><button class="btn btn-icon" data-mv="1" title="下一名" ${at < 0 || at >= list.length - 1 ? "disabled" : ""}><i class="ti ti-chevron-right"></i></button><button class="btn btn-icon" data-x title="关闭（Esc）"><i class="ti ti-x"></i></button></div>
    <div class="d-flex flex-wrap gap-2 mb-2"><span class="chip pri">${a.scene}</span><span class="chip">${a.start}起始</span><span class="chip">${a.semi === "无" ? "不加半监督" : a.semi}</span>${at >= 0 ? `<span class="chip">第 ${at + 1} 名，共 ${list.length} 种</span>` : ""}</div>
    <p class="note">${esc(s?.desc || "")}</p>
    ${!r ? `<p class="warn">这个样本池和产地数下没有计算这种方法</p>` : `<div class="cells">${cell(`标注 ${R.n} 个时${M()}`, fmt(r.at), r.sd != null ? `标准差 ${fmt(r.sd)}` : "")}${cell("比随机好", isBase ? "—" : signed(r.diff), r.p_adj != null ? `校正后 p 值 ${pval(r.p_adj)}${sigOf(r) ? "，显著" : ""}` : "")}${cell("达到目标需标注", r.reach ? r.reach + " 个" : "未达到", r.saved > 0 ? `比随机少 ${r.saved} 个` : r.saved < 0 ? `比随机多 ${-r.saved} 个` : r.reach && r.saved == null && !isBase ? "随机没有达标" : "")}${cell("更好的重复次数", r.win != null ? `${r.win} / ${r.reps}` : "—")}</div>`}
    ${cv ? `<h3 class="tt">学习曲线${isBase ? "" : "，和随机比较"}</h3><div class="chart" style="height:290px" id="s-cv"></div>` : ""}
    ${grow.map(([k, , , nm]) => `<h3 class="tt">${nm}变化时，比随机好多少</h3><div class="chart" style="height:200px" id="s-${k}"></div>`).join("")}
    <div class="acts">${isBase ? "" : `<button class="btn btn-primary" data-only><i class="ti ti-chart-line"></i>只看它和随机</button>`}${a.semi === "无" ? `<button class="btn" data-replay><i class="ti ti-player-play"></i>看挑样过程</button>` : ""}</div>`;
  $$("[data-mv]", el).forEach(b => b.onclick = () => openArm(armOf(list[at + +b.dataset.mv])));
  $("[data-x]", el).onclick = closeArm;
  if ($("[data-only]", el)) $("[data-only]", el).onclick = () => {
    Object.assign(V, {tab: "curve", scene: a.scene, start: a.start, semi: a.semi, hide: C.strategies.filter(x => x !== a.strategy && x !== "随机")});
    closeArm();
    $$("#bar [data-v]").forEach(x => { if (["scene", "start", "semi"].includes(x.dataset.v)) x.value = V[x.dataset.v]; });
    draw(); $("#tabs").scrollIntoView({block: "start"});
  };
  if ($("[data-replay]", el)) $("[data-replay]", el).onclick = () => { (PLAY[V.id] ??= {rep: 1, step: 0, speed: 800}).b = fullName(a); V.tab = "play"; closeArm(); draw(); $("#tabs").scrollIntoView({block: "start"}); };
  if (cv) {
    const band = (x, col, i) => [{id: "l" + i, type: "line", stack: "b" + i, silent: true, symbol: "none", lineStyle: {opacity: 0}, data: x.n.map((n, j) => [n, x.low[j]])}, {id: "h" + i, type: "line", stack: "b" + i, silent: true, symbol: "none", lineStyle: {opacity: 0}, areaStyle: {color: col, opacity: .14}, data: x.n.map((n, j) => [n, x.high[j] - x.low[j]])}];
    const one = (x, name, col, i) => [{id: "m" + i, name, type: "line", showSymbol: false, data: x.n.map((n, j) => [n, x.mean[j]]), lineStyle: {width: 2.6}, itemStyle: {color: col}, z: 3, ...(i ? {} : {markLine: {silent: true, symbol: "none", label: {show: false}, lineStyle: {color: "#8a6410", width: 1.2, type: "solid"}, data: [{xAxis: R.n}]}})}, ...band(x, col, i)];
    const all = [cv, ...(base && !isBase ? [base] : [])], lo = Math.min(...all.flatMap(x => x.low)), hi = Math.max(...all.flatMap(x => x.high)), pad = (hi - lo) * .05;
    chart("s-cv", {grid: {left: 62, right: 14, top: 26, bottom: 50}, tooltip: {...tip, formatter: ps => `标注 ${ps[0].value[0]} 个<br>` + ps.filter(p => p.seriesId.startsWith("m")).map(p => `${p.marker}${esc(p.seriesName)} <b>${fmt(p.value[1])}</b>`).join("<br>")},
      xAxis: axis("标注数", {type: "value", min: R.nodes[0], max: R.nodes.at(-1), nameGap: 28}), yAxis: yaxis(R.metric, {min: +(lo - pad).toFixed(2), max: +(hi + pad).toFixed(2), nameGap: 46}),
      series: [...one(cv, stratName(a.strategy) + (a.semi === "无" ? "" : "＋" + a.semi), colorOf(a.strategy) === "#8b929c" ? "#1f5f8b" : colorOf(a.strategy), 0), ...(base && !isBase ? one(base, "随机", "#8b929c", 1) : [])]}, stratName(a.strategy) + " 学习曲线");
  }
  for (const [k, d, xs, nm] of grow)
    chart("s-" + k, {grid: {left: 14, right: 14, top: 30, bottom: 26, containLabel: true}, tooltip: {...tip, axisPointer: {type: "shadow"}}, xAxis: {type: "category", data: xs.map(x => (x || "全部") + (k === "pool" ? " 个样品" : " 个产地")), axisTick: {show: false}, axisLabel: {color: "#333"}}, yAxis: {type: "value", show: false},
      series: [{type: "bar", barMaxWidth: 56, data: d.map(v => v == null ? null : {value: v, itemStyle: {color: v < 0 ? "#c4574d" : "#8fb6d1", borderRadius: v < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0]}, label: {show: true, position: v < 0 ? "bottom" : "top", fontSize: 15, color: "#333", formatter: plus(v)}})}]}, `${stratName(a.strategy)} ${nm}`);
}
document.addEventListener("click", e => {
  const tr = e.target.closest("#view [data-tb] tbody tr.pick");
  if (tr && !String(getSelection())) openArm(armOf(TB[+tr.closest("[data-tb]").dataset.tb].now[tr.sectionRowIndex]));
  const line = e.target.closest("tr[data-row]");
  if (line && !e.target.closest("a,button,input,label") && !String(getSelection())) location.hash = $("a.nm", line).hash;
});

/* 标注数自动播放、快捷键 */
const AUTO = {};
function autoStop() { clearTimeout(AUTO.t); AUTO.on = false; const i = $("#n-go i"); if (i) i.className = "ti ti-player-play"; }
function autoGo() {
  if (AUTO.on) return autoStop();
  AUTO.on = true; $("#n-go i").className = "ti ti-player-pause";
  const last = R.nodes.length - 1;
  if (R.nodes.indexOf(V.n) >= last) refresh.setN(0);
  const step = () => {
    if (!AUTO.on || !$("#n-go")) return autoStop();
    if (R && R.n === V.n && !document.hidden) {
      const i = R.nodes.indexOf(V.n);
      if (i >= last) return autoStop();
      refresh.setN(i + 1);
    }
    AUTO.t = setTimeout(step, 1000);
  };
  AUTO.t = setTimeout(step, 700);
}
addEventListener("keydown", e => {
  if (e.ctrlKey || e.altKey || e.metaKey || $("#ask")) return;
  if (e.key === "Escape" && !$("#modal .mdl")) return closeArm();
  if (!location.hash.startsWith("#run/") || !R || !$("#n-r") || $("#modal .mdl") || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.target.closest?.("#tabs")) return;
  const tab = $$("[data-tab]")[+e.key - 1];
  if (/^[1-9]$/.test(e.key) && tab) return tab.click();
  if (V.tab === "play") return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); autoStop(); refresh.setN(R.nodes.indexOf(V.n) + (e.key === "ArrowLeft" ? -1 : 1)); }
});

/* 新建实验：能回答哪些假设 */
function fourChecks(q, opt, hasGroups) {
  const act = q.strategies.filter(s => s !== "随机"), fits = sc => act.filter(s => sc === "池式" || opt.find(x => x.id === s)?.stream).length;
  const most = Math.max(0, ...q.scenarios.map(fits)) + (q.semi.length > 1 ? 1 : 0);
  let need = 1; while (2 ** (1 - need) * Math.max(1, most) >= .05) need++;
  need = Math.max(5, need);
  const few = q.repeats < need ? `重复至少 ${need} 次` : "", none = act.length ? "" : "至少选一种策略", pools = new Set(q.pools).size > 1, orgs = new Set(q.origins).size > 1;
  return {need, list: [none || few, none || (pools ? "" : "填多个样本池") || few, none || (!pools ? "填多个样本池" : hasGroups && !orgs ? "填多个产地数" : ""), none || (q.semi.length > 1 ? "" : "选一种半监督") || few]};
}

/* 顶部进度的详情 */
function jobCard(show) {
  clearTimeout(jobCard.t);
  if (!show) { jobCard.t = setTimeout(() => $("#jobcard")?.remove(), 250); return; }
  const run = W.run || [];
  if (!run.length) return $("#jobcard")?.remove();
  let el = $("#jobcard");
  if (!el) {
    el = document.createElement("div"); el.id = "jobcard"; el.className = "card";
    el.onmouseenter = () => clearTimeout(jobCard.t); el.onmouseleave = () => jobCard(false);
    document.body.append(el);
  }
  const at = $("#busy .job").getBoundingClientRect();
  el.style.left = Math.max(10, Math.min(at.left, innerWidth - 430)) + "px"; el.style.top = at.bottom + 8 + "px";
  el.innerHTML = run.map(r => `<div class="jb"><a href="#run/${r.id}"><b>${esc(r.name)}</b></a><div class="progress"><div class="progress-bar" style="width:${Math.max(2, 100 * r.done / r.total)}%"></div></div><div class="d-flex align-items-center gap-3"><span>${r.done} / ${r.total} 组</span><span>${left(r)}</span><button class="btn ms-auto" data-kill="${r.id}"><i class="ti ti-player-stop"></i>停止</button></div></div>`).join("");
  $$("[data-kill]", el).forEach(b => b.onclick = async () => {
    const id = b.dataset.kill;
    if (!await ask("停止这个实验？已经算完的部分不会保留。", "停止")) return;
    try { await send(`/api/runs/${id}/stop`, {}); } catch (e) { toast(e.message); }
    await watch();
    if (location.hash === "#run/" + id || location.hash.startsWith("#runs")) route();
  });
}
