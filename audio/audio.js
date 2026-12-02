// All sound goes through this file. No sound files exist yet (they come in the sound stage);
// this holds the master switch: volume, mute, and silence while the tab is hidden (build rule 13).
// Later every sound gets its own play function here (build rule 11).

/** @type {AudioContext|null} */
let ctx = null;
/** @type {GainNode|null} */
let master = null;
let volume = 0.8;
let muted = false;
let forcedMute = false;   // ?mute=1 in the address: silent for this run, whatever the saved setting says
let hidden = false;

/** The loudness that should reach the speakers right now. */
function level() {
  return (muted || forcedMute || hidden) ? 0 : volume;
}

function apply() {
  if (master) master.gain.value = level();
  if (ctx) {
    if (hidden && ctx.state === 'running') ctx.suspend();
    if (!hidden && ctx.state === 'suspended' && level() > 0) ctx.resume();
  }
}

/**
 * @param {{volume:number, muted:boolean, forcedMute:boolean}} opts
 */
export function initAudio(opts) {
  volume = opts.volume; muted = opts.muted; forcedMute = opts.forcedMute;
  hidden = document.hidden;
  document.addEventListener('visibilitychange', () => { hidden = document.hidden; apply(); });
}

/**
 * The shared output every sound connects to. Made on first use, and never while forced mute is on,
 * so a muted test run cannot make a sound.
 * @returns {GainNode|null}
 */
export function output() {
  if (forcedMute) return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
    apply();
  }
  return master;
}

// ---------------------------------------------------------------------------------------------------
// The recorded sounds. They are WAV files under audio/sfx; data/audio.json says how
// each kind follows the strength of the hit. Each kind of sound is played through its own function.

/** @type {Object|null} */
let cfg = null;
/** @type {Object<string, AudioBuffer[]>} */
const buffers = {};
// played.demo: how many of those were the title's quiet game (titleDemo.js, also counted under their kind)
const stats = { loaded: 0, failed: 0, played: { ball: 0, cushion: 0, cue: 0, pocket: 0, bounce: 0, offTable: 0, demo: 0, rack: 0, railLand: 0, floor: 0 }, rolling: 0, lastOffTable: '' };
let loading = null;

/**
 * Loads the recordings. Call it from a click (the browser only lets sound start after one).
 * Does nothing in a muted test run (?mute=1), so such a run never touches the sound system.
 * @param {Object} config   data/audio.json
 * @returns {Promise<void>}
 */
export function loadSounds(config) {
  cfg = config;
  if (forcedMute || loading) return loading || Promise.resolve();
  if (!output() || !ctx) return Promise.resolve();
  const c = ctx, jobs = [];
  for (const kind of ['ball', 'cushion', 'cue', 'pocket', 'bounce', 'offTable', 'rolling', 'win', 'rack', 'railLand', 'railRolling']) {
    if (!config[kind]) continue;
    // files: the recordings; softFiles (optional, item 113): gentle recordings for hits weaker than softBelow
    for (const [key, list] of [[kind, config[kind].files], [kind + 'Soft', config[kind].softFiles || []]]) {
      buffers[key] = [];
      list.forEach((name, i) => {
        jobs.push(fetch(new URL('../' + config.folder + name, import.meta.url))
          .then(r => { if (!r.ok) throw new Error(name + ': ' + r.status); return r.arrayBuffer(); })
          .then(a => c.decodeAudioData(a))
          .then(b => { buffers[key][i] = b; stats.loaded++; })
          .catch(e => { stats.failed++; console.error('sound', name, e); }));
      });
    }
  }
  listenWake();
  loading = Promise.all(jobs).then(() => {});
  return loading;
}

let waking = false;
/** The browser may hold the sound back until the first click or key: wake it then. Set up once. */
function listenWake() {
  if (waking) return;
  waking = true;
  const wake = () => { if (ctx && ctx.state === 'suspended' && !hidden && level() > 0) ctx.resume(); };
  window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake);
}

// ---------------------------------------------------------------------------------------------------
// Item 111: the menu music (data/audio.json music). One looping track that fades in on the title screen and
// fades to silence when the table opens.

/** @type {Object|null} */
let musicCfg = null;
/** @type {AudioBuffer|null} */
let musicBuf = null;
/** @type {Promise<void>|null} */
let musicLoading = null;
let musicWanted = false;
/** @type {{loopStart:number, loopEnd:number}|null} */
let musicEdges = null;
/** @type {{src:AudioBufferSourceNode, gain:GainNode}|null} */
let musicNow = null;

/**
 * Where the sound in a recording starts and ends. An MP3 carries a few hundredths of a second of silence at both
 * ends; looping over them would leave a small gap each time round.
 * @param {AudioBuffer} b
 * @returns {{loopStart:number, loopEnd:number}}
 */
function soundEdges(b) {
  let first = b.length, last = 0;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    let i = 0; while (i < d.length && Math.abs(d[i]) < 1e-3) i++;
    let j = d.length - 1; while (j > i && Math.abs(d[j]) < 1e-3) j--;
    first = Math.min(first, i); last = Math.max(last, j);
  }
  if (last <= first) return { loopStart: 0, loopEnd: b.duration };
  return { loopStart: first / b.sampleRate, loopEnd: (last + 1) / b.sampleRate };
}

/**
 * Turns the menu music on (fades in from the start) or off (fades to silence). Safe to call again and again.
 * A muted test run (?mute=1) never loads or plays it.
 * @param {boolean} on
 * @param {Object} [config]   data/audio.json music, needed the first time
 * @param {boolean} [quick]   off only: a short fade (fadeOff seconds) instead of fadeOut, for the settings switch
 */
export function menuMusic(on, config, quick) {
  if (config) musicCfg = config;
  musicWanted = on;
  if (!on) { stopMusic(quick); return; }
  if (!musicCfg || forcedMute || !output() || !ctx) return;
  listenWake();
  if (!musicLoading) {
    const c = ctx;
    musicLoading = fetch(new URL('../' + musicCfg.file, import.meta.url))
      .then(r => { if (!r.ok) throw new Error(musicCfg.file + ': ' + r.status); return r.arrayBuffer(); })
      .then(a => c.decodeAudioData(a))
      .then(b => { musicBuf = b; musicEdges = musicCfg.loopWhole ? { loopStart: 0, loopEnd: b.duration } : soundEdges(b); })
      .catch(e => { console.error('music', e); });
  }
  musicLoading.then(() => { if (musicWanted) startMusic(); });
}

function startMusic() {
  if (musicNow || !musicBuf || !musicEdges || !ctx || !master || !musicCfg) return;
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  src.buffer = musicBuf; src.loop = true;
  src.loopStart = musicEdges.loopStart; src.loopEnd = musicEdges.loopEnd;
  const t = ctx.currentTime;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(musicCfg.gain, t + musicCfg.fadeIn);
  src.connect(gain); gain.connect(master);
  src.start(t, musicEdges.loopStart);
  musicNow = { src, gain };
}

/** @param {boolean} [quick]   fade over fadeOff seconds (the settings switch) instead of fadeOut */
function stopMusic(quick) {
  if (!musicNow || !ctx || !musicCfg) return;
  const { src, gain } = musicNow;
  musicNow = null;
  const t = ctx.currentTime, end = t + (quick ? (musicCfg.fadeOff ?? 0.3) : musicCfg.fadeOut);
  // From wherever a fade-in had got to: hold the level right now (cancelAndHoldAtTime; the older cancel could drop
  // it to the fade-in's starting 0 for an instant).
  const from = gain.gain.value;
  if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(t); else { gain.gain.cancelScheduledValues(t); gain.gain.setValueAtTime(from, t); }
  // Jon (2026-12-02): "it cuts off mid fade out it should go quiet not just cut out". A straight-line fade keeps most
  // of its loudness until near the end and then drops away, which sounds like a cut. This one falls evenly to the ear
  // (the same number of decibels each moment, down to 50 dB under) and only then reaches silence.
  const N = 64, curve = new Float32Array(N);
  for (let i = 0; i < N; i++) curve[i] = i === N - 1 ? 0 : from * Math.pow(10, (-50 / 20) * (i / (N - 2)));
  const t0 = t + 0.01;
  gain.gain.setValueCurveAtTime(curve, t0, end - t0);
  src.stop(end + 0.05);
  src.onended = () => { src.disconnect(); gain.disconnect(); };
}

/**
 * Plays one recording of a kind, shaped by how hard the hit was.
 * @param {'ball'|'cushion'|'cue'|'pocket'|'bounce'|'railLand'} kind
 * @param {number} speed   how hard the hit was, metres a second
 * @param {number} [scale]   times the normal loudness (the title's quiet game; 1 in the game)
 */
function play(kind, speed, scale = 1) {
  if (!cfg || !ctx || !master || level() === 0) return;
  const k = cfg[kind], hard = (buffers[kind] || []).filter(Boolean);
  if (!hard.length || speed <= k.quietSpeed) return;
  const s = Math.max(0, Math.min(1, (speed - k.quietSpeed) / (k.fullSpeed - k.quietSpeed)));
  const soft = (buffers[kind + 'Soft'] || []).filter(Boolean);
  const list = soft.length && s < k.softBelow ? soft : hard;   // item 113: gentle recordings for gentle hits
  const src = ctx.createBufferSource();
  src.buffer = list[Math.floor(Math.random() * list.length)];   // which recording: variety only
  src.playbackRate.value = (k.rateLow + (k.rateHigh - k.rateLow) * s) * (1 + (Math.random() * 2 - 1) * cfg.rateJitter);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = k.dullHz * Math.pow(k.sharpHz / k.dullHz, s); filter.Q.value = 0.5;
  const gain = ctx.createGain();
  gain.gain.value = k.gain * Math.pow(s, k.curve) * scale;
  src.connect(filter); filter.connect(gain); gain.connect(master);
  src.start();
  stats.played[kind]++;
  if (scale !== 1) stats.played.demo++;
}

/** A ball hits a ball. @param {number} speed */
export function playBallHit(speed) { play('ball', speed); }
/** A ball hits a cushion. @param {number} speed */
export function playCushionHit(speed) { play('cushion', speed); }
/** The cue tip strikes the cue ball. @param {number} speed */
export function playCueStrike(speed) { play('cue', speed); }
/** A ball drops into a pocket. @param {number} speed */
export function playPocketDrop(speed) { play('pocket', speed); }
/** A ball that was in the air lands on the felt or the rail. @param {number} speed */
export function playBounce(speed) { play('bounce', speed); }
/** Item 31: a ball that was in the air lands on the wooden rail top: a wooden thunk. @param {number} speed */
export function playRailLand(speed) { play(cfg && cfg.railLand ? 'railLand' : 'bounce', speed); }

/**
 * Item 71: which of the off-the-table recordings follows this ball, if any. Worked out from the event alone (the ball,
 * where it left the table and how fast), never from Math.random, so every player online gets the same answer.
 * @param {{ball:number, speed:number, x:number, z:number}} e   an 'offTable' event from the rules
 * @param {{chance:number, files:string[], fileKind?:string[]}} k   data/audio.json offTable
 * @param {number} [last]   the recording played last time (-1: none): neither it nor one of the same kind
 *   (fileKind: the two ouches are one kind) is picked straight after it
 * @returns {number} the index into k.files, or -1 for no sound
 */
export function offTablePick(e, k, last = -1) {
  let h = 0x811c9dc5;
  for (const v of [e.ball, Math.round(e.x * 1e5), Math.round(e.z * 1e5), Math.round(e.speed * 1e5)]) {
    h ^= v | 0; h = Math.imul(h, 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  }
  h >>>= 0;
  if ((h % 10000) / 10000 >= k.chance) return -1;
  const n = k.files.length, i = Math.floor(h / 10000) % n;
  const kind = j => (k.fileKind && k.fileKind[j]) || k.files[j];
  if (last < 0 || kind(i) !== kind(last)) return i;
  // Jon (2026-12-02): "it shouldnt play the same sound again in a row it should play a different one next but still
  // random", and "dont let those ouches play in a row": one of the recordings of ANOTHER kind, chosen at random (from
  // more bits of the same number, so both players still hear the same), not simply the next one
  const others = [];
  for (let j = 0; j < n; j++) if (kind(j) !== kind(last)) others.push(j);
  return others.length ? others[Math.floor(h / 10000 / n) % others.length] : i;
}

let lastOffTable = -1;   // the recording played last time, so it is not played twice in a row

/** Item 32: where the listener (the camera) is and which way it faces, in table metres (Y up). */
const ear = { pos: [0, 1.4, 2.5], fwd: [0, -0.4, -0.9], up: [0, 1, 0] };
/**
 * Item 32, for the checks: where a point is seen from the listener, as degrees round from straight ahead (positive to
 * the right, 180 behind) on the level, and the distance.
 * @param {number} x @param {number} y @param {number} z
 */
function sideOf(x, y, z) {
  const dx = x - ear.pos[0], dz = z - ear.pos[2];
  const fx = ear.fwd[0], fz = ear.fwd[2], fl = Math.hypot(fx, fz) || 1;
  const ahead = (dx * fx + dz * fz) / fl, right = (dx * -fz + dz * fx) / fl;
  return { deg: Math.round(Math.atan2(right, ahead) * 180 / Math.PI), dist: +Math.hypot(dx, y - ear.pos[1], dz).toFixed(2) };
}
/**
 * Item 32: the camera, as the listener for sounds placed on the table (practice.js tells it every picture).
 * @param {{pos:number[], fwd:number[], up:number[]}} pose
 */
export function setListener(pose) {
  if (!pose) return;
  ear.pos = pose.pos; ear.fwd = pose.fwd; ear.up = pose.up;
  if (!ctx) return;
  const L = ctx.listener;
  if (L.positionX) {
    L.positionX.value = ear.pos[0]; L.positionY.value = ear.pos[1]; L.positionZ.value = ear.pos[2];
    L.forwardX.value = ear.fwd[0]; L.forwardY.value = ear.fwd[1]; L.forwardZ.value = ear.fwd[2];
    L.upX.value = ear.up[0]; L.upY.value = ear.up[1]; L.upZ.value = ear.up[2];
  } else {   // older browsers
    L.setPosition(ear.pos[0], ear.pos[1], ear.pos[2]);
    L.setOrientation(ear.fwd[0], ear.fwd[1], ear.fwd[2], ear.up[0], ear.up[1], ear.up[2]);
  }
}

/**
 * Item 32: a panner that puts a sound where an 'offTable' event's ball reached the floor, heard from the camera
 * (data/audio.json offTable.space), or null when that is switched off.
 * @param {{x:number, y?:number, z:number}} e
 * @returns {(PannerNode & {userX:number, userY:number, userZ:number})|null}
 */
function placedAt(e) {
  const sp = cfg && cfg.offTable && cfg.offTable.space;
  if (!ctx || !sp || sp.on === false) return null;
  const p = /** @type {any} */ (ctx.createPanner());
  p.panningModel = sp.panning || 'HRTF'; p.distanceModel = sp.distanceModel || 'inverse';
  p.refDistance = sp.refDistance; p.rolloffFactor = sp.rolloff; p.maxDistance = sp.maxDistance;
  p.channelCount = 1; p.channelCountMode = 'explicit';   // one channel in, whatever the file holds
  const x = e.x || 0, y = typeof e.y === 'number' ? e.y : sp.floorY, z = e.z || 0;
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
  p.userX = x; p.userY = y; p.userZ = z;
  return p;
}

/** A ball has left the table: now and then one of Jon's recordings follows. @param {Object} e the 'offTable' event */
export function playOffTable(e) {
  const k = cfg && cfg.offTable;
  if (!k || !ctx || !master || level() === 0) return;
  // Jon (2026-12-03): "only plays when it's a ball thats actualy launch off the table not one that just rolls off the
  // edge": never for a ball left lying on a rail, nor one that left the table slower than minFlySpeed across the floor
  if (e.rail || !(typeof e.flat === 'number' && e.flat >= (k.minFlySpeed || 0))) return;
  const i = offTablePick(e, k, lastOffTable);   // never the same recording twice in a row (Jon, 2026-11-29)
  const buf = i < 0 ? null : (buffers.offTable || [])[i];
  if (!buf) return;
  lastOffTable = i;
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  src.buffer = buf;
  gain.gain.value = k.gain * ((k.fileGain && k.fileGain[i]) || 1);
  src.connect(gain);
  // item 32 (Jon, 2026-12-03: "can you make those sounds directional? so if the ball get flung behind me or infront of
  // me or by my side i hear it from that angle?"): the (mono) recording is placed where the ball reached the floor and
  // heard from the camera, so behind, ahead or to one side comes through; data/audio.json offTable.space
  const p = placedAt(e);
  if (p) {
    gain.connect(p); p.connect(master);
    src.onended = () => { src.disconnect(); gain.disconnect(); p.disconnect(); };
    const x = p.userX, y = p.userY, z = p.userZ;
    stats.lastOffTableAt = { x: +x.toFixed(3), y: +y.toFixed(3), z: +z.toFixed(3), ear: ear.pos.map(n => +n.toFixed(3)), side: sideOf(x, y, z) };
  } else gain.connect(master);
  src.start(ctx.currentTime + (k.delay || 0));
  stats.played.offTable++; stats.lastOffTable = k.files[i];
}

/** @type {AudioBufferSourceNode|null} the triangle's rattle now playing, if any */
let rackNow = null;
let lastRack = -1;   // the rattle played last time

/**
 * Item 28: the wooden triangle's rattle (data/audio.json rack), started when the triangle lands on the cloth. A new
 * show stops the one before. Silent whenever every sound is; before the first click it is skipped (as the title's hits).
 * @param {number} delaySec   seconds from now until the triangle lands (data/controls.json rackAnim.drop.sec)
 * @param {number} [scale]   times the normal loudness (the title: data/audio.json titleDemo.gain)
 */
export function playRack(delaySec, scale = 1) {
  stopRack();
  const k = cfg && cfg.rack, list = (buffers.rack || []).filter(Boolean);
  if (!k || !list.length || !ctx || !master || ctx.state !== 'running' || level() === 0) return;
  const src = ctx.createBufferSource(), gain = ctx.createGain();
  // which recording: variety only, and never the same one twice in a row (Jon picked two for variety, 2026-12-03)
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastRack) i = (i + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
  lastRack = i;
  src.buffer = list[i];
  gain.gain.value = k.gain * scale;
  src.connect(gain); gain.connect(master);
  src.start(ctx.currentTime + Math.max(0, delaySec || 0));
  src.onended = () => { if (rackNow === src) rackNow = null; };
  rackNow = src;
  stats.played.rack++;
}

/** Stops the triangle's rattle (the show was stopped). */
export function stopRack() { if (rackNow) { try { rackNow.stop(); } catch (e) { /* not started */ } rackNow = null; } }

/**
 * Jon (2026-12-03): "a ball bouncing outside the table i want to head it bounce off the ground you can just use our hard
 * ball hits for that". The rules stop a ball as it reaches the floor (an 'offTable' event); from there its bounces on the
 * floor are played from the hard ball-ball recordings (data/audio.json ball), each one sooner and quieter than the last:
 * the speed going down is the speed coming up times floorBounce.restitution, and the time in the air between two
 * landings is 2 v / g. Never for a ball left lying on a rail (it did not fall).
 * @param {{speed:number, flat?:number, rail?:boolean}} e   the 'offTable' event
 */
export function playFloorBounces(e) {
  const k = cfg && cfg.floorBounce, c = cfg && cfg.ball, list = (buffers.ball || []).filter(Boolean);
  if (!k || !c || !list.length || !ctx || !master || level() === 0 || e.rail) return;
  const flat = typeof e.flat === 'number' ? e.flat : 0;
  let v = Math.sqrt(Math.max(0, e.speed * e.speed - flat * flat)), t = ctx.currentTime, last = -1;
  // item 32 (Jon, 2026-12-02: "Do the ball falling on the ground too sure"): the bounces come from where the ball
  // landed too, heard from the camera, as the recordings do (one panner for the whole run of bounces)
  const place = k.directional === false ? null : placedAt(e), out = place || master;
  if (place) { place.connect(master); stats.lastFloorAt = { side: sideOf(place.userX, place.userY, place.userZ) }; }
  let left = 0;
  for (let n = 0; n < k.maxBounces && v > k.quietSpeed; n++) {
    const s = Math.max(0, Math.min(1, (v - k.quietSpeed) / (k.fullSpeed - k.quietSpeed)));
    let i = Math.floor(Math.random() * list.length);   // which recording: variety only, never the same twice running
    if (list.length > 1 && i === last) i = (i + 1) % list.length;
    last = i;
    const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = list[i];
    src.playbackRate.value = (k.rateLow + (k.rateHigh - k.rateLow) * s) * (1 + (Math.random() * 2 - 1) * cfg.rateJitter);
    filter.type = 'lowpass'; filter.frequency.value = k.dullHz * Math.pow(k.sharpHz / k.dullHz, s); filter.Q.value = 0.5;
    gain.gain.value = k.gain * Math.pow(s, k.curve);
    src.connect(filter); filter.connect(gain); gain.connect(out);
    src.start(t);
    left++;
    src.onended = () => { src.disconnect(); filter.disconnect(); gain.disconnect(); if (--left === 0 && place) place.disconnect(); };
    stats.played.floor++;
    v *= k.restitution;
    t += 2 * v / 9.81;
  }
  if (left === 0 && place) place.disconnect();   // too soft for any bounce
}

const EVENT_SOUND = { ballBall: playBallHit, cushion: playCushionHit, cueStrike: playCueStrike, pocket: playPocketDrop, tableBounce: playBounce, railBounce: playRailLand };

/**
 * Plays the sounds for one tick's events from the rules. A break makes dozens of hits in a tick,
 * so only the hardest few are played.
 * @param {import('../rules/types.js').GameEvent[]} events
 */
export function playEvents(events) {
  if (!cfg || !ctx || level() === 0) return;
  const hits = events.filter(e => EVENT_SOUND[e.type] && typeof e.speed === 'number');
  if (hits.length > cfg.maxPerTick) hits.sort((a, b) => b.speed - a.speed).length = cfg.maxPerTick;
  for (const e of hits) EVENT_SOUND[e.type](e.type === 'pocket' ? Math.max(e.speed, 0.3) : e.speed);
  for (const e of events) if (e.type === 'offTable') { playFloorBounces(e); playOffTable(e); }
}

/**
 * Whether the title's quiet game may sound now: recordings loaded, the sound running (the browser lets it only after a
 * click or key) and audible (not muted, the tab not hidden).
 * @returns {boolean}
 */
export function demoSoundOn() { return !!(cfg && ctx && ctx.state === 'running' && level() > 0); }

const EVENT_KIND = { ballBall: 'ball', cushion: 'cushion', cueStrike: 'cue', pocket: 'pocket', tableBounce: 'bounce', railBounce: 'railLand' };

/**
 * The title screen's game of two computers (titleDemo.js): one tick's hits played quietly in the background, each at
 * data/audio.json titleDemo.gain times its normal loudness, at most titleDemo.maxPerTick at once. Never an off-the-table
 * sound and never the win cheer. Silent whenever every sound is (sound off, ?mute=1, the tab hidden).
 * @param {import('../rules/types.js').GameEvent[]} events
 */
export function playDemoEvents(events) {
  // only while the sound is really running: before the first click the browser holds the sound back, and hits started
  // then would all sound at once on that click
  if (!demoSoundOn()) return;
  const d = cfg.titleDemo || { gain: 0.22, maxPerTick: 3 };
  const hits = events.filter(e => EVENT_KIND[e.type] && typeof e.speed === 'number');
  if (hits.length > d.maxPerTick) hits.sort((a, b) => b.speed - a.speed).length = d.maxPerTick;
  for (const e of hits) play(EVENT_KIND[e.type], e.type === 'pocket' ? Math.max(e.speed, 0.3) : e.speed, d.gain);
}

// ---------------------------------------------------------------------------------------------------
// Item 113: the rolling sound (data/audio.json rolling). The fastest few balls rolling on the felt each get a voice:
// short random bits of the rolling loops, blended into each other with fades so the roll never repeats the same way.
// A voice is louder and a touch higher the faster its ball rolls, and fades out as the ball stops, leaves the felt
// (in the air, on a rail top) or drops into a pocket. The view side reads the balls; nothing here changes the rules.

/** @type {Map<number, {gain: GainNode, next: number, speed: number}>} ball id -> voice */
const rollVoices = new Map();

/**
 * Called every drawn frame with the balls as they are now.
 * @param {import('../rules/types.js').Ball[]} balls
 * @param {number} radius   the balls' radius in metres (a ball on the felt has its centre this high)
 * @param {number} [scale]   times the normal loudness (the title's quiet game: data/audio.json titleDemo.rollGain; 1 in the game)
 */
export function updateRolling(balls, radius, scale = 1, railTop = -1) {
  const k = cfg && cfg.rolling, list = (buffers.rolling || []).filter(Boolean);
  // item 31: a ball rolling along the wooden rail top gets the wooden roll (data/audio.json railRolling) instead
  const w = cfg && cfg.railRolling, woodList = (buffers.railRolling || []).filter(Boolean);
  const onWood = b => railTop > 0 && w && woodList.length && Math.abs(b.y - (railTop + radius)) <= k.onFeltTolerance;
  if (!k || !ctx || !master || !list.length || level() === 0 || hidden) { stopRolling(); return; }
  const now = ctx.currentTime;
  const rolling = [];
  for (const b of balls) {
    if (b.where !== 'table' || !b.moving) continue;
    const wood = onWood(b);
    if (!wood && Math.abs(b.y - radius) > k.onFeltTolerance) continue;
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > k.quietSpeed) rolling.push({ id: b.id, sp, wood });
  }
  rolling.sort((a, b) => b.sp - a.sp); rolling.length = Math.min(rolling.length, k.maxVoices);
  const keep = new Set(rolling.map(r => r.id));
  for (const [id, v] of rollVoices) if (!keep.has(id)) fadeVoice(id, v);
  for (const r of rolling) {
    const s = Math.max(0, Math.min(1, (r.sp - k.quietSpeed) / (k.fullSpeed - k.quietSpeed)));
    let v = rollVoices.get(r.id);
    if (!v) { const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(master); v = { gain, next: now + 0.02, speed: s }; rollVoices.set(r.id, v); stats.rolling++; }
    v.speed = s; v.wood = r.wood;
    if (v.next < now) v.next = now + 0.02;   // after a stall (a slow frame), start again from now, not in the past
    v.gain.gain.setTargetAtTime((r.wood ? w.gain : k.gain) * Math.pow(s, k.curve) * scale, now, 0.05);
    while (v.next < now + 0.25) {   // keep the bits queued a little ahead
      const L = v.wood ? woodList : list, kk = v.wood ? w : k;
      const buf = L[Math.floor(Math.random() * L.length)], src = ctx.createBufferSource(), env = ctx.createGain();
      const rate = kk.rateLow + (kk.rateHigh - kk.rateLow) * v.speed, len = k.bit + 2 * k.fade, t = v.next;
      src.buffer = buf; src.loop = true; src.playbackRate.value = rate;
      env.gain.value = 0;   // a gain starts at 1: without this every join blips
      env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + k.fade);
      env.gain.setValueAtTime(1, t + k.fade + k.bit); env.gain.linearRampToValueAtTime(0, t + len);
      src.connect(env); env.connect(v.gain);
      src.start(t, Math.random() * buf.duration); src.stop(t + len + 0.02);
      src.onended = () => { src.disconnect(); env.disconnect(); };
      v.next += k.bit + k.fade;
    }
  }
}

/** Fades one rolling voice out and lets it go. */
function fadeVoice(id, v) {
  rollVoices.delete(id);
  if (!ctx) return;
  v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
  setTimeout(() => v.gain.disconnect(), 400);
}

// Jon's own win cheer (data/audio.json win), played when the win card comes up on the winner's screen.
/** @type {AudioBufferSourceNode|null} */
let winNow = null;
/** Plays the win cheer once (a cheer already playing is stopped first). */
export function playWin() {
  const k = cfg && cfg.win, buf = (buffers.win || [])[0];
  if (!k || !buf || !ctx || !master || level() === 0) return;
  stopWin();
  const src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf; g.gain.value = k.gain; src.connect(g); g.connect(master); src.start();
  src.onended = () => { src.disconnect(); g.disconnect(); if (winNow === src) winNow = null; };
  winNow = src; stats.win = (stats.win || 0) + 1;
}
/** Stops the win cheer (a new rack, the table closing). */
export function stopWin() { if (winNow) { try { winNow.stop(); } catch (e) { /* already ended */ } winNow = null; } }

/** Every rolling voice fades out (a table closing, sound off, the tab hidden). */
export function stopRolling() { for (const [id, v] of rollVoices) fadeVoice(id, v); }

/** @param {boolean} m */
export function setMuted(m) { muted = m; apply(); }
/** @param {number} v 0 to 1 */
export function setVolume(v) { volume = Math.max(0, Math.min(1, v)); apply(); }
export function isMuted() { return muted || forcedMute; }
export function isForcedMute() { return forcedMute; }
/** For window.GAME.debug. */
export function audioState() {
  return { volume, muted, forcedMute, hidden, level: level(), context: ctx ? ctx.state : 'none', loaded: stats.loaded, failed: stats.failed, played: { ...stats.played, rolling: stats.rolling, win: stats.win || 0 }, rolling: rollVoices.size, lastOffTable: stats.lastOffTable, lastOffTableAt: stats.lastOffTableAt || null, lastFloorAt: stats.lastFloorAt || null, ear: { pos: ear.pos.slice(), fwd: ear.fwd.slice() },
    music: { wanted: musicWanted, playing: !!musicNow, loaded: !!musicBuf, loop: musicEdges ? { ...musicEdges } : null, level: musicNow ? musicNow.gain.gain.value : 0 } };
}
