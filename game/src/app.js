// BotArena UI — five screens driven by the real duel engine (engine.js):
// Arena live duel, Replay from seed, Leaderboard season, Version
// comparison, Developer page (registerBot builder + duel-log export/import).
import {
  BOTS, botById, registerBot, runDuel, roundRobinLeaderboard, compareVersions,
  exportDuelLogJson, importDuelLogJson, counterfactualWinningBid, analyseDuelLog,
  START_CAPACITY, SEAT_PRIORITY,
} from "./engine.js";

const $ = (sel) => document.querySelector(sel);
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const botOptionsHtml = (sel) => BOTS.map((b) =>
  `<option value="${b.id}"${b.id === sel ? " selected" : ""}>${escapeHtml(b.name)}</option>`).join("");

const params = new URLSearchParams(location.search);
// URL parameters are untrusted input: clamp every one to a value the
// screens can actually render (a bad screen/step/playing/bot used to
// blank the app or strand the step counter outside 0-30).
const SCREENS = ["arena", "replay", "leaderboard", "compare", "developer"];
const clampStep = (v) => Math.max(0, Math.min(30, Math.trunc(Number(v)) || 0));
const clampPlaying = (v) => (Number(v) === 2 ? 2 : 1);
const knownBotId = (id, fallback) => (BOTS.some((b) => b.id === id) ? id : fallback);
const cleanSeed = (v) => String(v || "arena-42").slice(0, 32) || "arena-42";
const state = {
  screen: SCREENS.includes(params.get("screen")) ? params.get("screen") : "arena",
  botA: knownBotId(params.get("a"), "taktik2"),
  botB: knownBotId(params.get("b"), "ev"),
  seed: cleanSeed(params.get("seed")),
  step: params.has("step") ? clampStep(params.get("step"))
    : (params.get("screen") === "replay" ? 17 : 0),
  playing: clampPlaying(params.get("playing")),
  timer: null,
  importedLog: null,
};
// Header counts follow the real field: registering a custom bot grows
// the season (n bots -> n*(n-1)/2 pairs x 2 seat orders x 3 seeds).
function updateHeaderCounts() {
  const n = BOTS.length, duels = (n * (n - 1) / 2) * 2 * 3;
  const el = $("#counts");
  if (el) el.textContent = `${n} bots · ${duels}-duel season · Elo · counterfactuals`;
}

function showScreen(name) {
  state.screen = SCREENS.includes(name) ? name : "arena";
  name = state.screen;
  state.step = clampStep(state.step);
  state.playing = clampPlaying(state.playing);
  document.querySelectorAll("#tabs button").forEach((b) =>
    b.classList.toggle("on", b.dataset.screen === name));
  document.querySelectorAll(".screen").forEach((s) =>
    s.classList.toggle("on", s.id === "screen-" + name));
  ({ arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard,
     compare: renderCompare, developer: renderDeveloper })[name]();
}
document.querySelectorAll("#tabs button").forEach((b) =>
  b.addEventListener("click", () => {
    // Opening Replay from the tab lands mid-duel; scrubbing its slider
    // to 0 afterwards stays at 0 (renderReplay no longer forces 17).
    if (b.dataset.screen === "replay" && state.step === 0) state.step = 17;
    showScreen(b.dataset.screen);
  }));

function seedHashHtml(log, verified) {
  return `<div class="seedhash">
    <div><small>SEED</small><b>${escapeHtml(log.seed)}</b></div>
    <div><small>DUEL-LOG HASH${verified ? " ✓ RECOMPUTED" : ""}</small><b>#${log.hash}</b></div>
    <div><small>SEAT PRIORITY</small><b style="font-size:25px">${SEAT_PRIORITY}</b></div>
  </div>`;
}

function botCard(bot, seat, score, cap, bid, isWinner) {
  return `<div class="botcard${isWinner ? " win" : ""}">
    <div style="color:${bot.color};font-weight:900;letter-spacing:2px;font-size:13px">SEAT ${seat}${seat === "A" ? " · tie priority" : ""}</div>
    <h2 style="color:${bot.color}">${escapeHtml(bot.name)}</h2>
    <div class="blurb">${escapeHtml(bot.blurb)}</div>
    <div><span class="bigscore">${score}</span> <b>points</b></div>
    <div class="bid">${bid === null || bid === undefined ? "— pass —" : "bid " + bid}${isWinner ? " 🏆" : ""}</div>
    <div class="capbar" role="img" aria-label="capacity ${cap} of ${START_CAPACITY} left"><div class="capfill" style="width:${(cap / START_CAPACITY) * 100}%;background:${bot.color}"></div></div>
    <div style="margin-top:4px;font-weight:800">capacity ${cap} / ${START_CAPACITY} · ${Math.round((cap / START_CAPACITY) * 100)}% left</div>
  </div>`;
}

// 60-order audit strip: both playings, cell = order size, colour = winner.
function orderStripHtml(log, playing, step) {
  const rowsFor = (p) => log.rows.filter((r) => r.playing === p);
  const line = (p) => `<div class="strip"><div class="lab">P${p}</div>` + rowsFor(p).map((r) => {
    const winnerBot = r.winner ? botById((p === 1) === (r.winner === "A") ? log.botA : log.botB) : null;
    const revealed = p < playing || (p === playing && r.index <= step);
    const cur = p === playing && r.index === step;
    return `<div class="cell${revealed ? "" : " future"}${cur ? " cur" : ""}"
      style="${revealed && winnerBot ? `background:${winnerBot.color}` : ""}"
      title="P${p} #${r.index} size ${r.size} ceiling ${r.ceiling}">${r.size}</div>`;
  }).join("") + "</div>";
  return line(1) + line(2);
}

function duelView(log, playing, step, verified) {
  playing = clampPlaying(playing);
  const rows = log.rows.filter((r) => r.playing === playing);
  const shown = clampStep(step);
  const cur = shown > 0 ? rows[shown - 1] : null;
  const next = shown < 30 ? rows[shown] : null;
  const seatA = botById(playing === 1 ? log.botA : log.botB);
  const seatB = botById(playing === 1 ? log.botB : log.botA);
  const scoreA = cur ? cur.scoreA : 0, scoreB = cur ? cur.scoreB : 0;
  const capA = cur ? cur.capA : START_CAPACITY, capB = cur ? cur.capB : START_CAPACITY;
  const order = cur || next;
  // Duel total so far, by bot identity across both playings.
  const doneA = playing === 2 ? log.playing1.scoreA : 0;
  const doneB = playing === 2 ? log.playing1.scoreB : 0;
  const totalBotA = doneA + (playing === 1 ? scoreA : scoreB);
  const totalBotB = doneB + (playing === 1 ? scoreB : scoreA);
  const an = analyseDuelLog(log);
  let why, counterfactual = "";
  if (shown === 30 && playing === 2) {
    why = `DUEL TOTAL ${escapeHtml(botById(log.botA).name)} ${log.totalA} — ${log.totalB} ${escapeHtml(botById(log.botB).name)}`
      + (log.winner ? ` · 🏆 ${escapeHtml(botById(log.winner).name)} wins` : " · draw");
  } else if (shown === 30) {
    why = `Playing 1 done: ${escapeHtml(seatA.name)} ${scoreA} — ${scoreB} ${escapeHtml(seatB.name)} · now seats swap`;
  } else {
    why = cur ? escapeHtml(cur.reason) + (cur.winner ? ` · +${cur.earned} pts` : "") : "Press ▶ Play or Step →";
  }
  if (cur) {
    const cfA = counterfactualWinningBid(cur, "A");
    const cfB = counterfactualWinningBid(cur, "B");
    counterfactual = `Counterfactual highest winning bid: ${escapeHtml(seatA.name)} ${cfA ?? "none"} · `
      + `${escapeHtml(seatB.name)} ${cfB ?? "none"}`
      + (cur.winner ? ` · profit left on table ${Math.max(0, (cur.winner === "A" ? cfA : cfB) - (cur.winner === "A" ? cur.bidA : cur.bidB))}` : "")
      + ` · full-duel left on table ${an.leftOnTable} · ${an.nobody}/60 orders to nobody · ${an.ties} tie${an.ties === 1 ? "" : "s"}`;
  }
  return `${seedHashHtml(log, verified)}
  <div class="versus">
    ${botCard(seatA, "A", scoreA, capA, cur ? cur.bidA : undefined, cur && cur.winner === "A")}
    <div class="ordercard">
      <div class="num">PLAYING ${playing} / 2 · ORDER ${order ? order.index : 30} / 30</div>
      <div class="size">📦 × ${order ? order.size : "—"}</div>
      <div class="ceil">ceiling ${order ? order.ceiling : "—"} pts</div>
      <div>cost ${order ? order.cost : "—"} pts (3/unit) · ${order && order.ceiling > order.cost
        ? `valid bid: ${order.cost + 1}–${order.ceiling}` : "no valid bid (ceiling ≤ cost)"}</div>
      <div style="margin-top:9px;font-size:19px;font-weight:800">Duel total so far:<br>
        ${escapeHtml(botById(log.botA).name)} ${totalBotA} — ${totalBotB} ${escapeHtml(botById(log.botB).name)}</div>
    </div>
    ${botCard(seatB, "B", scoreB, capB, cur ? cur.bidB : undefined, cur && cur.winner === "B")}
  </div>
  <div class="why">${why}</div>
  <div class="counterfactual">${counterfactual}</div>
  ${orderStripHtml(log, playing, shown)}
  <table><tr><th>#</th><th>Size</th><th>Ceiling</th><th>${escapeHtml(seatA.name)} bid</th><th>${escapeHtml(seatB.name)} bid</th>
  <th>Winner</th><th>+pts</th><th>Score</th><th>Why</th></tr>
  ${rows.slice(Math.max(0, shown - 4), shown).map((r) => `<tr${r === cur ? ' class="cur"' : ""}>
    <td>${r.index}</td><td>${r.size}</td><td>${r.ceiling}</td><td>${r.bidA ?? "pass"}</td><td>${r.bidB ?? "pass"}</td>
    <td>${r.winner ? escapeHtml((r.winner === "A" ? seatA : seatB).name) : "nobody"}</td><td>${r.earned}</td>
    <td>${r.scoreA}–${r.scoreB}</td><td style="text-align:left">${escapeHtml(r.reason)}</td></tr>`).join("")}
  </table>`;
}

function controlsHtml(prefix) {
  return `<label>Bot A<select id="${prefix}-a">${botOptionsHtml(state.botA)}</select></label>
    <label>Bot B<select id="${prefix}-b">${botOptionsHtml(state.botB)}</select></label>
    <label>Seed<input id="${prefix}-seed" value="${escapeHtml(state.seed)}" size="12" maxlength="32"></label>
    <button class="btn" id="${prefix}-load">Load duel</button>`;
}
function wireControls(prefix, rerender) {
  $("#" + prefix + "-load").addEventListener("click", () => {
    state.botA = knownBotId($("#" + prefix + "-a").value, "taktik2");
    state.botB = knownBotId($("#" + prefix + "-b").value, "ev");
    state.seed = cleanSeed($("#" + prefix + "-seed").value);
    state.step = 0; state.playing = 1; rerender();
  });
}
function downloadLog(log) {
  const blob = new Blob([exportDuelLogJson(log)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-duel-${log.seed}-${log.hash}.json`;
  a.click(); URL.revokeObjectURL(a.href);
}
function importLogText(text) {
  state.importedLog = importDuelLogJson(text); // verifies hash + full progression
  state.seed = state.importedLog.seed;
  state.botA = state.importedLog.botA; state.botB = state.importedLog.botB;
  state.step = 17; state.playing = 1;
  showScreen("replay");
}
// Clean import button: the native file input (with its truncated filename)
// stays hidden behind a labelled button; errors are shown, never thrown.
const fileButton = (id, label) =>
  `<label class="btn filebtn">${label}<input type="file" id="${id}" accept=".json,application/json" hidden></label>`;
function wireImport(id, msgId) {
  $("#" + id).addEventListener("change", async (e) => {
    if (!e.target.files[0]) return;
    try { importLogText(await e.target.files[0].text()); }
    catch (err) { const m = $("#" + msgId); if (m) m.textContent = "✗ " + err.message; }
  });
}

function renderArena() {
  const log = runDuel(state.seed, state.botA, state.botB);
  $("#screen-arena").innerHTML = `<div class="controls">${controlsHtml("arena")}
      <button class="btn" id="arena-back">⏮ Back</button>
      <button class="btn" id="arena-play">${state.timer ? "⏸ Pause" : "▶ Play"}</button>
      <button class="btn" id="arena-step">Step →</button>
      <button class="btn" id="arena-swap">⇄ Playing ${state.playing === 1 ? 2 : 1}</button>
      <button class="btn" id="arena-export">⬇ Export JSON</button>
    </div>` + duelView(log, state.playing, state.step, false);
  wireControls("arena", renderArena);
  const advance = () => {
    state.step = clampStep(state.step); state.playing = clampPlaying(state.playing);
    if (state.step < 30) state.step++;
    else if (state.playing === 1) { state.playing = 2; state.step = 0; }
    else { clearInterval(state.timer); state.timer = null; }
    renderArena();
  };
  $("#arena-step").addEventListener("click", advance);
  $("#arena-back").addEventListener("click", () => {
    state.step = clampStep(state.step); state.playing = clampPlaying(state.playing);
    if (state.step > 0) state.step--;
    else if (state.playing === 2) { state.playing = 1; state.step = 30; }
    renderArena();
  });
  $("#arena-play").addEventListener("click", () => {
    if (state.timer) { clearInterval(state.timer); state.timer = null; renderArena(); }
    else { state.timer = setInterval(advance, 650); renderArena(); }
  });
  $("#arena-swap").addEventListener("click", () => {
    state.playing = state.playing === 1 ? 2 : 1; renderArena();
  });
  $("#arena-export").addEventListener("click", () => downloadLog(log));
}

function renderReplay() {
  const log = state.importedLog || runDuel(state.seed, state.botA, state.botB);
  const step = clampStep(state.step); // 0 is a real position: before order 1
  const an = analyseDuelLog(log);
  const nameA = escapeHtml(botById(log.botA).name), nameB = escapeHtml(botById(log.botB).name);
  // Replay-only summary: the finished duel at a glance, hash verified.
  const summary = `<div class="replaysummary">
    <span>⏪ <b>Finished duel replay</b> — final ${nameA} <b>${log.totalA}</b> : <b>${log.totalB}</b> ${nameB}
    ${log.winner ? `· 🏆 ${escapeHtml(botById(log.winner).name)} wins` : "· draw"}
    · P1 ${log.playing1.scoreA}–${log.playing1.scoreB} · P2 swapped ${log.playing2.scoreA}–${log.playing2.scoreB}
    · ✓ hash recomputed · ${an.nobody}/60 to nobody · ${an.ties} tie${an.ties === 1 ? "" : "s"} · ${an.leftOnTable} pts left on table</span>
    <span id="replay-msg" class="neg"></span></div>`;
  $("#screen-replay").innerHTML = `<div class="controls">${controlsHtml("replay")}
      <label>Playing<select id="replay-playing">
        <option value="1"${state.playing === 1 ? " selected" : ""}>1 as picked</option>
        <option value="2"${state.playing === 2 ? " selected" : ""}>2 swapped</option></select></label>
      <label>Order <b id="replay-step-label">${step}</b>/30
        <input type="range" id="replay-step" min="0" max="30" value="${step}" style="width:210px"></label>
      <button class="btn" id="replay-prev">← Prev</button>
      <button class="btn" id="replay-next">Next →</button>
      ${fileButton("replay-import", "⬆ Import log JSON")}
    </div>` + summary
    + duelView(log, state.playing, step, true);
  wireControls("replay", () => { state.importedLog = null; renderReplay(); });
  $("#replay-step").addEventListener("input", (e) => { state.step = clampStep(e.target.value); renderReplay(); });
  $("#replay-playing").addEventListener("change", (e) => { state.playing = clampPlaying(e.target.value); renderReplay(); });
  $("#replay-prev").addEventListener("click", () => { state.step = Math.max(0, step - 1); renderReplay(); });
  $("#replay-next").addEventListener("click", () => { state.step = Math.min(30, step + 1); renderReplay(); });
  wireImport("replay-import", "replay-msg");
}

function renderLeaderboard() {
  const seasonSeed = state.seasonSeed || "league";
  const rows = roundRobinLeaderboard(seasonSeed, 3);
  const champ = rows[0];
  $("#screen-leaderboard").innerHTML = `<div class="panel">
    <h3>🏆 Leaderboard — ${BOTS.length} bots · ${rows.duels}-duel season, every pair in both seat orders × ${rows.seedsPerPair} seeds</h3>
    <div class="controls"><label>Season seed<input id="lb-seed" value="${escapeHtml(seasonSeed)}" size="12"></label>
      <button class="btn" id="lb-rerun">↻ Re-run season</button>
      <span style="font-size:13px">Ranked by league points (3/win, 1/draw) · Elo K=24 alongside · efficiency = pts/capacity · seat edge = Seat A − B avg.</span></div>
    <table><tr><th>#</th><th>Bot</th><th>Strategy</th><th>Played</th><th>W</th><th>D</th><th>L</th>
    <th>League pts</th><th>Elo</th><th>Avg score</th><th>Efficiency</th><th>Seat edge</th></tr>
    ${rows.map((r, i) => `<tr${i === 0 ? ' class="cur"' : ""}><td>${i + 1}</td>
      <td style="color:${r.bot.color};font-weight:900;font-size:16px;white-space:nowrap">${escapeHtml(r.bot.name)}</td>
      <td style="text-align:left;font-size:12.5px">${escapeHtml(r.bot.blurb)}</td><td>${r.played}</td><td>${r.wins}</td>
      <td>${r.draws}</td><td>${r.losses}</td><td style="font-size:18px;font-weight:900">${r.points}</td>
      <td><b>${Math.round(r.elo)}</b></td><td>${r.avgScore.toFixed(1)}</td>
      <td>${r.efficiency.toFixed(2)}</td><td class="${r.seatEdge >= 0 ? "pos" : "neg"}">${(r.seatEdge >= 0 ? "+" : "") + (Math.abs(r.seatEdge) < 0.05 ? "0.0" : r.seatEdge.toFixed(1))}</td></tr>`).join("")}
    </table>
    <div style="display:flex;gap:18px;align-items:center;margin-top:8px;font-size:14px">
      <div style="flex:1.2"><b>Champion ${escapeHtml(champ.bot.name)} — season profit by order-size band:</b>
      ${[1, 2, 3, 4, 5].map((sz) => `<span class="chip">📦${sz}: ${champ.sizeBandProfit[sz]}</span>`).join("")}</div>
      <div style="flex:1">Capacity is scarce: 24 units vs ~90 demand per playing. Efficiency shows who converts capacity into points.</div>
    </div></div>`;
  $("#lb-rerun").addEventListener("click", () => {
    state.seasonSeed = $("#lb-seed").value.trim() || "league"; renderLeaderboard();
  });
}

function renderCompare() {
  const opponents = ["sprint", "marge", "ev"];
  const seeds = Array.from({ length: 8 }, (_, i) => "cmp-" + (i + 1));
  const versionX = state.versionX || "taktik", versionY = state.versionY || "taktik2";
  const nameX = escapeHtml(botById(versionX).name), nameY = escapeHtml(botById(versionY).name);
  const runs = compareVersions(versionX, versionY, opponents, seeds);
  const sum = (k) => runs.reduce((a, r) => a + r[k], 0);
  const changedTotal = runs.reduce((a, r) => a + r.changed.length, 0);
  const log = runDuel(state.seed, state.botA, state.botB);
  $("#screen-compare").innerHTML = `<div class="panel">
    <h3>🔀 Version comparison — ${nameX} (X) vs ${nameY} (Y)</h3>
    <div class="controls"><label>Version X<select id="cmp-x">${botOptionsHtml(versionX)}</select></label>
      <label>Version Y<select id="cmp-y">${botOptionsHtml(versionY)}</select></label>
      <span style="font-size:14px">Same three opponents (${opponents.map((o) => escapeHtml(botById(o).name)).join(", ")}), same ${seeds.length} seeds (${seeds.join(", ")}),
      identical order sequences — ${runs.length} duels, ${runs.length * 60} orders. Only the bot version changes.</span></div>
    <div class="seedhash">
      <div><small>${nameX.toUpperCase()} TOTAL</small><b>${sum("scoreX")}</b></div>
      <div><small>${nameY.toUpperCase()} TOTAL</small><b>${sum("scoreY")}</b></div>
      <div><small>DIFFERENCE</small><b class="${sum("scoreY") >= sum("scoreX") ? "pos" : "neg"}">${sum("scoreY") - sum("scoreX") >= 0 ? "+" : ""}${sum("scoreY") - sum("scoreX")}</b></div>
      <div><small>ORDERS CHANGED</small><b>${changedTotal}</b></div>
    </div>
    <table><tr><th>Opponent</th><th>${nameX} total</th><th>${nameY} total</th><th>Δ</th><th>Per-seed Δ (${nameY}−${nameX})</th>
    <th>Changed orders (both playings, sample)</th></tr>
    ${opponents.map((opp) => {
      const rr = runs.filter((r) => r.opponent === opp);
      const sx = rr.reduce((a, r) => a + r.scoreX, 0), sy = rr.reduce((a, r) => a + r.scoreY, 0);
      const changed = rr.flatMap((r) => r.changed);
      const sample = [...changed.filter((c) => c.playing === 1).slice(0, 4),
        ...changed.filter((c) => c.playing === 2).slice(0, 4)];
      return `<tr><td style="font-weight:800;white-space:nowrap">${escapeHtml(botById(opp).name)}</td>
        <td>${sx}</td><td>${sy}</td>
        <td class="${sy >= sx ? "pos" : "neg"}">${sy - sx >= 0 ? "+" : ""}${sy - sx}</td>
        <td>${rr.map((r) => `<span class="chip ${r.scoreY >= r.scoreX ? "pos" : "neg"}">${r.scoreY - r.scoreX >= 0 ? "+" : ""}${r.scoreY - r.scoreX}</span>`).join("")}</td>
        <td style="text-align:left;font-size:12.5px">${changed.length} changed · ${sample.map((c) =>
          `P${c.playing} #${c.index} (📦${c.size}, ceil ${c.ceiling})`).join(" · ")}</td></tr>`;
    }).join("")}
    </table>
    <div style="display:flex;gap:18px;margin-top:9px;font-size:14px">
      <div style="flex:1"><b>Opponents scored</b> ${sum("oppVsX")} against ${nameX} → ${sum("oppVsY")} against ${nameY}
      (${sum("oppVsY") - sum("oppVsX") >= 0 ? "+" : ""}${sum("oppVsY") - sum("oppVsX")}).</div>
      <div style="flex:1"><b>Changed orders by size band:</b>
      ${[1,2,3,4,5].map((sz) => `<span class="chip">📦${sz}: ${runs.flatMap((r) => r.changed).filter((c) => c.size === sz).length}</span>`).join("")}</div>
    </div>
    <details style="margin-top:8px;font-size:13px"><summary style="cursor:pointer;font-weight:800">
      Full list: all ${changedTotal} orders where the result changed (both playings, every seed)</summary>
      <div style="max-height:150px;overflow:auto;margin-top:6px;line-height:1.7">
      ${runs.map((r) => `<b>${escapeHtml(botById(r.opponent).name)} · ${escapeHtml(r.seed)}</b> (${r.changed.length}): `
        + r.changed.map((c) => `P${c.playing} #${c.index} (📦${c.size}, ceil ${c.ceiling})`).join(" · ")).join("<br>")}
      </div></details>
    <div class="devstrip"><span>🛠 <b>Developer:</b> <code>registerBot({ id, name, bid(state) → bid | null })</code>
      in <code>game/src/engine.js</code> — or build one on the Developer screen, no code edit needed.
      <span id="cmp-msg" class="neg"></span></span>
      <button class="btn" id="cmp-export">⬇ Export duel log JSON</button>
      ${fileButton("cmp-import", "⬆ Import log JSON")}
    </div></div>`;
  $("#cmp-x").addEventListener("change", (e) => { state.versionX = e.target.value; renderCompare(); });
  $("#cmp-y").addEventListener("change", (e) => { state.versionY = e.target.value; renderCompare(); });
  $("#cmp-export").addEventListener("click", () => downloadLog(log));
  wireImport("cmp-import", "cmp-msg");
}

function renderDeveloper() {
  const log = runDuel(state.seed, state.botA, state.botB);
  $("#screen-developer").innerHTML = `<div class="panel">
    <h3>🛠 Developer — the bot interface</h3>
    <p>A bot is a JavaScript function that receives the visible state and returns an integer bid, or
    <code>null</code> to pass. The engine re-validates every bid (above cost, at/below ceiling, enough capacity).</p>
    <pre>// game/src/engine.js — registerBot({ id, name, bid })
import { registerBot } from "./engine.js";
registerBot({ id: "my-bot", name: "My Bot",
  bid(state) { // state: { order:{index,size,ceiling,cost}, capacityLeft,
    // opponentCapacityLeft, ordersLeft, score, opponentScore, seat,
    // random } — random() is seeded: stochastic bots stay deterministic,
    // and no bot ever sees the duel seed or future orders.
    if (state.capacityLeft &lt; state.order.size) return null; // pass
    return state.order.cost + 2; // sealed bid, lowest valid wins
  } });</pre>
    <p style="margin-top:8px">Built-in bots (${BOTS.length}): ${BOTS.map((b) =>
      `<b style="color:${b.color}">${escapeHtml(b.name)}</b>`).join(" · ")}</p></div>
    <div class="panel"><h3>Build a bot without editing code</h3>
    <div class="controls">
      <label>Name<input id="dev-name" value="My Bot" size="12"></label>
      <label>Bid share %<input id="dev-share" type="number" value="55" min="1" max="100" style="width:70px"></label>
      <label>Min margin/unit<input id="dev-mpu" type="number" value="2" min="0" step="0.5" style="width:70px"></label>
      <button class="btn" id="dev-register">Register bot → Arena</button>
      <span id="dev-msg" style="font-weight:800"></span>
    </div></div>
    <div class="panel"><h3>Duel log export / import (JSON, hash-verified)</h3>
    ${seedHashHtml(log, false)}
    <div class="controls">
      <button class="btn" id="dev-export">⬇ Export this duel log</button>
      ${fileButton("dev-import", "⬆ Import a duel log JSON")}
    </div>
    <textarea id="dev-json" rows="5" style="width:100%" placeholder="…or paste a duel-log JSON here"></textarea>
    <div class="controls" style="margin-top:8px">
      <button class="btn" id="dev-import-text">Import pasted log → open in Replay</button>
    </div></div>`;
  $("#dev-export").addEventListener("click", () => downloadLog(log));
  $("#dev-register").addEventListener("click", () => {
    try {
      const name = $("#dev-name").value.trim() || "My Bot";
      const share = Math.max(1, Math.min(100, Number($("#dev-share").value) || 55)) / 100;
      const minMpu = Math.max(0, Number($("#dev-mpu").value) || 0);
      const id = "custom-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      registerBot({ id, name, blurb: `Custom: ${Math.round(share * 100)}% share, ≥${minMpu}/unit.`,
        bid(s) {
          const span = s.order.ceiling - s.order.cost;
          if (span <= 0 || s.capacityLeft < s.order.size) return null;
          if (s.opponentCapacityLeft < s.order.size) return s.order.ceiling;
          if (span / s.order.size < minMpu) return null;
          return s.order.cost + Math.max(1, Math.ceil(span * share));
        } });
      state.botA = id; state.step = 0; state.playing = 1;
      updateHeaderCounts();
      showScreen("arena");
    } catch (err) { $("#dev-msg").textContent = "✗ " + err.message; }
  });
  const doImport = (text) => {
    try { importLogText(text); } catch (err) { $("#dev-msg").textContent = "✗ " + err.message; }
  };
  $("#dev-import").addEventListener("change", async (e) => {
    if (e.target.files[0]) doImport(await e.target.files[0].text());
  });
  $("#dev-import-text").addEventListener("click", () => doImport($("#dev-json").value));
}

updateHeaderCounts();
showScreen(state.screen);
