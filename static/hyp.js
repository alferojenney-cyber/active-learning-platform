const HYP = {
  ask: ["主动学习好于随机", "样本越多，优势越大", "最好的组合", "半监督有帮助"],
  cls: {支持: "ok", 部分支持: "part", 未得到支持: "no", 结果不一致: "part"},
  tips: {支持: "全部方法都显著更好", 部分支持: "一部分方法显著更好，没有方法显著变差", 未得到支持: "没有方法显著更好", 结果不一致: "有的显著更好，有的显著变差"},
  more: [["curve", "学习曲线"], ["size", "样本池与产地数"], ["combo", "组合比较"], ["semi", "半监督曲线"]]};
const space = t => String(t).replace(/([\u4e00-\u9fa5])([0-9A-Za-z])/g, "$1 $2").replace(/([0-9A-Za-z])([\u4e00-\u9fa5])/g, "$1 $2");
const tone = (d, p) => p != null && p < .05 ? (d > 0 ? "#1f5f8b" : "#c4574d") : "#8fb6d1";

function hypName(rows) {
  const on = [1, 2, 3].filter(i => new Set(rows.map(r => r[i])).size > 1);
  return r => [r[0], ...on.map(i => i === 2 ? r[i] + "起始" : i === 3 ? (r[i] === "无" ? "不加半监督" : r[i]) : r[i])].join("｜");
}
const hypHigh = n => 118 + n * 40;
const plus = v => { const t = v.toFixed(3); return +t === 0 ? "0.000" : (v > 0 ? "+" : "") + t; };
const thin = () => innerWidth < 760;
const side = names => ({type: "category", inverse: true, triggerEvent: true, data: names, axisTick: {show: false}, axisLine: {show: false}, axisLabel: {color: "#333", fontSize: thin() ? 12 : 15, ...(thin() ? {width: 128, overflow: "break", lineHeight: 15, formatter: v => v.replaceAll("｜", "\n")} : {})}});
const under = (name, o = {}) => ({type: "value", name, nameLocation: "middle", nameGap: 34, nameTextStyle: {color: "#333"}, axisLabel: {color: "#333"}, splitLine: {lineStyle: {color: "#f0f2f5"}}, ...o});
const keyBar = `<div class="legendbar"><span><i style="background:#1f5f8b"></i>显著更好</span><span><i style="background:#8fb6d1"></i>不显著</span><span><i style="background:#c4574d"></i>显著更差</span></div>`;

const pickRow = (names, rows) => p => armOf(rows[p.componentType === "yAxis" ? names.indexOf(p.value) : p.dataIndex]);
function gainBars(id, names, vals, ps, axisName, file, rows) {
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), pad = (hi - lo || 1) * (thin() ? .5 : .24);
  chart(id, {pick: pickRow(names, rows), grid: {left: 8, right: 24, top: 34, bottom: 46, containLabel: true},
    tooltip: {trigger: "axis", axisPointer: {type: "shadow"}, confine: true, formatter: a => { const i = a[0].dataIndex; return `${esc(names[i])}<br>${esc(axisName)} <b>${plus(vals[i])}</b><br>校正后 p 值 ${pval(ps[i])}`; }},
    xAxis: under(axisName, {min: lo < 0 ? +(lo - pad).toFixed(3) : 0, max: +(hi + pad).toFixed(3), axisLabel: {color: "#333", hideOverlap: true, showMinLabel: lo >= 0, showMaxLabel: false, formatter: v => +v.toFixed(3)}}), yAxis: side(names),
    series: [{type: "bar", barMaxWidth: 24, markLine: {silent: true, symbol: "none", label: {show: false}, lineStyle: {color: "#6b7785", type: "solid", width: 1}, data: [{xAxis: 0}]},
      data: vals.map((v, i) => ({value: v, itemStyle: {color: tone(v, ps[i]), borderRadius: v < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0]}, label: {show: true, position: v < 0 ? "left" : "right", fontSize: 15, color: "#333", formatter: plus(v)}}))}]}, file);
}

function needDots(id, names, from, to, fromName, toName, file, rows) {
  const last = R.nodes.at(-1), ok = v => typeof v === "number", at = v => ok(v) ? v : null, show = v => ok(v) ? v + " 个" : "未达到";
  const dot = (name, xs, color, z) => ({name, type: "scatter", symbolSize: 14, z, itemStyle: {color, borderColor: "#fff", borderWidth: 1.5}, data: xs.map((v, i) => [at(v), i])});
  const gap = from.map((v, i) => ok(v) && ok(to[i]) ? [Math.min(v, to[i]), Math.abs(v - to[i])] : [0, 0]);
  chart(id, {pick: pickRow(names, rows), grid: {left: 8, right: 92, top: 34, bottom: 46, containLabel: true}, legendAlways: true,
    tooltip: {trigger: "axis", axisPointer: {type: "shadow"}, confine: true, formatter: a => { const i = a[0].dataIndex; return `${esc(names[i])}<br>${toName} <b>${show(to[i])}</b><br>${fromName} <b>${show(from[i])}</b>`; }},
    xAxis: under("达到目标所需的标注数", {min: 0, max: last}), yAxis: side(names),
    series: [{type: "bar", stack: "g", silent: true, barWidth: 5, itemStyle: {color: "transparent"}, data: gap.map(g => g[0])},
      {type: "bar", stack: "g", silent: true, barWidth: 5, data: gap.map((g, i) => ({value: g[1], itemStyle: {color: to[i] <= from[i] ? "#b9d2e4" : "#ecc3bf"}}))},
      dot(fromName, from, "#8b929c", 3), dot(toName, to, "#1f5f8b", 4),
      {type: "scatter", symbolSize: 1, silent: true, itemStyle: {color: "transparent"}, data: to.map((v, i) => ({value: [last, i], label: {show: true, position: "right", distance: 10, fontSize: 15, color: ok(v) && ok(from[i]) && v > from[i] ? "#b3372f" : "#333", formatter: !ok(v) ? "未达到" : !ok(from[i]) ? fromName === "随机" ? "随机未达到" : "不加未达到" : v === from[i] ? "相同" : v < from[i] ? `少 ${from[i] - v} 个` : `多 ${v - from[i]} 个`}}))}]}, file);
}

function hypPlots(i, h) {
  const t = h.tables, idOf = n => OPT.strategies.find(s => s.name === n)?.id;
  if (i === 0) {
    const r = t[0].rows, n = r.map(hypName(r));
    gainBars("h1a", n, r.map(x => x[6]), r.map(x => x[7]), `标注 ${R.n} 个时${M()}比随机好`, "假设1 比随机好多少", r);
    needDots("h1b", n, r.map(x => x[11]), r.map(x => x[10]), "随机", "主动学习", "假设1 达到目标所需标注数", r);
    twin("h1a", "h1b");
  }
  if (i === 1) {
    const r = t[0].rows, n = r.map(hypName(r)), k = t[0].cols.length - 7, xs = t[0].cols.slice(4, 4 + k).map(([c]) => c.match(/\d+/)[0]);
    const scenes = [...new Set(r.map(x => x[1]))];
    chart("h2a", {pick: p => armOf(r[p.seriesIndex]), tooltip: tip, xAxis: axis("样本池大小", {type: "category", data: xs}), yAxis: yaxis(M() + "比随机好"),
      series: r.map((x, j) => ({name: n[j], type: "line", symbolSize: 8, emphasis: {focus: "series"}, data: x.slice(4, 4 + k), itemStyle: {color: colorOf(idOf(x[0]))}, lineStyle: {type: scenes.indexOf(x[1]) ? "dashed" : "solid"}}))}, "假设2 样本规模").setOption({legend: {itemWidth: 36}});
    gainBars("h2b", n, r.map(x => x[4 + k]), r.map(x => x[6 + k]), `样本池从 ${xs[0]} 个增加到 ${xs.at(-1)} 个，优势的变化`, "假设2 优势的变化", r);
  }
  if (i === 2) {
    const b = t.find(x => x.name.includes("排名")), all = b.rows, top = all.slice(0, 10), name = hypName(all), k = b.cols.length - 6;
    const xs = b.cols.slice(6).map(([c]) => space(c.slice(0, c.indexOf("时"))).replace("、", "\n")), data = [];
    for (let c = 0; c < k; c++) {
      const order = all.map(r => r[6 + c]).sort((p, q) => R.higher ? q - p : p - q);
      top.forEach((r, y) => { const at = order.indexOf(r[6 + c]); data.push({value: [c, y, at + 1, r[6 + c]], label: {show: true, fontSize: 16, color: at < all.length * .25 ? "#fff" : "#222", fontWeight: at ? 400 : 700, formatter: fmt(r[6 + c])}}); });
    }
    chart("h3a", {pick: p => armOf(p.componentType === "yAxis" ? top[top.findIndex(r => p.value.startsWith(name(r) + "（平均"))] : top[p.value[1]]), grid: {left: 8, right: 8, top: 34, bottom: 8, containLabel: true}, tooltip: {confine: true, formatter: p => `${esc(name(top[p.value[1]]))}<br>${xs[p.value[0]].replace("\n", "，")}<br>${M()} <b>${fmt(p.value[3])}</b>，第 ${p.value[2]} 名`},
      xAxis: {type: "category", data: xs, axisTick: {show: false}, axisLine: {show: false}, axisLabel: {interval: 0, color: "#333", lineHeight: 21}}, yAxis: side(top.map(r => `${name(r)}（平均第 ${r[4].toFixed(1)} 名）`)),
      visualMap: {show: false, dimension: 2, min: 1, max: all.length, inRange: {color: ["#1f5f8b", "#9cc3dc", "#f3f7fa"]}},
      series: [{type: "heatmap", itemStyle: {borderColor: "#fff", borderWidth: 2, borderRadius: 4}, emphasis: {itemStyle: {borderColor: "#c69214", borderWidth: 2}}, data}]}, "假设3 组合排名");
  }
  if (i === 3) {
    const r = t[0].rows, n = r.map(hypName(r));
    gainBars("h4a", n, r.map(x => x[4]), r.map(x => x[6]), `标注 ${R.n} 个时${M()}比不加半监督好`, "假设4 比不加半监督好多少", r);
    needDots("h4b", n, r.map(x => x[7]), r.map(x => x[8]), "不加半监督", "加半监督", "假设4 达到目标所需标注数", r);
    twin("h4a", "h4b");
  }
}

function viewHyp(v) {
  V.open ??= [];
  const H = R.hyp, sure = (rows, d, p) => rows.filter(r => r[p] != null && r[p] < .05 && r[d] > 0).length, worse = (rows, d, p) => { const n = rows.filter(r => r[p] != null && r[p] < .05 && r[d] < 0).length; return n ? `，${n} 种显著更差` : ""; };
  const brief = (h, i) => {
    if (!h.tables.length) return "新建实验时没有设置";
    if (h.state === "重复次数不够") return `只重复了 ${R.repeats} 次，至少要 ${R.need} 次`;
    const r = h.tables[0].rows, k = h.tables[0].cols.length;
    if (i === 0) return `${sure(r, 6, 7)} / ${r.length} 种方法显著更好${worse(r, 6, 7)}`;
    if (i === 1) return `${r.filter(x => x[k - 3] > 0).length} / ${r.length} 种优势变大，${sure(r, k - 3, k - 1)} 种显著${worse(r, k - 3, k - 1).replace("更差", "变小")}`;
    if (i === 2) { const x = h.tables.find(t => t.name.includes("排名")).rows[0]; return `${x[0]}，${x[1]}${x[3] === "无" ? "" : "，" + x[3]}`; }
    return `${sure(r, 4, 6)} / ${r.length} 种显著更好${worse(r, 4, 6)}，${r.filter(x => typeof x[7] === "number" && typeof x[8] === "number" && x[8] < x[7]).length} 种少标注`;
  };
  const badge = h => `<span class="verdict ${HYP.cls[h.state] || ""}" title="${HYP.tips[h.state] || ""}">${h.state}</span>`;
  const two = (a, b, n) => `<div class="row g-3"><div class="col-lg-6"><div class="chart" style="height:${hypHigh(n)}px" id="${a}"></div></div><div class="col-lg-6"><div class="chart" style="height:${hypHigh(n) + 28}px" id="${b}"></div></div></div>`;
  const plots = (h, i) => {
    const n = h.tables[0].rows.length;
    if (i === 0) return two("h1a", "h1b", n) + keyBar;
    if (i === 1) return `<div class="row g-3"><div class="col-lg-6"><div class="chart" style="height:${Math.max(480, hypHigh(n))}px" id="h2a"></div></div><div class="col-lg-6"><div class="chart" style="height:${Math.max(480, hypHigh(n))}px" id="h2b"></div></div></div>` + keyBar;
    if (i === 2) return `<h3 class="tt">平均名次最好的 ${Math.min(10, h.tables.find(t => t.name.includes("排名")).rows.length)} 种组合的${M()}<span class="tag">颜色越深，在这一列的名次越靠前</span></h3><div class="wide"><div class="chart" style="height:${96 + Math.min(10, h.tables.find(t => t.name.includes("排名")).rows.length) * 44}px" id="h3a"></div></div>`;
    return two("h4a", "h4b", n) + keyBar;
  };
  const grid = t => table(t.cols.map(([name, k], c) => ({t: esc(space(name)), n: k !== "s", u: k === "s" && c > 0 && !t.name.includes("各设置"), f: r => CELL[k](r[c]), v: r => k === "i" && typeof r[c] === "string" ? null : r[c]})), t.rows);
  v.innerHTML = `<div class="sumup">${H.map((h, i) => `<button data-jump="${i}"><span class="no">假设 ${i + 1}</span><b>${HYP.ask[i]}</b>${badge(h)}<span class="br">${esc(brief(h, i))}</span></button>`).join("")}</div>`
    + H.map((h, i) => `<section class="hyp" id="hyp${i}"><h2 class="sec">${esc(h.title)}${badge(h)}</h2><p>${esc(h.text)}</p>` + (h.tables.length ? plots(h, i)
      + `<div class="acts"><button class="btn" data-fold="${i}" aria-expanded="${V.open.includes(i)}"><i class="ti ti-table"></i><span>${V.open.includes(i) ? "收起" : "查看"}数据表</span></button><button class="btn" data-go="${HYP.more[i][0]}"><i class="ti ti-arrow-right"></i>${HYP.more[i][1]}</button></div>
      <div class="fold" id="fold${i}" ${V.open.includes(i) ? "" : "hidden"}>${h.tables.map(t => (h.tables.length > 1 ? `<h3 class="tt">${esc(t.name.slice(4))}</h3>` : "") + grid(t)).join("")}</div>` : "") + `</section>`).join("");
  H.forEach((h, i) => h.tables.length && hypPlots(i, h));
  $$("[data-go]").forEach(a => a.onclick = () => { V.tab = a.dataset.go; draw(); $("#tabs").scrollIntoView({block: "start"}); });
  $$("[data-jump]").forEach(a => a.onclick = () => $("#hyp" + a.dataset.jump).scrollIntoView({behavior: "smooth", block: "start"}));
  $$("[data-fold]").forEach(b => b.onclick = () => {
    const i = +b.dataset.fold, on = !V.open.includes(i);
    V.open = on ? [...V.open, i] : V.open.filter(x => x !== i);
    $("#fold" + i).hidden = !on; b.setAttribute("aria-expanded", on); $("span", b).textContent = (on ? "收起" : "查看") + "数据表";
    saveView();
  });
}
