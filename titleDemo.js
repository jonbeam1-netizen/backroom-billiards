// The title screen's game of two computers (Jon, 2026-12-02: "would we be able to let 2 CPU play when on the title
// screen? with quiter sounds in the background (no off the table ball sounds)", "Yes, try it"; "make the CPU's player
// more human like (slower)", for the title only; "on title screen you should see teh triangle rack do its thing then a
// cpu breaks and they just keep playing").
//
// Behind the title menu: a real 8-ball game between two computer players, played by the real rules (rules/, 60 ticks a
// second, fixed step) with the real computer player (rules/bot.js, unchanged), drawn by the game's own view
// (view/gameView.js) from a slow camera of its own. Every game starts with the wooden triangle rack's show, then one
// computer breaks and they play on; when a game is won the picture dips to black, the table is racked again, and so on
// for as long as the title is up.
//
// The slower, human pace is only here: the computer stands over the shot for a while, the cue swings slowly to the aim,
// one to three practice strokes, then the shot (numbers: data/title.json). The game's own computer players
// (practice.js cpuTurn, data/bot.json turn) are not touched. Its hits are played quietly (audio.js playDemoEvents,
// data/audio.json titleDemo), never an off-the-table sound or the win cheer.
//
// Same face as view/titleScene.js (the still picture, kept for ?demo=0): info, stop, setQuality, setFelt, setBallLook.
// Test switches (main.js reads them): ?demo=0 (the still picture), ?demospeed=N (everything N times faster),
// ?demoseed=N (the same games every time). Debug: window.GAME.debug.title() (main.js).
import * as THREE from './lib/three.module.min.js';
import { buildTable, createGame, step, startBotTurn, thinkBot, botAction } from './rules/index.js';
import { createGameView } from './view/gameView.js';
import { preloadTableStyle } from './view/tableStyle.js';
import { loadSounds, playDemoEvents, demoSoundOn, updateRolling, stopRolling, playRack as rackSound } from './audio/audio.js';

const TICK = 1 / 60;
const D2R = Math.PI / 180;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = t => { const x = clamp01(t); return x * x * (3 - 2 * x); };
const lerp = (a, b, t) => a + (b - a) * t;
/** The shortest turn from angle a to angle b (radians). */
const angleDiff = (a, b) => { let d = b - a; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI; return d; };

/**
 * A small seeded generator (mulberry32): the title's timings and its games' seeds. Decoration only, never the rules'.
 * @param {number} seed
 * @returns {() => number} 0 to 1
 */
function makeRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Starts the title's game of two computers on the given canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {{quality?:'low'|'medium'|'high', felt?:string, balls?:import('./view/textures.js').BallLook, speed?:number, seed?:number}} [opts]
 *        balls: this player's look for the balls; the title uses only its wear (item 79). speed: test only, everything
 *        this many times faster. seed: test only, the same games every time.
 * @returns {{info: () => object, demo: () => object, stop: () => void, setQuality: (name:string) => void, setFelt: (name:string) => void,
 *   setBallLook: (look:import('./view/textures.js').BallLook|null) => void}}
 */
export function startTitleDemo(canvas, opts = {}) {
  const speed = opts.speed > 0 ? Math.min(60, opts.speed) : 1;
  const rnd = makeRandom(opts.seed > 0 ? opts.seed : (Date.now() ^ (Math.random() * 4294967296)) >>> 0);
  /** A number evenly between the two ends of a range from data/title.json (or the number itself). */
  const pick = r => (Array.isArray(r) ? r[0] + (r[1] - r[0]) * rnd() : r);
  const wearOnly = look => ({ wear: look && look.wear ? look.wear : null });

  let running = true, frames = 0, last = 0;
  /** @type {ReturnType<typeof createGameView>|null} */
  let view = null;
  let data = null, controls = null, botCfg = null, T = null, rollGain = 0.22, demoGain = 0.22;
  let geom = null, tableSize = '', state = null, prev = null, acc = 0, NB = 16;
  /** @type {import('./rules/types.js').Action[]} */
  let pending = [];
  // the demo's own moments: 'wait' (racked, before the first triangle), 'rack' (the triangle's show), 'play' (the
  // computers take turns), 'over' (the game is won), 'fadeOut' / 'fadeIn' (the dip to black between games)
  let phase = 'wait', phaseT = 0;
  // the turn in hand: 'idle' (waiting for the pause to end), 'think', 'place', 'swing', 'settle', 'stroke', 'draw',
  // 'hold', 'rolling'
  const turn = { step: 'idle', t: 0, pause: 0, job: null, action: null, need: 0, from: 0, to: 0, dur: 0, strokes: 0, strokeNo: 0,
    strokePull: 0, gx0: 0, gz0: 0, thinkMs: 0 };
  // what the cue shows: its way (yaw: 0 points to -Z, the foot), its pull, the tip's place and slant
  const cue = { yaw: 0, pull: 0, offX: 0, offY: 0, elevSin: 0.07, elevCos: 0.9975 };
  // the cue's hit point and slant at rest (the middle of the ball, the lowest slant); each turn starts from here
  const cueRest = { offX: 0, offY: 0, elevSin: 0.07, elevCos: 0.9975 };
  let ghost = null, fade = 1, lastCueSpot = null, sinceShot = 0;
  // test only (?demofreeze=): time stops at a named moment, so a picture of it can be taken
  const freezeAt = typeof opts.freeze === 'string' ? opts.freeze : '';
  let frozen = false;
  const stats = { games: 0, racks: 0, shots: 0, shotsThisGame: 0, places: 0, winners: [], reracks: 0, decisions: 0, worstThinkFrameMs: 0,
    lastDecisionMs: 0, thinkFrames: 0, frameMs: 0, frameGap: 0, steps: [] };
  // the camera: the blend between the rack's numbers (0) and the play's (1) and where it is heading, its clock, the
  // subject followed (f, through g), its way round (a, radians) and how far it has backed off for a long shot (extra)
  const camState = { w: 0, want: 0, t: 0, fx: 0, fz: 0, gx: 0, gz: 0, a: 0.75, extra: 0 };

  const get = name => fetch(new URL('./data/' + name + '.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(name + '.json: ' + r.status); return r.json(); });
  Promise.all([get('table'), get('physics'), get('controls'), get('bot'), get('audio'), get('tracks'), get('title'), preloadTableStyle()])
    .then(([table, physics, ctrl, bot, audio, tracks, title]) => {
      if (!running) return;
      data = { table, physics }; controls = ctrl; botCfg = bot; T = title;
      demoGain = audio.titleDemo && typeof audio.titleDemo.gain === 'number' ? audio.titleDemo.gain : 0.22;
      rollGain = audio.titleDemo && typeof audio.titleDemo.rollGain === 'number' ? audio.titleDemo.rollGain : 0.22;
      tableSize = String(T.game.size || table.defaultSize);
      geom = buildTable(data, tableSize);
      view = createGameView(canvas, geom, data, controls, { quality: opts.quality || 'high', felt: opts.felt || 'green', tableLook: opts.table, tracks, ballLook: wearOnly(opts.balls), ballCount: 16 });
      cue.elevSin = cueRest.elevSin = physics.shot.defaultElevSin; cue.elevCos = cueRest.elevCos = physics.shot.defaultElevCos;
      newGame(-1);
      loadSounds(audio);   // the recordings (a muted run, ?mute=1, never loads them)
      phase = 'wait'; phaseT = 0;
    }).catch(e => console.error('title game:', e));

  /** A fresh game: the rack as the rules make it, the cue ball in the breaker's hand. @param {number} breaker -1: a coin flip */
  function newGame(breaker) {
    const o = { size: tableSize, seed: (rnd() * 4294967296) >>> 0, mode: 'match', ballsBack: true };
    if (T.game.rules === 'bar' || T.game.rules === 'tournament') o.rules = T.game.rules;
    if (breaker === 0 || breaker === 1) o.breaker = breaker;
    state = createGame(data, o);
    NB = state.balls.length;
    prev = new Float32Array(NB * 3);
    savePrev();
    acc = 0; pending = [];
    resetTurn(0);
    cue.yaw = 0; cue.pull = 0; ghost = null; lastCueSpot = null;
    stats.shotsThisGame = 0;
    cueOnSpot();
    view.stopRackAnim();
    view.clearTracks();
    cameraToRack();
  }
  /**
   * Item 27 (Jon, 2026-12-03: "the cue ball should be on the table on the dot already", "the cue ball should start on
   * teh dot on title screen load"): a new game (and a rack again after the 8 on the break) starts with the cue ball
   * already sitting on the head spot, so it is there while the triangle racks; the breaker breaks from it. Placed
   * through the rules (a 'place' action), so the game stays a real one. Title only: in a real game the breaker places it.
   */
  function cueOnSpot() {
    if (state.phase !== 'place') return;
    step(state, data, [{ type: 'place', x: 0, z: geom.lineZ }]);
    savePrev();
  }
  function savePrev() {
    for (let i = 0; i < NB; i++) { const b = state.balls[i]; prev[i * 3] = b.x; prev[i * 3 + 1] = b.y; prev[i * 3 + 2] = b.z; }
  }
  /** The triangle's show round the rack the rules just made. */
  function playRack() {
    phase = 'rack'; phaseT = 0; stats.racks++;
    const ok = view.playRackAnim(state.balls, () => { if (phase === 'rack') { phase = 'play'; phaseT = 0; resetTurn(T.game.breakWaitSec); camState.want = 1; } });
    if (!ok) { phase = 'play'; resetTurn(T.game.breakWaitSec); camState.want = 1; }
    else rackSound(controls.rackAnim.drop.sec, demoGain);   // item 28: the triangle's rattle, quiet like the title's hits
  }
  /** @param {number} pause  seconds before the next turn is looked at */
  function resetTurn(pause) {
    turn.step = 'idle'; turn.t = 0; turn.pause = pause; turn.job = null; turn.action = null;
  }
  function note(s) { stats.steps.push(s); if (stats.steps.length > 40) stats.steps.shift(); }

  /** The pull (0 to 1) that would give this speed with the cue at its lowest, for drawing the stroke (as practice.js). */
  function speedToPull(sp) {
    const p = controls.power;
    const share = sp / data.physics.shot.maxShotSpeed;
    const x = (share - p.minShare) / (1 - p.minShare);
    return Math.max(0, Math.min(1, Math.pow(Math.max(0, x), 1 / p.curve)));
  }

  /** One tick of the rules with the waiting actions, and what follows from its events. */
  function tick() {
    savePrev();
    const acts = pending; pending = [];
    const events = step(state, data, acts);
    if (!events.length) return;
    view.onEvents(events, acts.find(a => a && a.type === 'shoot') || null, false);
    playDemoEvents(events);   // quiet; no off-the-table sounds, no cheer
    for (const e of events) {
      if (e.type === 'rerack') {
        // the 8 went in (or off) on the break: the rules racked again; the triangle shows it, the breaker breaks again
        stats.reracks++; cueOnSpot(); savePrev(); view.clearTracks(); playRack(); camState.want = 0.55;
      } else if (e.type === 'gameOver') {
        stats.games++; stats.winners.push(e.winner); if (stats.winners.length > 20) stats.winners.shift();
        phase = 'over'; phaseT = 0; note('gameOver:' + e.winner);
      } else if (e.type === 'settled' && phase === 'play') {
        resetTurn(pick(T.turn.afterSec));
      }
    }
  }

  /** The computer whose turn it is, at a human pace. @param {number} dt seconds (already sped up) */
  function runTurn(dt) {
    const U = T.turn;
    if (state.phase !== 'aim' && state.phase !== 'place') { if (state.phase === 'rolling') turn.step = 'rolling'; return; }
    if (turn.step === 'rolling') return;   // the shot is waiting for its tick
    turn.t += dt;
    if (turn.step === 'idle') {
      if ((turn.pause -= dt) > 0) return;
      turn.job = startBotTurn(state, data, botCfg);
      if (!turn.job) return;
      turn.step = 'think'; turn.t = 0; turn.need = state.phase === 'place' ? 0.4 : pick(U.thinkSec); turn.thinkMs = 0; turn.from = cue.yaw;
      note('think:' + state.turn + ':' + state.phase);
      return;
    }
    if (turn.step === 'think') {
      if (!turn.job.done) {
        const t0 = performance.now();
        let done = false;
        while (!done) { done = thinkBot(turn.job, data, botCfg, 30); if (performance.now() - t0 >= U.thinkMsPerFrame) break; }
        const ms = performance.now() - t0;
        turn.thinkMs += ms; stats.thinkFrames++;
        if (ms > stats.worstThinkFrameMs) stats.worstThinkFrameMs = ms;
        if (done) { stats.decisions++; stats.lastDecisionMs = Math.round(turn.thinkMs); }
      }
      // while it stands over the shot the cue drifts a little, slowly
      if (state.phase === 'aim') cue.yaw = turn.from + U.wanderDeg * D2R * Math.sin(2 * Math.PI * turn.t / U.wanderSec) * smooth(turn.t / 0.8);
      if (!turn.job.done || turn.t < turn.need) return;
      const a = botAction(turn.job);
      turn.action = a;
      if (!a) { resetTurn(0.5); return; }
      if (a.type === 'place') {
        // the cue ball in hand: picked up where it went down (or at the head of the table) and carried to its spot
        const R = geom.ballRadius, from = lastCueSpot || { x: 0, z: (geom.lineZ + geom.halfL) / 2 };
        turn.gx0 = Math.max(-geom.halfW + R, Math.min(geom.halfW - R, from.x));
        turn.gz0 = Math.max(-geom.halfL + R, Math.min(geom.halfL - R, from.z));
        turn.step = 'place'; turn.t = 0;
        return;
      }
      // item 117 (Jon, 2026-12-02: "i see the cue stick drop down a smidge before he powers up ... like a quick drop
      // stutter"): the chosen hit point and slant used to be set in one picture (a back spin shot dropped the tip 5.7 mm
      // at once); now the cue slides there during the swing
      turn.c0 = { offX: cue.offX, offY: cue.offY, elevSin: cue.elevSin };
      turn.c1 = { offX: a.offX || 0, offY: a.offY || 0, elevSin: a.elevSin };
      turn.from = cue.yaw; turn.to = cue.yaw + angleDiff(cue.yaw, Math.atan2(a.dirX, -a.dirZ));
      turn.dur = Math.max(U.swingMinSec, Math.min(U.swingMaxSec, Math.abs(turn.to - turn.from) / (U.swingDegPerSec * D2R)));
      turn.step = 'swing'; turn.t = 0;
      return;
    }
    if (turn.step === 'place') {
      const a = turn.action, u = smooth(turn.t / U.placeSec);
      ghost = { x: lerp(turn.gx0, a.x, u), z: lerp(turn.gz0, a.z, u), ok: true };
      if (turn.t < U.placeSec + U.placeHoldSec) return;
      ghost = null;
      pending.push(a); stats.places++; note('place');
      // the cue then points from the ball toward the rack's end, as a player stepping up would
      cue.yaw = 0;
      resetTurn(0.5);
      return;
    }
    if (turn.step === 'swing') {
      const sw = smooth(clamp01(turn.t / turn.dur));
      cue.yaw = lerp(turn.from, turn.to, sw);
      cue.offX = lerp(turn.c0.offX, turn.c1.offX, sw); cue.offY = lerp(turn.c0.offY, turn.c1.offY, sw);
      cue.elevSin = lerp(turn.c0.elevSin, turn.c1.elevSin, sw); cue.elevCos = Math.sqrt(1 - cue.elevSin * cue.elevSin);
      if (turn.t < turn.dur) return;
      cue.yaw = turn.to;
      cue.offX = turn.c1.offX; cue.offY = turn.c1.offY; cue.elevSin = turn.action.elevSin; cue.elevCos = turn.action.elevCos;
      turn.step = 'settle'; turn.t = 0; turn.need = pick(U.settleSec);
      const shotPull = speedToPull(turn.action.speed);
      turn.strokes = Math.max(1, Math.round(pick(U.strokes)));
      turn.strokeNo = 0;
      turn.strokePull = Math.max(U.strokeMinPull, Math.min(U.strokeMaxPull, shotPull * pick(U.strokeShare)));
      return;
    }
    if (turn.step === 'settle') {
      if (turn.t < turn.need) return;
      turn.step = 'stroke'; turn.t = 0; turn.need = pick(U.strokeSec);
      return;
    }
    if (turn.step === 'stroke') {
      // back slowly, forward a little quicker, to just short of the ball: a practice stroke
      const u = clamp01(turn.t / turn.need), back = 0.58;
      cue.pull = turn.strokePull * (u < back ? smooth(u / back) : 1 - smooth((u - back) / (1 - back)));
      if (u < 1) return;
      cue.pull = 0;
      turn.strokeNo++;
      if (turn.strokeNo < turn.strokes) { turn.t = 0; turn.need = pick(U.strokeSec); turn.strokePull *= 0.9 + 0.2 * rnd(); return; }
      turn.step = 'draw'; turn.t = 0;
      return;
    }
    if (turn.step === 'draw') {
      cue.pull = speedToPull(turn.action.speed) * smooth(turn.t / U.drawSec);
      if (turn.t < U.drawSec) return;
      turn.step = 'hold'; turn.t = 0; turn.need = pick(U.holdSec);
      return;
    }
    if (turn.step === 'hold') {
      if (turn.t < turn.need) return;
      // item 36 (Jon, 2026-12-03: "the cpu's stick has a little blip/stutter when it first breaks"): the cue no longer
      // jumps from fully drawn back to the ball in a few pictures; it is pushed forward, speeding up all the way
      // (data/title.json turn.thrustSec), and the shot goes when the tip reaches the ball
      turn.step = 'thrust'; turn.t = 0; turn.thrustFrom = cue.pull;
      return;
    }
    if (turn.step === 'thrust') {
      const u = clamp01(turn.t / U.thrustSec);
      cue.pull = turn.thrustFrom * (1 - u * u);
      if (u < 1) return;
      const a = turn.action, cb = state.balls[0];
      pending.push(a);
      view.strike(cb.x, cb.y, cb.z, { dirX: a.dirX, dirZ: a.dirZ, elevSin: a.elevSin, elevCos: a.elevCos, offX: a.offX, offY: a.offY, pull: 0 });
      cue.yaw = Math.atan2(a.dirX, -a.dirZ); cue.pull = 0;
      // the struck cue is drawn from the strike's own numbers, so the hit point and slant go back to rest unseen
      Object.assign(cue, cueRest);
      stats.shots++; stats.shotsThisGame++; note('shoot:' + state.turn);
      turn.step = 'rolling'; turn.t = 0; sinceShot = 0;
    }
  }

  // ------------------------------------------------------------------------------------------- the camera
  // The title's picture as it always was: low and a little way off, looking just over its subject so the subject sits low,
  // under the title panel. Before a game and while the triangle is shown the subject is the rack, and the camera sways
  // slowly round it as the title always did. While they play, once a shot is chosen the camera turns slowly to stand
  // square to it (on the nearer side), so the cue ball and the ball it is played at both lie across the picture under the
  // panel, and backs off as far as the shot needs; while the balls roll it follows them and holds its way.
  /** The subject now: where to look, how long the shot is (metres; 0: no shot) and its way (null: none chosen yet). */
  function subject() {
    const C = T.camera;
    if (!state || phase !== 'play') return { x: 0, z: geom.rackZ - C.behindRack, span: 0, aim: null };
    if (state.phase === 'rolling') {
      let sx = 0, sz = 0, n = 0;
      for (const b of state.balls) if (b.where === 'table' && b.moving) { const w = Math.hypot(b.vx, b.vz) + 0.05; sx += b.x * w; sz += b.z * w; n += w; }
      if (n) return { x: sx / n, z: sz / n, span: 0, aim: null };
    }
    if (ghost) return { x: ghost.x, z: ghost.z, span: 0, aim: null };
    const cb = state.balls[0];
    if (cb.where !== 'table') return { x: camState.fx, z: camState.fz, span: 0, aim: null };
    // (the camera may know the choice while the computer still stands over the shot: it starts turning then)
    const chosen = turn.action || (turn.job && turn.job.done ? botAction(turn.job) : null);
    const a = chosen && chosen.type === 'shoot' && state.phase === 'aim' ? chosen : null;
    if (a) {
      // chosen: the middle between the cue ball and the ball it is played at
      const ch = turn.job && turn.job.chosen, tb = ch && ch.ball > 0 ? state.balls[ch.ball] : null;
      const tx = tb && tb.where === 'table' ? tb.x : cb.x + a.dirX * 0.5, tz = tb && tb.where === 'table' ? tb.z : cb.z + a.dirZ * 0.5;
      return { x: (cb.x + tx) / 2, z: (cb.z + tz) / 2, span: Math.hypot(tx - cb.x, tz - cb.z), aim: [a.dirX, a.dirZ] };
    }
    return { x: cb.x + Math.sin(cue.yaw) * C.aimAhead, z: cb.z - Math.cos(cue.yaw) * C.aimAhead, span: 0, aim: null };
  }
  /** Snaps the camera to the rack's shot (a new game, behind the dip to black). */
  function cameraToRack() {
    const C = T.camera;
    camState.fx = camState.gx = 0; camState.fz = camState.gz = geom.rackZ - C.behindRack;
    camState.a = C.angle; camState.w = 0; camState.want = 0; camState.extra = 0; camState.t = 0;
  }
  /** @param {number} dt seconds (sped up) */
  function cameraNow(dt) {
    const C = T.camera, aspect = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
    camState.t += dt;
    const rate = 1 / Math.max(0.1, C.toTableSec);
    camState.w = camState.want > camState.w ? Math.min(camState.want, camState.w + dt * rate) : Math.max(camState.want, camState.w - dt * rate);
    // the subject, followed through two gentle steps (a new subject is neither jumped to nor started toward with a jerk)
    const s = subject();
    const k = 1 - Math.exp(-dt * 2 / Math.max(0.1, C.followSec));
    camState.gx += (s.x - camState.gx) * k; camState.gz += (s.z - camState.gz) * k;
    camState.fx += (camState.gx - camState.fx) * k; camState.fz += (camState.gz - camState.fz) * k;
    // a wide window or a narrow one (0 to 1, narrow; in between both are blended)
    const n = clamp01((C.wideAspect - aspect) / Math.max(0.01, C.wideAspect - C.narrowAspect)), u = smooth(camState.w);
    // the way round: the rack's slow sway; square to a chosen shot (the nearer side; in a wide window only: a narrow
    // window has no room across, so there the camera keeps drifting slowly as at the rack); otherwise a very slow drift
    let want = camState.a + C.driftRadPerSec * dt;
    if (phase !== 'play') want = C.angle + Math.sin(camState.t * C.swayRadPerSec) * C.sway;
    else if (s.aim && n < 0.5) {
      const a1 = Math.atan2(-s.aim[1], -s.aim[0]), a2 = a1 + Math.PI;
      want = Math.abs(angleDiff(camState.a, a1)) <= Math.abs(angleDiff(camState.a, a2)) ? a1 : a2;
      want += C.squareOffDeg * D2R;
    }
    const turnK = 1 - Math.exp(-dt / Math.max(0.1, C.turnSec)), most = C.maxTurnDegPerSec * D2R * dt;
    camState.a += Math.max(-most, Math.min(most, angleDiff(camState.a, want) * turnK));
    // the rack's shot or the play's
    const at = key => lerp(lerp(C.wide.rack[key], C.wide.play[key], u), lerp(C.narrow.rack[key], C.narrow.play[key], u), n);
    // a long shot: the camera backs off until both ends of it fit across spanFill of the picture's width (at most
    // maxBack metres further); eased like the subject
    const need = n < 0.5 ? s.span / (2 * Math.tan(C.fov * D2R / 2) * aspect * C.spanFill) - C.lookAhead : 0;
    camState.extra += (Math.min(C.maxBack, Math.max(0, need - at('dist'))) - camState.extra) * k;
    const dist = at('dist') + camState.extra, height = at('height') + camState.extra * C.riseWithDist, lookHeight = at('lookHeight');
    const sx = Math.sin(camState.a), cz = Math.cos(camState.a);   // from the subject toward the camera: (sin a, -cos a)
    return { fov: C.fov,
      pos: [camState.fx + sx * dist, height, camState.fz - cz * dist],
      look: [camState.fx - sx * C.lookAhead, lookHeight, camState.fz + cz * C.lookAhead] };
  }
  /** Test only: has the moment named by ?demofreeze= come? (shuffle, place, aim, stroke, break, roll, over) */
  function freezeNow() {
    const U = T.turn;
    switch (freezeAt) {
      case 'shuffle': { const r = view.info().rack; return phase === 'rack' && r.phase === 'shuffle' && r.t > 0.6; }
      case 'place': return turn.step === 'place' && turn.t > U.placeSec * 0.5;
      case 'aim': return turn.step === 'swing' && turn.t > turn.dur * 0.6;
      case 'stroke': return turn.step === 'stroke' && turn.t > turn.need * 0.56;
      case 'break': return stats.shots === 1 && state.phase === 'rolling' && sinceShot > 0.35;
      case 'roll': return stats.shots >= 3 && state.phase === 'rolling' && sinceShot > 0.6;
      case 'over': return phase === 'over' && phaseT > 1;
      default: return false;
    }
  }

  // ------------------------------------------------------------------------------------------- each picture
  function setFade(v) {
    v = clamp01(v);
    if (v === fade) return;
    fade = v; canvas.style.opacity = v >= 1 ? '' : v.toFixed(3);
  }
  function frame(ms) {
    if (!running) return;
    requestAnimationFrame(frame);
    // item 124: on low quality only, at most T.maxFps pictures a second (30), easier on a weak laptop (Jon: "Just do
    // low quality"); 2 ms slack so a 60 Hz screen draws every other frame and not every third
    if (last && T && T.maxFps > 0 && speed === 1 && opts.quality === 'low' && ms - last < 1000 / T.maxFps - 2) return;
    const gap = last ? ms - last : 16.7;
    const realDt = Math.min(0.1, gap / 1000); last = ms;
    if (document.hidden || !view || !state) return;
    const t0 = performance.now();
    if (freezeAt && !frozen) frozen = freezeNow();
    const dt = frozen ? 0 : realDt * speed;
    sinceShot += dt;
    phaseT += dt;
    const G = T.game;
    if (phase === 'wait' && phaseT >= G.firstRackSec) playRack();
    else if (phase === 'play') runTurn(dt);
    else if (phase === 'over' && phaseT >= G.overSec) { phase = 'fadeOut'; phaseT = 0; }
    else if (phase === 'fadeOut') {
      setFade(1 - phaseT / G.fadeOutSec);
      if (phaseT >= G.fadeOutSec) {
        newGame(state.winner === 0 || state.winner === 1 ? state.winner : -1);   // the winner breaks
        camState.w = 0; camState.want = 0;
        phase = 'fadeIn'; phaseT = 0; note('rack');
      }
    } else if (phase === 'fadeIn') {
      setFade(phaseT / G.fadeInSec);
      if (phaseT >= G.rackAfterFadeSec && !view.racking()) playRack();
    }
    if (phase === 'rack' && fade < 1) setFade(fade + dt / G.fadeInSec);
    // a game that somehow goes on and on is racked again (the title must keep moving)
    if (phase === 'play' && stats.shotsThisGame > 150) { phase = 'over'; phaseT = G.overSec; }
    // where the cue ball went down, for the next time it is in hand
    const cb = state.balls[0];
    if (cb.where === 'table') lastCueSpot = { x: cb.x, z: cb.z };
    else if (cb.where === 'potted' && cb.pocket >= 0 && geom.pockets[cb.pocket]) lastCueSpot = { x: geom.pockets[cb.pocket].x, z: geom.pockets[cb.pocket].z };

    // the rules at 60 ticks a second (sped up for tests), never more than a few dozen ticks a picture
    acc += dt;
    let n = 0;
    while (acc >= TICK && n < 40) { acc -= TICK; tick(); n++; }
    if (n >= 40) acc = 0;

    const aiming = phase === 'play' && state.phase === 'aim' && turn.step !== 'idle' && turn.step !== 'rolling';
    const showGhost = phase === 'play' && state.phase === 'place' && ghost ? ghost : null;
    // the quiet rolling sound (only while the sound is really running: before the first click nothing may queue up)
    if (demoSoundOn()) updateRolling(state.balls, geom.ballRadius, rollGain, geom.railTopHeight); else stopRolling();
    view.render({ state, prev, alpha: acc / TICK, dt, dirX: Math.sin(cue.yaw), dirZ: -Math.cos(cue.yaw), elevSin: cue.elevSin, elevCos: cue.elevCos,
      offX: cue.offX, offY: cue.offY, pull: aiming ? cue.pull : 0, aimHelp: 'none', contact: null, preview: null, ghost: showGhost,
      peek: false, lookDelta: 0, lookDown: 0, watch: false, cueThroughRack: true, camera: cameraNow(dt) });
    frames++;
    const cost = performance.now() - t0;
    stats.frameMs = stats.frameMs ? stats.frameMs * 0.95 + cost * 0.05 : cost;
    stats.frameGap = stats.frameGap ? stats.frameGap * 0.95 + gap * 0.05 : gap;
  }
  requestAnimationFrame(frame);

  return {
    info: () => {
      const v = view ? view.info() : null;
      return { three: THREE.REVISION, demo: true, frames, size: [canvas.clientWidth, canvas.clientHeight],
        calls: v ? v.calls : 0, triangles: v ? v.triangles : 0,
        quality: v ? v.quality : opts.quality || 'high', felt: v ? v.felt : opts.felt || 'green', tableLook: v ? v.tableLook : opts.table || 'classic', cueShown: v ? v.cueShown : 'classic', pixelRatio: v ? v.pixelRatio : 1,
        ballWear: v ? v.ballWear : null, ballMaps: v ? v.ballMaps : [] };
    },
    /** Test only (window.GAME.debug.title): where the title's game is. */
    demo: () => ({
      phase, turnStep: turn.step, speed, fade, frozen, camera: { w: Math.round(camState.w * 1000) / 1000, want: camState.want },
      game: state ? { phase: state.phase, turn: state.turn, groups: state.groups ? state.groups.slice() : null, breakShot: !!state.breakShot, winner: state.winner,
        onTable: state.balls.filter(b => b.where === 'table').length, shots: state.shots } : null,
      rack: view ? view.info().rack : null, cueIn: view ? view.info().cueIn : null, cueAim: { ...cue }, cuePull: cue.pull, ghost, camA: camState.a,
      subject: [camState.fx, camState.fz], cam: view ? view.info().camera : null,
      cueOnScreen: view && state && state.balls[0].where === 'table' ? view.tableToScreen(state.balls[0].x, state.balls[0].z) : null,
      cueBall: state ? [state.balls[0].x, state.balls[0].z, state.balls[0].where] : null,
      ...stats, steps: stats.steps.slice(-12), winners: stats.winners.slice(),
    }),
    /** Picture quality, at once (or as soon as the picture is built). @param {'low'|'medium'|'high'} name */
    setQuality(name) { opts = { ...opts, quality: name }; if (view) view.setQuality(name); },
    /** Felt colour, at once. @param {string} name */
    setFelt(name) { opts = { ...opts, felt: name }; if (view) view.setFelt(name); },
    /** Item 166: this player's table look, at once (the title's cue sticks stay today's: computer players). @param {string} id */
    setTableLook(id) { opts = { ...opts, table: id }; if (view) view.setTableLook(id); },
    /** Item 79: the ball wear, at once. @param {import('./view/textures.js').BallLook|null} look */
    setBallLook(look) { opts = { ...opts, balls: look }; if (view) view.setBallLook(wearOnly(look)); },
    /** Stop drawing and free the picture (the game screen takes over). */
    stop() {
      if (!running) return;
      running = false;
      stopRolling();
      canvas.style.opacity = '';
      if (view) view.dispose();
      view = null;
    },
  };
}
