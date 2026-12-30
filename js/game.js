// Conduit Planisphere: spin the sky, match the target, dodge the surges.
// Each level: fog time (s), surge period (s), look-alike decoys, aim tolerance (rad)
const LEVELS = [
  { time: 60, surge: 9, twins: 0, tol: 0.12 },
  { time: 50, surge: 8, twins: 1, tol: 0.11 },
  { time: 45, surge: 7, twins: 2, tol: 0.10 },
  { time: 38, surge: 6, twins: 3, tol: 0.09 },
  { time: 32, surge: 5, twins: 4, tol: 0.08 }
];
const SECTORS = 6, STEP = Math.PI * 2 / SECTORS, TOP = -Math.PI / 2, WINDOW = 0.5;
const $ = id => document.getElementById(id);
const wheel = $("wheel").getContext("2d"), card = $("card").getContext("2d");
const held = { left: false, right: false, brake: false };
const STORE_KEYS = { muted: "cp_muted", best: "cp_best_score", trench: "cp_trench" };
const storeGet = (k, fallback = null) => { try { const v = localStorage.getItem(k); return v === null ? fallback : v; } catch (_) { return fallback; } };
const storeSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (_) {} };
const storeDel = k => { try { localStorage.removeItem(k); } catch (_) {} };
const clampLevel = n => Math.max(0, Math.min(LEVELS.length - 1, Number(n) || 0));
let level = clampLevel(storeGet(STORE_KEYS.trench, 0)), score = 0, bestScore = Number(storeGet(STORE_KEYS.best, 0)) || 0, S, running = false, paused = false, next = start, last = 0, drag = null, portalAnim = 0;
let runStats = { dodged: 0, mistakes: 0, cleared: 0 };
let audioCtx = null, muted = storeGet(STORE_KEYS.muted) === "true";

function updateMuteUI() {
  const btn = $("mute");
  btn.setAttribute("aria-pressed", String(muted));
  btn.innerHTML = `${muted ? "Sound: Off" : "Sound: On"} <kbd class="key">M</kbd>`;
  btn.setAttribute("aria-label", muted ? "Unmute sound effects" : "Mute sound effects");
}
function toggleHelp() {
  const panel = $("help-panel");
  const show = panel.hidden;
  panel.hidden = !show;
  $("help-btn").setAttribute("aria-expanded", String(show));
}
function toggleMute() {
  muted = !muted;
  storeSet(STORE_KEYS.muted, muted);
  updateMuteUI();
  if (!muted) sfx("safe");
}

function sfx(type) {
  if (muted) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    const tone = (freq, endFreq, dur, wave, gainPeak, delay = 0) => {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, now + delay);
      if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + delay + dur);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.linearRampToValueAtTime(gainPeak, now + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now + delay); osc.stop(now + delay + dur + 0.02);
    };
    if (type === "start") { tone(330, 440, 0.14, "sine", 0.06); tone(495, 660, 0.18, "triangle", 0.04, 0.06); }
    else if (type === "warn") tone(520, 480, 0.09, "triangle", 0.045);
    else if (type === "safe") tone(587, 784, 0.16, "sine", 0.05);
    else if (type === "stop") tone(220, 180, 0.08, "triangle", 0.04);
    else if (type === "damage") { tone(160, 92, 0.22, "sawtooth", 0.06); tone(120, 75, 0.24, "square", 0.03, 0.04); }
    else if (type === "win") { tone(440, 440, 0.14, "sine", 0.06); tone(554, 554, 0.14, "sine", 0.06, 0.09); tone(659, 880, 0.26, "triangle", 0.065, 0.18); }
    else if (type === "lose") { tone(310, 220, 0.2, "triangle", 0.06); tone(210, 120, 0.34, "sawtooth", 0.045, 0.15); }
  } catch (_) {}
}

const rand = (a, b) => a + Math.random() * (b - a);
const point = (angle, r, c) => [c + Math.cos(angle) * r, c + Math.sin(angle) * r];

function shape() {                       // five well-spaced stars
  const stars = [];
  while (stars.length < 5) {
    const s = { a: rand(-0.38, 0.38), r: rand(80, 210) };
    const [x, y] = point(TOP + s.a, s.r, 0);
    if (stars.every(o => Math.hypot(x - point(TOP + o.a, o.r, 0)[0], y - point(TOP + o.a, o.r, 0)[1]) > 32)) stars.push(s);
  }
  return stars.sort((p, q) => p.a - q.a);
}
function twin(stars) {                   // copy with one star clearly moved
  const copy = stars.map(s => ({ ...s }));
  const s = copy[Math.random() * 5 | 0];
  s.r += s.r > 145 ? -45 : 45;
  return copy;
}
function setStatus(state, label) {
  const el = $("status-badge");
  el.dataset.state = state;
  el.textContent = label;
}
function updateProgress(clearedAll = false) {
  const bar = $("progress");
  if (!bar.children.length) {
    LEVELS.forEach((_, i) => {
      const seg = document.createElement("span");
      seg.className = "seg";
      seg.title = `Trench ${i + 1}`;
      bar.appendChild(seg);
    });
  }
  bar.setAttribute("aria-valuemax", String(LEVELS.length));
  bar.setAttribute("aria-valuenow", String(level + 1));
  [...bar.children].forEach((seg, i) => {
    seg.classList.toggle("done", clearedAll || i < level);
    seg.classList.toggle("current", !clearedAll && i === level);
  });
}
let pendingConfirm = null, wasPausedBeforeConfirm = false;
function askConfirm(message, onConfirm) {
  wasPausedBeforeConfirm = paused;
  if (running && !paused) { paused = true; updatePauseUI(); }
  pendingConfirm = onConfirm;
  $("confirm-text").textContent = message;
  $("confirm-bar").hidden = false;
  $("confirm-no").focus();
}
function closeConfirm(accepted) {
  const fn = pendingConfirm;
  pendingConfirm = null;
  $("confirm-bar").hidden = true;
  if (accepted && fn) { fn(); return; }
  if (running && !wasPausedBeforeConfirm) { paused = false; updatePauseUI(); }
}
function requestRestart() {
  if (!running) return;
  askConfirm(`Restart Trench ${level + 1}?`, () => { start(); say(`Trench ${level + 1} restarted.`); });
}
function requestResetProgress() {
  askConfirm("Clear saved trench progress, best score, and sound preference?", () => {
    Object.values(STORE_KEYS).forEach(storeDel);
    level = 0; score = 0; bestScore = 0; muted = false;
    runStats = { dodged: 0, mistakes: 0, cleared: 0 };
    updateMuteUI(); updateScoreUI(); updateProgress(false);
    if (running) { start(); } else { $("go").textContent = "Start"; setStatus("ready", "Ready"); }
    say("Saved progress cleared.");
  });
}
function updatePauseUI() {
  const btn = $("pause");
  btn.disabled = !running;
  $("restart").disabled = !running;
  btn.setAttribute("aria-pressed", String(paused));
  btn.innerHTML = `${paused ? "Resume" : "Pause"} <kbd class="key">P</kbd>`;
  btn.setAttribute("aria-label", paused ? "Resume game" : "Pause game");
}
function togglePause() {
  if (!running) return;
  paused = !paused;
  if (paused) {
    setHeld("left", false); setHeld("right", false); setHeld("brake", false);
    drag = null; canvas.classList.remove("dragging");
    setStatus("paused", "Paused");
    say("Game paused. Press P or Resume to continue.", "warn");
  } else {
    setStatus(S.surge < 1.5 ? "surge" : "active", S.surge < 1.5 ? "Surge" : "Active");
    say("Game resumed.", "info");
  }
  updatePauseUI();
}
function triggerAnim(el, cls, ms) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  if (ms) setTimeout(() => el.classList.remove(cls), ms);
}
function start() {
  const L = LEVELS[level], target = shape();
  const sky = [target];
  for (let i = 1; i < SECTORS; i++) sky.push(i <= L.twins ? twin(target) : shape());
  sky.sort(() => Math.random() - 0.5);
  const goal = sky.indexOf(target);
  // start with the target on the far side of the wheel
  S = { L, target, sky, goal, rot: Math.PI - goal * STEP, v: 0, time: L.time, charge: 3, surge: L.surge, flash: 0, warned: false };
  running = true; paused = false; portalAnim = 0;
  $("play").classList.remove("portal-open");
  triggerAnim($("play"), "trench-enter", 360);
  updatePauseUI();
  updateProgress(false);
  storeSet(STORE_KEYS.trench, level);
  setStatus("active", "Active");
  sfx("start");
  say("Find the target and centre it in the window.");
}
function say(text, tone = "info") {
  const el = $("msg");
  el.textContent = text;
  el.dataset.tone = tone;
}
function error() {                       // angle between target and window centre
  const a = S.goal * STEP + S.rot;
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
}
function damage(text) {
  S.charge--; S.flash = 0.4; runStats.mistakes++; sfx("damage");
  const left = S.charge > 0 ? ` (${S.charge} charge${S.charge === 1 ? "" : "s"} left.)` : "";
  say(`${text}${left}`, "error");
  if (S.charge <= 0) end(false, "Your relay charge is gone.");
}
function open() {
  if (!running || paused) return;
  if (Math.abs(S.v) > 0.25) { sfx("stop"); say("Stop the wheel with S or Brake before opening the portal.", "warn"); }
  else if (error() <= S.L.tol) end(true, "The sky portal is open.");
  else damage("Wrong alignment — one charge lost.");
}
function updateScoreUI() {
  $("sc").textContent = `Score ${score}`;
  $("best").textContent = `Best ${bestScore}`;
}
function end(won, text) {
  running = false; paused = false;
  updatePauseUI();
  updateProgress(won && level === LEVELS.length - 1);
  setStatus(won ? "cleared" : "lost", won ? "Cleared" : "Lost");
  sfx(won ? "win" : "lose");
  const final = won && level === LEVELS.length - 1;
  let detail = text;
  if (won) {
    portalAnim = 1;
    $("play").classList.add("portal-open");
    runStats.cleared++;
    const gained = (level + 1) * 100 + Math.ceil(Math.max(0, S.time)) * 5 + S.charge * 50;
    score += gained;
    const isRecord = score > bestScore;
    if (isRecord) { bestScore = score; storeSet(STORE_KEYS.best, bestScore); }
    storeSet(STORE_KEYS.trench, final ? 0 : level + 1);
    updateScoreUI();
    detail = `${text} +${gained} pts (Total: ${score}${isRecord ? " · New Best!" : ""}).`;
    if (final) {
      $("ox").innerHTML = `${isRecord ? '<span class="record-pill">New Best Score</span>' : ""}<p>Every sky portal is aligned and open. Conduit Planisphere complete!</p><div class="summary-grid"><div class="summary-card"><span class="val">${score}</span><span class="lbl">Final Score</span></div><div class="summary-card"><span class="val">${bestScore}</span><span class="lbl">Best Score</span></div><div class="summary-card"><span class="val">${runStats.cleared}/${LEVELS.length}</span><span class="lbl">Trenches Cleared</span></div><div class="summary-card"><span class="val">${runStats.dodged}</span><span class="lbl">Surges Dodged</span></div><div class="summary-card"><span class="val">${runStats.mistakes}</span><span class="lbl">Charges Lost</span></div><div class="summary-card"><span class="val">${S.charge}/3</span><span class="lbl">Final Charge</span></div></div>`;
    } else {
      $("ox").textContent = detail;
    }
  } else {
    $("ox").textContent = detail;
  }
  $("ot").textContent = won ? (final ? "All portals open" : "Portal open") : "Portal lost";
  $("go").textContent = won ? (final ? "Play again" : "Next trench") : "Retry trench";
  next = () => {
    if (won) {
      level = final ? 0 : level + 1;
      if (final) { score = 0; runStats = { dodged: 0, mistakes: 0, cleared: 0 }; updateScoreUI(); }
    }
    start();
  };
  $("over").hidden = false;
}
function update(dt) {
  const dir = held.right - held.left;
  if (drag === null) {
    S.v += dir * 4 * dt;
    S.v *= Math.exp(-(held.brake ? 12 : 1.6) * dt);
    S.v = Math.max(-2.5, Math.min(2.5, S.v));
    if (!dir && Math.abs(S.v) < 0.05) S.v = 0;
    S.rot += S.v * dt;
  }
  S.time -= dt; S.surge -= dt; S.flash = Math.max(0, S.flash - dt);
  if (S.surge < 1.5 && !S.warned) { S.warned = true; sfx("warn"); }
  if (S.surge <= 0) {
    S.surge = S.L.surge; S.warned = false;
    if (Math.abs(S.v) > 0.25) damage("Surge hit a moving wheel — one charge lost.");
    else { S.flash = 0.2; runStats.dodged++; sfx("safe"); say("Surge passed safely.", "ok"); }
  }
  if (running && S.time <= 0) end(false, "The fog swallowed the target.");
}
function stars(ctx, list, turn, c, scale) {
  const pts = list.map(s => point(TOP + s.a + turn, s.r * scale, c));
  ctx.strokeStyle = "#5ff0e066"; ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.stroke();
  ctx.fillStyle = "#fff6d5";
  pts.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); });
}
function disc(ctx, x, y, r, color) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
}
function draw() {
  const c = 250;
  wheel.clearRect(0, 0, 500, 500);
  disc(wheel, c, c, 240, "#2a3447");                       // mask
  wheel.save();                                            // window onto the sky
  wheel.beginPath(); wheel.moveTo(c, c);
  wheel.arc(c, c, 230, TOP - WINDOW, TOP + WINDOW); wheel.closePath(); wheel.clip();
  disc(wheel, c, c, 240, "#060a14");
  S.sky.forEach((list, i) => stars(wheel, list, i * STEP + S.rot, c, 1));
  wheel.restore();
  wheel.strokeStyle = "#d9894a"; wheel.lineWidth = 3;
  for (let i = 0; i < 36; i++) {                           // rim teeth show the spin
    const a = i * Math.PI / 18 + S.rot;
    wheel.beginPath(); wheel.moveTo(...point(a, i % 6 ? 232 : 222, c)); wheel.lineTo(...point(a, 240, c)); wheel.stroke();
  }
  disc(wheel, c, c, 30, "#d9894a");
  const warn = S.surge < 1.5;
  if (warn || S.flash) {
    wheel.strokeStyle = S.flash ? "#bffcff" : "#ffc23d"; wheel.lineWidth = 6; wheel.beginPath();
    for (let i = 0; i <= 60; i++) {
      const p = point(i * Math.PI / 30, 243 + (S.flash ? rand(-8, 6) : 0), c);
      i ? wheel.lineTo(...p) : wheel.moveTo(...p);
    }
    wheel.stroke();
  }
  if (portalAnim > 0) {
    const p = 1 - portalAnim;
    wheel.save();
    wheel.strokeStyle = `rgba(95,240,224,${portalAnim.toFixed(2)})`;
    wheel.lineWidth = 4 + portalAnim * 8;
    wheel.beginPath(); wheel.arc(c, c, 36 + p * 210, 0, Math.PI * 2); wheel.stroke();
    wheel.restore();
    portalAnim = Math.max(0, portalAnim - 0.025);
    if (portalAnim === 0) $("play").classList.remove("portal-open");
  }
  card.clearRect(0, 0, 240, 240);
  card.save(); card.translate(0, 135); stars(card, S.target, 0, 120, 0.9); card.restore();
  const fog = 1 - S.time / S.L.time, now = performance.now() / 1000;
  for (let i = 0; i < 9; i++) {                            // drifting fog
    const x = 120 + Math.sin(now / 3 + i * 2) * 80, y = 120 + Math.cos(now / 4 + i) * 80;
    disc(card, x, y, 30 + fog * 60, `rgba(150,165,185,${fog * 0.55})`);
  }
  $("lv").textContent = `Trench ${level + 1} of ${LEVELS.length}`;
  const pips = Array.from({ length: 3 }, (_, i) => `<span class="pip${i < S.charge ? " on" : ""}" aria-hidden="true"></span>`).join("");
  $("ch").innerHTML = `Charge ${S.charge}<span class="pips">${pips}</span>`;
  $("ch").setAttribute("aria-label", `Relay charge ${S.charge} of 3`);
  $("tm").textContent = `Fog in ${Math.ceil(Math.max(0, S.time))}s${warn ? " · SURGE" : ""}`;
  const pct = Math.max(0, Math.min(100, (1 - S.surge / S.L.surge) * 100));
  $("surge-fill").style.width = `${pct.toFixed(1)}%`;
  $("surge-wrap").classList.toggle("warn", warn);
  const ready = Math.abs(S.v) <= 0.25;
  const ws = $("wheel-state");
  ws.dataset.ready = String(ready);
  ws.textContent = ready ? "Stopped · Ready" : "Spinning";
  if (running) setStatus(paused ? "paused" : (warn ? "surge" : "active"), paused ? "Paused" : (warn ? "Surge" : "Active"));
}
function loop(t) {
  const dt = Math.min(0.05, (t - last) / 1000 || 0);
  last = t;
  if (running && !paused) update(dt);
  if (S) draw();
  requestAnimationFrame(loop);
}
function go() { $("over").hidden = true; next(); }
$("go").onclick = go;
$("lock").onclick = open;
$("pause").onclick = togglePause;
$("restart").onclick = requestRestart;
$("reset-save").onclick = requestResetProgress;
$("confirm-yes").onclick = () => closeConfirm(true);
$("confirm-no").onclick = () => closeConfirm(false);
$("mute").onclick = toggleMute;
$("help-btn").onclick = toggleHelp;
updateMuteUI();
updatePauseUI();
updateProgress(false);
updateScoreUI();
if (level > 0) $("go").textContent = `Resume trench ${level + 1}`;
function setHeld(name, state) {
  held[name] = state;
  $(name).classList.toggle("pressed", state);
}
function pulseButton(id) {
  const el = $(id);
  el.classList.add("pressed");
  setTimeout(() => el.classList.remove("pressed"), 140);
}
for (const id of ["left", "right", "brake"]) {
  const el = $(id);
  el.onpointerdown = e => { if (e.pointerType === "touch") el.setPointerCapture?.(e.pointerId); setHeld(id, true); };
  el.onpointerup = el.onpointerleave = el.onpointercancel = el.onlostpointercapture = () => setHeld(id, false);
  el.oncontextmenu = e => e.preventDefault();
}
const KEYS = { arrowleft: "left", a: "left", arrowright: "right", d: "right", arrowdown: "brake", s: "brake" };
addEventListener("keydown", e => {
  const k = e.key.toLowerCase();
  if (!$("confirm-bar").hidden) {
    if (k === "escape" && !e.repeat) closeConfirm(false);
    return;
  }
  if (k === "r" && !e.repeat && running && $("confirm-bar").hidden) { pulseButton("restart"); requestRestart(); return; }
  if ((k === "p" || k === "escape") && !e.repeat && running) { pulseButton("pause"); togglePause(); return; }
  if (k === "m" && !e.repeat) { pulseButton("mute"); toggleMute(); return; }
  if ((k === "h" || k === "?") && !e.repeat) { pulseButton("help-btn"); toggleHelp(); return; }
  if (paused) return;
  if (KEYS[k]) { setHeld(KEYS[k], true); e.preventDefault(); }
  if (k === " " || k === "enter") {
    e.preventDefault();
    if (e.repeat) return;
    if (!$("over").hidden) { pulseButton("go"); go(); } else { pulseButton("lock"); open(); }
  }
});
addEventListener("keyup", e => { const k = KEYS[e.key.toLowerCase()]; if (k) setHeld(k, false); });
addEventListener("blur", () => { setHeld("left", false); setHeld("right", false); setHeld("brake", false); });
const canvas = $("wheel");
const angle = e => {
  const b = canvas.getBoundingClientRect();
  return Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2);
};
canvas.onpointerdown = e => {
  if (!running || paused) return;
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add("dragging");
  drag = { a: angle(e), t: e.timeStamp }; S.v = 0;
};
canvas.onpointermove = e => {
  if (drag === null || !running || paused) return;
  const a = angle(e), d = Math.atan2(Math.sin(a - drag.a), Math.cos(a - drag.a));
  S.rot += d;
  S.v = d / Math.max(0.016, (e.timeStamp - drag.t) / 1000);
  drag = { a, t: e.timeStamp };
};
canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
  if (drag && e.timeStamp - drag.t > 100) S.v = 0;
  drag = null;
  canvas.classList.remove("dragging");
};
canvas.oncontextmenu = e => e.preventDefault();
requestAnimationFrame(loop);
