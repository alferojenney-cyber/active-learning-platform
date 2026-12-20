/* 挑样过程 */
let playTimer;
const PLAY = {};
const PALE = "#c9d0d8";
const ramp = t => { const a = [[46, 94, 158], [120, 178, 190], [240, 214, 120], [209, 96, 61]], x = Math.max(0, Math.min(.9999, t)) * 3, i = Math.floor(x), f = x - i; return `rgb(${a[i].map((v, k) => Math.round(v + (a[i + 1][k] - v) * f)).join(",")})`; };

async function viewPlay(v) {
  const T = PLAY[V.id] ??= {rep: 1, step: 0, speed: 800};
  v.innerHTML = `<div class="text-secondary py-4"><span class="spinner-border spinner-border-sm me-2"></span>正在读取挑样记录</div>`;
  const ask = new URLSearchParams({pool: R.pool, origins: R.origins, rep: T.rep, model: V.model === "全部" ? "" : V.model});
  let P;
  try { P = await api(`/api/runs/${V.id}/picks?` + ask); } catch (e) { if (V.tab === "play") v.innerHTML = `<div class="hint">${esc(e.message)}</div>`; return; }
  if (V.tab !== "play" || !v.isConnected) return;
  const nm = a => [stratName(a.strategy), C.scenarios.length > 1 ? a.scene : "", C.starts.length > 1 ? a.start + "起始" : ""].filter(Boolean).join("｜");
  const at = s => P.arms.findIndex(a => nm(a) === s), names = P.arms.map(nm);
  const best = R.versus.filter(r => r.strategy !== "随机" && r.semi === "无" && r.at != null).sort((a, b) => (b.at - a.at) * (R.higher ? 1 : -1))[0];
  if (at(T.a) < 0) T.a = names[Math.max(0, P.arms.findIndex(a => a.strategy === "随机" && (!best || a.scene === best.scene && a.start === best.start)))];
  if (at(T.b) < 0) T.b = best ? names[P.arms.findIndex(a => a.strategy === best.strategy && a.scene === best.scene && a.start === best.start)] : names.at(-1);
  const steps = R.nodes, cls = C.task === "分类", groups = [...new Set(P.groups)];
  T.step = Math.min(T.step, steps.length - 1);
  const sorted = [...P.value].sort((a, b) => a - b), lo = sorted[Math.floor(sorted.length * .02)], hi = sorted[Math.ceil(sorted.length * .98) - 1];
  const heat = x => ramp((x - lo) / (hi - lo || 1));
  const bins = cls ? groups : ["最低", "较低", "中等", "较高", "最高"];
  const cut = [1, 2, 3, 4].map(k => sorted[Math.floor(sorted.length * k / 5)]);
  const binOf = i => cls ? groups.indexOf(P.groups[i]) : cut.filter(c => P.value[i] >= c).length;
  const color = i => cls ? COLORS[groups.indexOf(P.groups[i]) % COLORS.length] : heat(P.value[i]);
  const opt = (id, label, list, cur) => `<div><label>${label}</label><select class="form-select form-select-sm" id="${id}">${list.map(x => `<option value="${esc(x[0] ?? x)}" ${String(x[0] ?? x) === String(cur) ? "selected" : ""}>${esc(x[1] ?? x)}</option>`).join("")}</select></div>`;
  const pairs = names.map(n => [n, n]);
  v.innerHTML = `<p class="note mb-2">每个点是样本池里的一个样品，位置由光谱决定，光谱越像靠得越近。拖动滑块或点播放，看两种方法每一轮各挑了哪些。点一个样品可以看它的光谱。</p>
    <div class="player"><button class="btn btn-primary btn-icon" id="pl-go" title="播放或暂停（空格）"><i class="ti ti-player-play"></i></button><button class="btn btn-icon" id="pl-prev" title="上一轮（←）"><i class="ti ti-chevron-left"></i></button><button class="btn btn-icon" id="pl-next" title="下一轮（→）"><i class="ti ti-chevron-right"></i></button>
      <input type="range" class="form-range" id="pl-s" min="0" max="${steps.length - 1}" value="${T.step}" aria-label="轮次"><b id="pl-n"></b>${opt("pl-v", "速度", [["1400", "慢"], ["800", "中"], ["350", "快"]], T.speed)}${C.repeats > 1 ? opt("pl-r", "第几次重复", Array.from({length: C.repeats}, (_, i) => [String(i + 1), `第 ${i + 1} 次`]), T.rep) : ""}</div>
    <div class="row g-3">${["a", "b"].map(k => `<div class="col-lg-6"><div class="pane"><div class="pane-h"><select class="form-select form-select-sm" id="pl-${k}" aria-label="方法">${pairs.map(([n]) => `<option ${n === T[k] ? "selected" : ""}>${esc(n)}</option>`).join("")}</select><span id="sc-${k}"></span></div><div class="chart" style="height:340px" id="sp-${k}"></div></div></div>`).join("")}</div>
    <div class="legendbar">${cls ? groups.map((g, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(g)}</span>`).join("") : `<span>${esc(C.target)} 含量　低 <i class="grad"></i> 高</span>`}<span><i style="background:${PALE}"></i>未标注</span><span><i class="ring"></i>这一轮新标注</span></div>
    <div class="row g-3 mt-0"><div class="col-lg-6"><h3 class="tt">到这一轮为止的${M()}</h3><div class="chart" style="height:260px" id="sp-m"></div></div><div class="col-lg-6"><h3 class="tt">${cls ? "已标注样品的产地或类别分布" : "已标注样品的含量分布"}</h3><div class="chart" style="height:260px" id="sp-d"></div></div></div>
    <p class="note mb-0">这里只画第 ${P.rep} 次重复，成绩会比平均曲线波动大，用来看挑样方式；下结论请看“四个假设”和“与随机对比”。横轴和纵轴是光谱的前两个主成分，分别占光谱差异的 ${(P.ratio[0] * 100).toFixed(0)}% 和 ${((P.ratio[1] || 0) * 100).toFixed(0)}%，其余差异在图上看不到。</p>`;
  const xs = P.xy.map(p => p[0]), ys = P.xy.map(p => p[1]), pad = a => { const l = Math.min(...a), h = Math.max(...a), d = (h - l) * .05 || 1; return {min: +(l - d).toFixed(2), max: +(h + d).toFixed(2)}; };
  const box = {}, arm = k => P.arms[at(T[k])];
  for (const k of ["a", "b"]) {
    box[k] = chart("sp-" + k, {animation: false, toolbox: {right: 4, top: -2, feature: {saveAsImage: {title: "保存图片", pixelRatio: 4, name: "挑样过程"}}}, grid: {left: 40, right: 12, top: 22, bottom: 34},
      tooltip: {formatter: p => { const i = p.data.i, j = arm(k).order.indexOf(i), n = steps.findIndex(s => j < s); return `样品 <b>${esc(P.ids[i])}</b>${P.groups.length && cls ? `<br>产地或类别 ${esc(P.groups[i])}` : ""}${P.value.length ? `<br>含量 ${+P.value[i].toPrecision(4)}` : ""}<br>${j < 0 ? "最后也没有被挑中" : n === 0 ? "起始样品" : `第 ${n} 轮被挑中`}`; }},
      xAxis: axis("主成分 1", {type: "value", nameGap: 20, axisLabel: {show: false}, axisTick: {show: false}, ...pad(xs)}), yAxis: axis("主成分 2", {type: "value", nameGap: 12, nameRotate: 90, axisLabel: {show: false}, axisTick: {show: false}, ...pad(ys)}),
      series: [{id: "u", type: "scatter", symbolSize: 6}, {id: "l", type: "scatter", symbolSize: 9}, {id: "w", type: "scatter", symbolSize: 13}]});
    box[k].on("click", p => p.data && p.data.i != null && sampleCard(C.dataset, P.index[p.data.i]).catch(e => toast(e.message)));
    box[k].on("mouseover", p => { if (p.data?.i == null) return; const o = box[k === "a" ? "b" : "a"]; o.setOption({series: [{id: "u", markPoint: {silent: true, symbol: "circle", symbolSize: 20, itemStyle: {color: "transparent", borderColor: "#222", borderWidth: 1.5}, label: {show: false}, data: [{coord: P.xy[p.data.i]}]}}]}); });
    box[k].on("mouseout", () => box[k === "a" ? "b" : "a"].setOption({series: [{id: "u", markPoint: {data: []}}]}));
  }
  const pt = (i, extra) => ({value: P.xy[i], i, itemStyle: extra});
  const col = {a: "#8b929c", b: "#1f5f8b"}, line = k => (arm(k).score[R.metric] || []);
  const mc = chart("sp-m", {animation: false, grid: {left: 56, right: 16, top: 12, bottom: 46}, tooltip: tip, xAxis: axis("标注数", {type: "value", min: steps[0], max: steps.at(-1)}), yAxis: yaxis(R.metric), series: []});
  const dc = chart("sp-d", {animation: false, grid: {left: 46, right: 16, top: 12, bottom: 46}, tooltip: {trigger: "axis", axisPointer: {type: "shadow"}}, xAxis: axis(cls ? "产地或类别" : "含量（按样本池五等分）", {type: "category", data: bins}), yAxis: yaxis("个数", {scale: false, minInterval: 1}), series: []});
  const show = () => {
    const n = steps[T.step], old = T.step ? steps[T.step - 1] : 0, count = {}, same = T.a === T.b;
    $("#pl-s").value = T.step;
    $("#pl-n").textContent = T.step ? `第 ${T.step} 轮，已标注 ${n} 个` : `起始 ${n} 个`;
    for (const k of ["a", "b"]) {
      const lab = arm(k).order.slice(0, n), seen = new Set(lab), s = line(k)[T.step];
      count[k] = bins.map((_, b) => lab.filter(i => binOf(i) === b).length);
      $("#sc-" + k).innerHTML = s == null ? "" : `${M()} <b>${fmt(s)}</b>`;
      box[k].setOption({series: [{id: "u", data: P.xy.map((_, i) => i).filter(i => !seen.has(i)).map(i => pt(i, {color: PALE, opacity: .75}))},
        {id: "l", data: lab.slice(0, old).map(i => pt(i, {color: color(i), borderColor: "#fff", borderWidth: .6}))},
        {id: "w", data: lab.slice(old).map(i => pt(i, {color: color(i), borderColor: "#111", borderWidth: 1.6}))}]});
    }
    const ks = same ? ["a"] : ["a", "b"];
    mc.setOption({legend: {show: true, bottom: 0, itemWidth: 22, itemHeight: 9, data: ks.map(k => T[k])}, grid: {bottom: 70}, series: ks.map((k, i) => ({name: T[k], type: "line", showSymbol: false, data: steps.map((x, j) => [x, line(k)[j] ?? null]), itemStyle: {color: col[k]}, lineStyle: {opacity: .25},
      markPoint: {silent: true, symbol: "circle", symbolSize: 10, label: {show: false}, itemStyle: {color: col[k]}, data: line(k)[T.step] == null ? [] : [{coord: [n, line(k)[T.step]]}]}}))
      .concat(ks.map(k => ({name: T[k], type: "line", showSymbol: false, silent: true, tooltip: {show: false}, data: steps.slice(0, T.step + 1).map((x, j) => [x, line(k)[j] ?? null]), itemStyle: {color: col[k]}, lineStyle: {width: 2.6}})))}, {replaceMerge: ["series"]});
    dc.setOption({legend: {show: true, bottom: 0, itemWidth: 14, itemHeight: 9, data: ks.map(k => T[k])}, grid: {bottom: 70}, series: ks.map(k => ({name: T[k], type: "bar", barMaxWidth: 22, data: count[k], itemStyle: {color: col[k], borderRadius: [3, 3, 0, 0]}}))}, {replaceMerge: ["series"]});
  };
  const stop = () => { clearInterval(playTimer); playTimer = null; const b = $("#pl-go i"); if (b) b.className = "ti ti-player-play"; };
  const go = d => { stop(); T.step = Math.max(0, Math.min(steps.length - 1, T.step + d)); show(); };
  const run = () => { if (T.step >= steps.length - 1) T.step = 0; show(); $("#pl-go i").className = "ti ti-player-pause"; clearInterval(playTimer); playTimer = setInterval(() => { if (!$("#pl-go")) return stop(); if (T.step >= steps.length - 1) return stop(); T.step++; show(); }, T.speed); };
  $("#pl-go").onclick = () => playTimer ? stop() : run();
  $("#pl-prev").onclick = () => go(-1); $("#pl-next").onclick = () => go(1);
  $("#pl-s").oninput = e => { stop(); T.step = +e.target.value; show(); };
  $("#pl-v").onchange = e => { T.speed = +e.target.value; if (playTimer) run(); };
  if ($("#pl-r")) $("#pl-r").onchange = e => { T.rep = +e.target.value; draw(); };
  for (const k of ["a", "b"]) $("#pl-" + k).onchange = e => { T[k] = e.target.value; show(); };
  V.keys = {" ": () => $("#pl-go").click(), ArrowLeft: () => go(-1), ArrowRight: () => go(1)};
  show();
}
addEventListener("keydown", e => {
  if (V.tab !== "play" || !V.keys || !$("#pl-go") || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || $("#modal .mdl")) return;
  if (V.keys[e.key]) { e.preventDefault(); V.keys[e.key](); }
});

async function sampleCard(ds, i) {
  const s = await api(`/api/datasets/${ds}/sample/${i}`);
  modal(`<div class="d-flex align-items-center mb-3"><h2 class="sec mb-0"><i class="ti ti-flask"></i>样品 ${esc(s.id)}${s.group && s.group !== s.id ? `<span class="note fw-normal ms-2">产地或类别 ${esc(s.group)}</span>` : ""}</h2><i class="ti ti-x x" data-close title="关闭"></i></div><div class="chart" style="height:340px" id="one"></div>`
    + (s.content.length ? `<div class="chips mt-2">${s.content.map(([n, v]) => `<span class="chip">${esc(n)} <b>${+v.toPrecision(4)}</b></span>`).join("")}</div>` : ""));
  const name = s.group ? "同产地或类别的平均" : "全部样品的平均";
  chart("one", {grid: {left: 60, right: 20, top: 24, bottom: 46}, tooltip: {...tip, formatter: null}, xAxis: axis("序号", {type: "category", data: s.points, boundaryGap: false, axisLabel: {color: "#333", interval: Math.ceil(s.points.length / 8)}}), yAxis: yaxis("强度"),
    series: [{name: "这个样品", type: "line", showSymbol: false, data: s.values, itemStyle: {color: "#1f5f8b"}, lineStyle: {width: 1.6}}, {name, type: "line", showSymbol: false, data: s.mean, itemStyle: {color: "#b5762a"}, lineStyle: {width: 1.2, type: "dashed"}}]}, "样品 " + s.id);
}

/* 运行中的曲线 */
async function livePlot(id) {
  const L = await api(`/api/runs/${id}/live`), el = $("#live");
  if (!el || !L.curves.length) return;
  el.parentNode.hidden = false;
  $("#live-t").textContent = `样本池 ${L.pool} 个${L.origins ? `、${L.origins} 个产地` : ""}，不加半监督，已有约 ${Math.max(...L.curves.map(c => c.reps)).toFixed(1).replace(/\.0$/, "")} / ${C.repeats} 次重复。数据还不全，只用来看趋势。`;
  const keys = [...new Set(L.curves.map(c => c.strategy + "|" + c.scene))], many = C.scenarios.length > 1;
  const series = keys.map(k => { const [st, sc] = k.split("|"); return {id: k, name: stratName(st) + (many ? "｜" + sc : ""), type: "line", showSymbol: false, data: L.curves.filter(c => c.strategy === st && c.scene === sc).map(c => [c.n, c.mean]), itemStyle: {color: colorOf(st)}, lineStyle: {type: sc === "流式" && many ? "dotted" : "solid"}, emphasis: {focus: "series"}}; });
  const c = echarts.getInstanceByDom(el);
  if (c && c.getOption().series.length === series.length) return c.setOption({series});
  if (c) { charts = charts.filter(x => x !== c); c.dispose(); }
  chart("live", {tooltip: tip, xAxis: axis("标注数", {type: "value", min: C.n_start, max: C.n_max}), yAxis: yaxis(L.metric), series});
}

/* 比较实验 */
const CMP = {};
async function pageCompare(ids) {
  const keys = ids.split(",").filter(Boolean).slice(0, 6);
  main.innerHTML = head("比较实验") + `<div class="card card-body"><span><span class="spinner-border spinner-border-sm me-2"></span>正在读取 ${keys.length} 个实验</span></div>`;
  const L = [];
  for (const k of keys) {
    const [{config, status}, r] = [await api("/api/runs/" + k), await api(`/api/runs/${k}/results?goal=0.95`)];
    if (status.state === "完成") L.push({id: k, c: config, r});
  }
  if (!location.hash.startsWith("#cmp/" + ids)) return;
  const back = `<a class="btn" href="#runs"><i class="ti ti-arrow-left"></i>返回列表</a>`;
  if (L.length < 2 || new Set(L.map(x => x.c.task)).size > 1) { main.innerHTML = head("比较实验", back) + empty("ti-git-compare", "请在实验列表里勾选两个以上、任务相同并且已经完成的实验。"); return; }
  const T = CMP[ids] ??= {pick: [], metric: L[0].r.metric, diff: true}, RUN = ["#1f5f8b", "#d1603d", "#3a8f6b", "#8a5aa8", "#c69214", "#b0476c"];
  const all = [...new Set(L.flatMap(x => x.c.strategies))], common = all.filter(s => L.every(x => x.c.strategies.includes(s)));
  if (!T.pick.length) {
    const gain = s => L.reduce((t, x) => t + (x.r.versus.find(r => r.strategy === s && r.semi === "无")?.diff ?? -9), 0);
    const top = common.filter(s => s !== "随机").sort((a, b) => gain(b) - gain(a))[0];
    T.pick = ["随机", ...(top ? [top] : all.filter(s => s !== "随机").slice(0, 1))];
  }
  const tg = new Set(L.map(x => x.c.target)).size > 1, ds = new Set(L.map(x => x.c.dataset)).size > 1;
  const FIELD = [["数据", c => c.data_name], ["任务", c => c.task], ["化合物", c => c.target || "—"], ["模型", c => c.models.join("、")], ["查询场景", c => c.scenarios.join("、")], ["采样策略", c => c.strategies.map(stratName).join("、")], ["起始选样", c => c.starts.join("、")], ["半监督", c => c.semi.join("、")],
    ["样本池", c => c.pools.join("、")], ["产地数", c => c.origins.length ? c.origins.join("、") : "全部"], ["起始 / 每轮 / 最多标注", c => `${c.n_start} / ${c.batch} / ${c.n_max}`], ["测试集比例", c => c.test_ratio], ["重复次数", c => c.repeats], ["测试集划分", c => c.split], ["散射校正", c => c.pre], ["缩放", c => c.scale], ["主成分数", c => c.pca], ["自动标签保留比例", c => c.semi_keep], ["随机种子", c => c.seed]];
  const paint = () => {
    charts.forEach(c => c.dispose()); charts = []; TB = [];
    const tag = i => `<i class="dot" style="background:${RUN[i]}"></i>`;
    const rows = FIELD.map(([n, f]) => ({n, v: L.map(x => String(f(x.c)))})).map(r => ({...r, d: new Set(r.v).size > 1})).filter(r => !T.diff || r.d);
    main.innerHTML = head("比较实验", back, `${L.length} 个${L[0].c.task}实验放在一起看。每种颜色是一个实验，线型区分采样策略。`)
      + (tg || ds ? `<div class="hint"><i class="ti ti-alert-triangle"></i><span>这些实验用的${[ds ? "数据" : "", tg ? "化合物" : ""].filter(Boolean).join("和")}不同，成绩高低不能直接比较，可以比较“比随机好多少”。</span></div>` : "")
      + `<div class="card card-body mb-3"><div class="runs-key">${L.map((x, i) => `<a href="#run/${x.id}">${tag(i)}${esc(x.c.name)}<small>样本池 ${x.r.pool}${x.r.origins ? `，${x.r.origins} 个产地` : ""}，重复 ${x.c.repeats} 次</small></a>`).join("")}</div>
        <div class="pills mt-2">${all.map(s => `<button class="pill ${T.pick.includes(s) ? "on" : ""}" data-ps="${esc(s)}">${esc(stratName(s))}</button>`).join("")}</div>
        <div class="row g-3 mt-0"><div class="col-lg-6"><h3 class="tt">学习曲线</h3><div class="chart" style="height:400px" id="k1"></div></div><div class="col-lg-6"><h3 class="tt">比随机好多少</h3><div class="chart" style="height:400px" id="k2"></div></div></div></div>
      <div class="card card-body mb-3"><h2 class="sec"><i class="ti ti-table"></i>主要结果</h2>` + table([{t: "实验", f: r => tag(r.i) + esc(r.x.c.name), v: r => r.x.c.name}, {t: "比较时的标注数", n: 1, f: r => r.x.r.n, v: r => r.x.r.n}, {t: `全部标注时${L[0].r.metric}`, n: 1, f: r => fmt(r.x.r.full), v: r => r.x.r.full}, {t: "最好的方法（不加半监督）", f: r => r.b ? esc(stratName(r.b.strategy) + "｜" + r.b.scene + "｜" + r.b.start + "起始") : "—"},
        {t: L[0].r.metric, n: 1, f: r => fmt(r.b?.at), v: r => r.b?.at}, {t: "比随机好", n: 1, f: r => signed(r.b?.diff), v: r => r.b?.diff}, {t: "校正后 p 值", n: 1, f: r => pval(r.b?.p_adj) + (r.b && sigOf(r.b) ? `<span class="sig">显著</span>` : ""), v: r => r.b?.p_adj}, {t: "达到目标需标注", n: 1, f: r => r.b?.reach ?? "未达到", v: r => r.b?.reach}],
        L.map((x, i) => ({x, i, b: x.r.versus.filter(r => r.strategy !== "随机" && r.semi === "无" && r.at != null).sort((a, b) => (b.at - a.at) * (x.r.higher ? 1 : -1))[0]}))) + `</div>
      <div class="card card-body"><div class="d-flex align-items-center mb-2"><h2 class="sec mb-0"><i class="ti ti-adjustments"></i>设置</h2><label class="form-check form-switch ms-auto mb-0"><input class="form-check-input" type="checkbox" id="only" ${T.diff ? "checked" : ""}><span class="form-check-label">只看不同的设置</span></label></div>`
      + (rows.length ? table([{t: "设置", f: r => r.n}, ...L.map((x, i) => ({t: tag(i) + esc(x.c.name), f: r => `<span class="${r.d ? "chg" : ""}">${esc(r.v[i])}</span>`}))], rows, false) : `<p class="note mb-0">这些实验的设置完全相同。</p>`) + `</div>`;
    const dash = s => s === "随机" ? "dashed" : ["solid", "dotted", [10, 3, 2, 3], [2, 2]][T.pick.filter(p => p !== "随机").indexOf(s) % 4];
    const get = (x, s) => x.r.curves.find(a => a.strategy === s && a.semi === "无");
    const mk = f => L.flatMap((x, i) => T.pick.map(s => { const a = get(x, s), d = a && f(x, a); return d && {name: `${x.c.name}｜${stratName(s)}`, type: "line", showSymbol: false, data: d, itemStyle: {color: RUN[i]}, lineStyle: {type: dash(s), width: 2.1}, emphasis: {focus: "series"}}; }).filter(Boolean));
    const nodes = L.flatMap(x => x.r.nodes), ax = () => axis("标注数", {type: "value", min: Math.min(...nodes), max: Math.max(...nodes)});
    chart("k1", {tooltip: tip, xAxis: ax(), yAxis: yaxis(L[0].r.metric), series: mk((x, a) => a.n.map((n, j) => [n, a.mean[j]]))}, "比较实验");
    const g = mk((x, a) => { if (a.strategy === "随机") return null; const b = x.r.curves.find(c => c.strategy === "随机" && c.semi === "无" && c.scene === a.scene && c.start === a.start); return b && a.n.map((n, j) => [n, b.mean[j] == null ? null : +((a.mean[j] - b.mean[j]) * (x.r.higher ? 1 : -1)).toFixed(4)]); });
    chart("k2", {tooltip: tip, xAxis: ax(), yAxis: yaxis("比随机好"), series: g.map((s, i) => i ? s : {...s, markLine: {silent: true, symbol: "none", label: {show: false}, data: [{yAxis: 0}], lineStyle: {color: "#999", type: "dashed"}}}),
      ...(g.length ? {} : {title: {text: "请在上面至少选一种随机以外的策略", left: "center", top: "middle", textStyle: {fontSize: 13, color: "#888"}}})}, "比较实验");
    $$("[data-ps]").forEach(b => b.onclick = () => { const s = b.dataset.ps, y = scrollY; T.pick = T.pick.includes(s) ? T.pick.filter(p => p !== s) : [...T.pick, s]; paint(); scrollTo(0, y); });
    $("#only").onchange = e => { const y = scrollY; T.diff = e.target.checked; paint(); scrollTo(0, y); };
  };
  paint();
}

/* 组合的平行坐标 */
function parallelPlot(id, rows, onPick) {
  const uniq = k => [...new Set(rows.map(r => r[k]))], dims = [["scene", "查询场景"], ["strategy", "采样策略"], ["start", "起始选样"], ["semi", "半监督"]].filter(([k]) => uniq(k).length > 1);
  const vals = rows.map(r => r.at), lo = Math.min(...vals), hi = Math.max(...vals), reach = rows.some(r => r.reach);
  const num = [[r => r.at, R.metric, {min: +(lo - (hi - lo) * .04).toFixed(3), max: +(hi + (hi - lo) * .04).toFixed(3)}], ...(reach ? [[r => r.reach ?? R.nodes.at(-1) + C.batch, "达标所需标注数", {inverse: true, nameLocation: "start", max: R.nodes.at(-1) + C.batch, min: R.nodes[0], axisLabel: {formatter: v => v > R.nodes.at(-1) ? "未达到" : v}}]] : [])];
  const c = chart(id, {legend: {show: false}, tooltip: {formatter: p => { const r = rows[p.dataIndex]; return `${esc(fullName(r))}<br>${R.metric} <b>${fmt(r.at)}</b>，${r.reach ? `标注 ${r.reach} 个达标` : "未达标"}`; }},
    parallel: {left: 90, right: 70, top: 46, bottom: 24, axisExpandable: false, parallelAxisDefault: {nameLocation: "end", nameGap: 16, nameTextStyle: {color: "#333", fontWeight: 600}, axisLine: {lineStyle: {color: "#9aa5b1"}}, axisLabel: {color: "#333"}, areaSelectStyle: {width: 22, color: "rgba(198,146,20,.18)", borderColor: "#c69214"}}},
    parallelAxis: [...dims.map(([k, n], i) => ({dim: i, name: n, type: "category", data: uniq(k).map(x => k === "strategy" ? stratName(x) : x)})), ...num.map(([, n, o], i) => ({dim: dims.length + i, name: n, type: "value", ...o}))],
    visualMap: {show: false, dimension: dims.length, min: lo, max: hi, inRange: {color: R.higher ? ["#c3cdd6", "#8fb6d1", "#1f5f8b"] : ["#1f5f8b", "#8fb6d1", "#c3cdd6"]}},
    series: [{type: "parallel", smooth: .25, lineStyle: {width: 2, opacity: .8}, inactiveOpacity: .06, emphasis: {lineStyle: {width: 4}}, data: rows.map(r => [...dims.map(([k]) => k === "strategy" ? stratName(r[k]) : r[k]), ...num.map(([f]) => f(r))])}]}, "组合比较");
  c.on("axisareaselected", () => { const s = c.getModel().getSeriesByIndex(0), on = s.getRawIndicesByActiveState("active"); onPick(on.length && on.length < rows.length ? on.map(i => rows[i]) : s.getRawIndicesByActiveState("inactive").length ? [] : null); });
  return c;
}
