// BotArena UI — five screens driven by the real duel engine (engine.js):
// Arena live duel, Replay from seed, Leaderboard round-robin,
// Version comparison, Developer page with duel-log export/import.
import {
  BOTS, botById, runDuel, roundRobinLeaderboard, compareVersions,
  exportDuelLogJson, importDuelLogJson, START_CAPACITY, SEAT_PRIORITY,
} from "./engine.js";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const botOptions = (sel) => BOTS.map((b) =>
  `<option value="${b.id}"${b.id === sel ? " selected" : ""}>${esc(b.name)}</option>`).join("");

const params = new URLSearchParams(location.search);
const state = {
  screen: params.get("screen") || "arena",
  botA: params.get("a") || "taktik2",
  botB: params.get("b") || "sprint",
  seed: params.get("seed") || "arena-42",
  step: Number(params.get("step") || 0), // orders revealed in current playing view
  playing: Number(params.get("playing") || 1),
  timer: null,
  importedLog: null,
};

function showScreen(name) {
  state.screen = name;
  document.querySelectorAll("#tabs button").forEach((b) =>
    b.classList.toggle("on", b.dataset.screen === name));
  document.querySelectorAll(".screen").forEach((s) =>
    s.classList.toggle("on", s.id === "screen-" + name));
  ({ arena: renderArena, replay: renderReplay, leaderboard: renderLeaderboard,
     compare: renderCompare, developer: renderDeveloper })[name]();
}
document.querySelectorAll("#tabs button").forEach((b) =>
  b.addEventListener("click", () => showScreen(b.dataset.screen)));

function seedHashHtml(log) {
  return `<div class="seedhash">
    <div><small>SEED</small><b>${esc(log.seed)}</b></div>
    <div><small>DUEL-LOG HASH</small><b>#${log.hash}</b></div>
    <div><small>SEAT PRIORITY</small><b style="font-size:30px;padding-top:10px">${SEAT_PRIORITY}</b></div>
  </div>`;
}

function botCard(bot, seat, score, cap, bid, isWinner) {
  return `<div class="botcard${isWinner ? " win" : ""}">
    <div style="color:${bot.color};font-weight:900;letter-spacing:2px">SEAT ${seat}${seat === "A" ? " · tie priority" : ""}</div>
    <h2 style="color:${bot.color}">${esc(bot.name)}</h2>
    <div class="blurb">${esc(bot.blurb)}</div>
    <div class="bigscore">${score}</div><div>points</div>
    <div class="bid">${bid === null || bid === undefined ? "— pass —" : "bid " + bid}${isWinner ? " 🏆" : ""}</div>
    <div class="capbar"><div class="capfill" style="width:${(cap / START_CAPACITY) * 100}%;background:${bot.color}"></div></div>
    <div style="margin-top:6px;font-weight:800">capacity ${cap} / ${START_CAPACITY}</div>
  </div>`;
}

function duelView(log, playing, step) {
  const rows = log.rows.filter((r) => r.playing === playing);
  const shown = Math.max(0, Math.min(30, step));
  const cur = shown > 0 ? rows[shown - 1] : null;
  const next = shown < 30 ? rows[shown] : null;
  const seatA = botById(playing === 1 ? log.botA : log.botB);
  const seatB = botById(playing === 1 ? log.botB : log.botA);
  const scoreA = cur ? cur.scoreA : 0, scoreB = cur ? cur.scoreB : 0;
  const capA = cur ? cur.capA : START_CAPACITY, capB = cur ? cur.capB : START_CAPACITY;
  const order = cur || next;
  const totalLine = shown === 30
    ? `<div class="why">Playing ${playing} done: ${esc(seatA.name)} ${scoreA} — ${scoreB} ${esc(seatB.name)}`
      + (playing === 2 ? ` · DUEL TOTAL ${esc(botById(log.botA).name)} ${log.totalA} — ${log.totalB} ${esc(botById(log.botB).name)}`
        + (log.winner ? ` · 🏆 ${esc(botById(log.winner).name)} wins` : " · draw") : " · now seats swap")
      + `</div>`
    : `<div class="why">${cur ? esc(cur.reason) + (cur.winner ? ` · +${cur.earned} pts` : "") : "Press ▶ Play or Step →"}</div>`;
  return `${seedHashHtml(log)}
  <div class="versus">
    ${botCard(seatA, "A", scoreA, capA, cur ? cur.bidA : undefined, cur && cur.winner === "A")}
    <div class="ordercard">
      <div class="num">PLAYING ${playing} / 2 · ORDER ${order ? order.index : 30} / 30</div>
      <div class="size">📦 × ${order ? order.size : "—"}</div>
      <div>capacity units</div>
      <div class="ceil">ceiling ${order ? order.ceiling : "—"} pts</div>
      <div>cost ${order ? order.cost : "—"} pts (3/unit) · valid bid: ${order ? order.cost + 1 : "—"}–${order ? order.ceiling : "—"}</div>
      <div style="margin-top:12px;font-size:20px;font-weight:800">Duel total so far:<br>
        ${esc(botById(log.botA).name)} vs ${esc(botById(log.botB).name)}</div>
    </div>
    ${botCard(seatB, "B", scoreB, capB, cur ? cur.bidB : undefined, cur && cur.winner === "B")}
  </div>
  ${totalLine}
  <table><tr><th>#</th><th>Size</th><th>Ceiling</th><th>${esc(seatA.name)} bid</th><th>${esc(seatB.name)} bid</th>
  <th>Winner</th><th>+pts</th><th>Score</th><th>Why</th></tr>
  ${rows.slice(Math.max(0, shown - 6), shown).map((r) => `<tr${r === cur ? ' class="cur"' : ""}>
    <td>${r.index}</td><td>${r.size}</td><td>${r.ceiling}</td><td>${r.bidA ?? "pass"}</td><td>${r.bidB ?? "pass"}</td>
    <td>${r.winner ? esc((r.winner === "A" ? seatA : seatB).name) : "nobody"}</td><td>${r.earned}</td>
    <td>${r.scoreA}–${r.scoreB}</td><td style="text-align:left">${esc(r.reason)}</td></tr>`).join("")}
  </table>`;
}

function controlsHtml(prefix) {
  return `<div class="controls">
    <label>Bot A<select id="${prefix}-a">${botOptions(state.botA)}</select></label>
    <label>Bot B<select id="${prefix}-b">${botOptions(state.botB)}</select></label>
    <label>Seed<input id="${prefix}-seed" value="${esc(state.seed)}" size="14"></label>
    <button class="btn" id="${prefix}-load">Load duel</button>
  </div>`;
}
function wireControls(prefix, rerender) {
  $("#" + prefix + "-load").addEventListener("click", () => {
    state.botA = $("#" + prefix + "-a").value;
    state.botB = $("#" + prefix + "-b").value;
    state.seed = $("#" + prefix + "-seed").value || "arena-42";
    state.step = 0; state.playing = 1; rerender();
  });
}

function renderArena() {
  const log = runDuel(state.seed, state.botA, state.botB);
  $("#screen-arena").innerHTML = controlsHtml("arena") + `
    <div class="controls">
      <button class="btn" id="arena-back">⏮ Back</button>
      <button class="btn" id="arena-play">${state.timer ? "⏸ Pause" : "▶ Play"}</button>
      <button class="btn" id="arena-step">Step →</button>
      <button class="btn" id="arena-swap">⇄ Playing ${state.playing === 1 ? 2 : 1} (seats swapped)</button>
      <button class="btn" id="arena-export">⬇ Export duel log JSON</button>
    </div>` + duelView(log, state.playing, state.step);
  wireControls("arena", renderArena);
  const advance = () => {
    if (state.step < 30) state.step++;
    else if (state.playing === 1) { state.playing = 2; state.step = 0; }
    else { clearInterval(state.timer); state.timer = null; }
    renderArena();
  };
  $("#arena-step").addEventListener("click", advance);
  $("#arena-back").addEventListener("click", () => {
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

function downloadLog(log) {
  const blob = new Blob([exportDuelLogJson(log)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `botarena-duel-${log.seed}-${log.hash}.json`;
  a.click(); URL.revokeObjectURL(a.href);
}

function renderReplay() {
  const log = state.importedLog || runDuel(state.seed, state.botA, state.botB);
  const step = state.step || 17;
  $("#screen-replay").innerHTML = controlsHtml("replay") + `
    <div class="controls">
      <label>Playing<select id="replay-playing">
        <option value="1"${state.playing === 1 ? " selected" : ""}>1 — seats as picked</option>
        <option value="2"${state.playing === 2 ? " selected" : ""}>2 — seats swapped</option></select></label>
      <label>Replay step: order <span id="replay-step-label">${step}</span> / 30
        <input type="range" id="replay-step" min="0" max="30" value="${step}"></label>
      <button class="btn" id="replay-prev">← Prev order</button>
      <button class="btn" id="replay-next">Next order →</button>
    </div>
    <p style="font-size:18px;margin-bottom:8px">Same seed + same bots = exactly the same duel log.
    Verify it: the hash below is recomputed from the log itself.</p>`
    + duelView(log, state.playing, step);
  wireControls("replay", () => { state.importedLog = null; renderReplay(); });
  $("#replay-step").addEventListener("input", (e) => { state.step = Number(e.target.value); renderReplay(); });
  $("#replay-playing").addEventListener("change", (e) => { state.playing = Number(e.target.value); renderReplay(); });
  $("#replay-prev").addEventListener("click", () => { state.step = Math.max(0, step - 1); renderReplay(); });
  $("#replay-next").addEventListener("click", () => { state.step = Math.min(30, step + 1); renderReplay(); });
}

function renderLeaderboard() {
  const rows = roundRobinLeaderboard("league-1");
  $("#screen-leaderboard").innerHTML = `<div class="panel">
    <h3>🏆 Leaderboard — round-robin, every pair in both seat orders</h3>
    <p style="margin-bottom:12px">League seed <b>league-1</b> · 3 pts per win, 1 per draw · each duel = 30 orders played twice, seats swapped.</p>
    <table><tr><th>#</th><th>Bot</th><th>Strategy</th><th>Played</th><th>W</th><th>D</th><th>L</th>
    <th>League pts</th><th>Avg score / duel</th></tr>
    ${rows.map((r, i) => `<tr${i === 0 ? ' class="cur"' : ""}><td>${i + 1}</td>
      <td style="color:${r.bot.color};font-weight:900;font-size:20px">${esc(r.bot.name)}</td>
      <td style="text-align:left">${esc(r.bot.blurb)}</td><td>${r.played}</td><td>${r.wins}</td>
      <td>${r.draws}</td><td>${r.losses}</td><td style="font-size:22px;font-weight:900">${r.points}</td>
      <td>${r.avgScore.toFixed(1)}</td></tr>`).join("")}
    </table></div>`;
}

function renderCompare() {
  const opponents = ["sprint", "marge", "zufall"];
  const seeds = ["cmp-1", "cmp-2", "cmp-3"];
  const runs = compareVersions("taktik", "taktik2", opponents, seeds);
  const sum = (k) => runs.reduce((a, r) => a + r[k], 0);
  const changedTotal = runs.reduce((a, r) => a + r.changed.length, 0);
  $("#screen-compare").innerHTML = `<div class="panel">
    <h3>🔀 Version comparison — Taktik v1 (X) vs Taktik v2 (Y)</h3>
    <p style="margin-bottom:12px">Same three opponents, same seeds (${seeds.join(", ")}), identical order sequences.
    Only the bot version changes.</p>
    <div class="seedhash">
      <div><small>TAKTIK V1 TOTAL</small><b>${sum("scoreX")}</b></div>
      <div><small>TAKTIK V2 TOTAL</small><b>${sum("scoreY")}</b></div>
      <div><small>DIFFERENCE</small><b class="${sum("scoreY") >= sum("scoreX") ? "pos" : "neg"}">${sum("scoreY") - sum("scoreX") >= 0 ? "+" : ""}${sum("scoreY") - sum("scoreX")}</b></div>
      <div><small>ORDERS CHANGED</small><b>${changedTotal}</b></div>
    </div>
    <table><tr><th>Opponent</th><th>Seed</th><th>v1 score</th><th>v2 score</th><th>Δ</th>
    <th>Orders where the result changed</th></tr>
    ${runs.map((r) => `<tr><td style="font-weight:800">${esc(botById(r.opponent).name)}</td><td>${r.seed}</td>
      <td>${r.scoreX}</td><td>${r.scoreY}</td>
      <td class="${r.scoreY >= r.scoreX ? "pos" : "neg"}">${r.scoreY - r.scoreX >= 0 ? "+" : ""}${r.scoreY - r.scoreX}</td>
      <td style="text-align:left">${r.changed.slice(0, 8).map((c) =>
        `P${c.playing} #${c.index} (📦${c.size}, ceil ${c.ceiling})`).join(" · ") || "none"}
        ${r.changed.length > 8 ? ` · +${r.changed.length - 8} more` : ""}</td></tr>`).join("")}
    </table></div>`;
}

function renderDeveloper() {
  const log = runDuel(state.seed, state.botA, state.botB);
  $("#screen-developer").innerHTML = `<div class="panel">
    <h3>🛠 Developer — the bot interface</h3>
    <p>A bot is a JavaScript function that receives the visible state and returns an integer bid, or
    <code>null</code> to pass. The engine re-validates every bid (above cost, at/below ceiling, enough capacity).</p>
    <pre>// game/src/engine.js — registerBot({ id, name, bid })
import { registerBot } from "./engine.js";

registerBot({
  id: "my-bot", name: "My Bot",
  bid(state) {
    // state: { order:{index,size,ceiling,cost}, capacityLeft,
    //   opponentCapacityLeft, ordersLeft, score, opponentScore, seat, seed }
    if (state.capacityLeft &lt; state.order.size) return null; // pass
    return state.order.cost + 2; // sealed bid, lowest valid wins
  },
});</pre>
    <p style="margin-top:10px">Built-in bots: ${BOTS.map((b) =>
      `<b style="color:${b.color}">${esc(b.name)}</b>`).join(" · ")}. Add yours in
      <code>game/src/engine.js</code> (BOTS list or registerBot) and it joins the Arena,
      Leaderboard and Comparison automatically.</p></div>
    <div class="panel"><h3>Duel log export / import (JSON)</h3>
    ${seedHashHtml(log)}
    <div class="controls">
      <button class="btn" id="dev-export">⬇ Export this duel log</button>
      <label>Import a duel log<input type="file" id="dev-import" accept=".json,application/json"></label>
    </div>
    <textarea id="dev-json" rows="7" style="width:100%" placeholder="…or paste a duel-log JSON here"></textarea>
    <div class="controls" style="margin-top:10px">
      <button class="btn" id="dev-import-text">Import pasted log → open in Replay</button>
      <span id="dev-msg" style="font-weight:800"></span>
    </div></div>`;
  $("#dev-export").addEventListener("click", () => downloadLog(log));
  const doImport = (text) => {
    try {
      state.importedLog = importDuelLogJson(text);
      state.seed = state.importedLog.seed;
      state.botA = state.importedLog.botA; state.botB = state.importedLog.botB;
      state.step = 17; state.playing = 1;
      showScreen("replay");
    } catch (err) { $("#dev-msg").textContent = "✗ " + err.message; }
  };
  $("#dev-import").addEventListener("change", async (e) => {
    if (e.target.files[0]) doImport(await e.target.files[0].text());
  });
  $("#dev-import-text").addEventListener("click", () => doImport($("#dev-json").value));
}

showScreen(state.screen);
