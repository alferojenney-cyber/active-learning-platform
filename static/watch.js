const TITLE = document.title;
const W = {on: new Set(), fin: [], seq: 0};
try { W.on = new Set(JSON.parse(localStorage.getItem("watch") || "[]")); } catch { }

function follow(id) { W.on.add(id); watch(); }
function seen(id) {
  if (!W.fin.some(r => r.id === id)) return;
  W.fin = W.fin.filter(r => r.id !== id);
  paintBusy();
}
function askNotice() {
  try { if (window.Notification && Notification.permission === "default") Notification.requestPermission(); } catch { }
}
async function watch() {
  clearTimeout(W.t);
  const my = ++W.seq;
  let rs;
  try { rs = await send("/api/runs"); } catch {
    if (my === W.seq && W.on.size) W.t = setTimeout(watch, 5000);
    return;
  }
  if (my !== W.seq) return;
  W.run = rs.filter(r => r.state === "运行中");
  for (const id of [...W.on]) {
    const r = rs.find(x => x.id === id);
    if (r && r.state === "运行中") continue;
    W.on.delete(id);
    if (r && r.state !== "已停止") finished(r);
  }
  W.run.forEach(r => W.on.add(r.id));
  try { localStorage.setItem("watch", JSON.stringify([...W.on])); } catch { }
  paintBusy();
  if (W.run.length) W.t = setTimeout(watch, 2500);
}
function finished(r) {
  const good = r.state === "完成", here = location.hash === "#run/" + r.id, text = good ? `“${r.name}”跑完了` : `“${r.name}”没有跑完，计算出错`;
  if (!here) W.fin = [...W.fin.filter(x => x.id !== r.id), r];
  toast(text, good ? "success" : "danger", here ? "" : "#run/" + r.id);
  if (!document.hidden) return;
  W.flag = good ? "跑完了" : "出错了";
  try {
    if (!window.Notification || Notification.permission !== "granted") return;
    const n = new Notification(good ? "实验跑完了" : "实验出错了", {body: r.name});
    n.onclick = () => { focus(); location.hash = "#run/" + r.id; n.close(); };
  } catch { }
}
function paintBusy() {
  const run = W.run || [], done = run.reduce((t, r) => t + r.done, 0), all = run.reduce((t, r) => t + r.total, 0), pct = all ? Math.floor(100 * done / all) : 0;
  const one = run.length === 1 ? run[0] : null;
  $("#busy").innerHTML = (run.length ? `<a class="job" href="${one ? "#run/" + one.id : "#runs"}" ><span class="ring" style="--p:${pct}"></span><span class="jt">${one ? `正在跑：${esc(one.name)}` : `${run.length} 个实验正在跑`}</span><b>${pct}%</b></a>` : "")
    + W.fin.slice(-1).map(r => `<a class="job ${r.state === "完成" ? "ok" : "bad"}" href="#run/${r.id}" title="${esc(r.name)}"><i class="ti ${r.state === "完成" ? "ti-circle-check" : "ti-alert-triangle"}"></i><span class="jt">${esc(r.name)}</span><b>${r.state === "完成" ? "跑完了" : "出错了"}</b></a>`).join("");
  if ($("#jobcard")) jobCard(true);
  document.title = (W.flag ? `【${W.flag}】` : run.length ? `${pct}% ` : "") + TITLE;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && W.flag) { W.flag = ""; paintBusy(); } });
document.getElementById("busy").onmouseenter = () => jobCard(true);
document.getElementById("busy").onmouseleave = () => jobCard(false);
