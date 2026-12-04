// The table screen. It joins the rules, the view and the input.
// mode 'practice': one player, no opponent. mode 'match': 8-ball for two players taking turns at this PC.
// mode 'online': 8-ball against a friend on another PC (online.js connects; this file plays the table).
//
// How online play stays in step (both PCs run the same rules, see HANDOFF.md):
// - Every action (place, shoot) gets a number (seq) in its game and is applied on both PCs in that order.
// - Online, the rules are stepped only while balls roll or when an action is applied; a resting table does not
//   tick. So both PCs make exactly the same ticks, whatever their frame rate or the network delay. An action that
//   arrives while this PC's balls still roll waits until they have settled.
// - Each time an action has come to rest, the host sends the state's fingerprint (hashState). If the friend's is
//   different, the friend takes over the host's whole state (the host's state is the final word).
// - The shooter sends the cue (aim, power, hit point, cue angle, cue ball in hand) about 12 times a second; the
//   other PC draws it from that, smoothed.
// - Up to four players (item 42 stage 3; on every table since item 75): the host's PC is the hub. A friend sends its actions,
//   cue and rematch press to the host; the host takes each action in its order and sends it on to all the others,
//   so every PC applies the same actions in the same order. The host's hash goes to every friend. When a friend is
//   away on their turn, the host waits (awayCheck) and then sends the rules' 'skip' action for them.
// - The nudge (item 41, W A S D while the balls roll) happens in the middle of a roll, so it cannot wait for a rest
//   like the other actions. Each PC turns the key into a table way from its own camera. The host is the referee:
//   the host's own nudge, and the friend's (sent as nudgeAsk), are applied on the host's
//   next rolling tick if the rules allow them; the host then tells the friend the tick (nudge message). The friend
//   applies it at that same tick: if the friend is not there yet it waits for it, and if the friend is already past
//   it, the friend plays the roll again from the strike (a copy kept at the strike) with the nudge in it, up to
//   where it was. So both PCs end on the same state. If that cannot be done (it is too late), the friend asks for
//   the host's state as after any difference.
import * as rules from './rules/index.js';
import { buildTable, createGame, step, firstContact, previewShot, canPlaceCue, hashState, cloneState, runReplay } from './rules/index.js';
import { shortLines } from './rules/preview.js';
import { createGameView } from './view/gameView.js';
import { createHoverAhead } from './hoverAhead.js';
import { createConfetti } from './view/confetti.js';
import { createPowerGauge3d } from './view/powerGauge3d.js';
import { playEvents, updateRolling, stopRolling, playWin, stopWin, playRack, setListener } from './audio/audio.js';
import { make } from './net/protocol.js';
import { ballPaint, lookForGame } from './view/textures.js';

const TICK = 1 / 60;
const AIM_HELP = ['short', 'full', 'none'];
/** The longest line of help text (while the cue is drawn); item 61 keeps room for it under the message line from above. */
const POWER_HINT = 'Power: move the mouse back to draw the cue · Left click: shoot · Right click (hold): aim · Cue ball picture or W A S D: where the tip hits · Wheel: raise cue';

/**
 * What online.js gives the table in online mode.
 * @typedef {Object} OnlineLink
 * @property {number} side               0 host, 1 to 3 a friend (only the 12-foot table has more than one friend)
 * @property {string} code
 * @property {import('./net/protocol.js').MatchSettings} settings
 * @property {number} game              the game number to start with
 * @property {Object} opts              createGame options of that game
 * @property {Object|null} resume       carry on from here: {game, opts, state, seq, queue, rematch} (a saved match or a 'resume' message)
 * @property {Object} timing            data/net.json
 * @property {(msg:Object) => boolean} send          friend: to the host; host: to every connected friend
 * @property {(p:number, msg:Object) => boolean} sendTo      host: to friend p
 * @property {(p:number, msg:Object) => boolean} sendExcept  host: to every connected friend but p (passing p's message on)
 * @property {() => boolean} up         friend: the host is connected; host: at least one friend is connected
 * @property {(p:number) => boolean} seatUp    player p is connected now
 * @property {(p:number) => boolean} seatLeft  player p left on purpose
 * @property {(p:number, ms:number, skipping:boolean[]) => void} setWait   host: the table waits ms more for player p (-1: nobody)
 * @property {() => number[]} rematchSeats      host, at a rematch: leave out players who are away; map[old] = new player or -1
 * @property {() => string} statusText  a plain line about the connection when it is not up, else ''
 * @property {() => void} leave         the player left on purpose (Title)
 * @property {(snap:Object|null) => void} save   host: keep this snapshot to resume after a crash (null clears it)
 * @property {(p:number) => boolean} isCpu      item 26: player p is a computer player (the host's PC plays for it)
 */

/**
 * @param {Object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {{table:Object, physics:Object}} o.data
 * @param {Object} o.controls            data/controls.json
 * @param {ReturnType<import('./input/input.js').createInput>} o.input
 * @param {Object} o.hud                 the elements of the HUD (see main.js)
 * @param {() => void} o.onExit
 * @param {'practice'|'match'|'online'} [o.mode]
 * @param {''|'bar'|'tournament'} [o.rules]        local match only (item 84): Bar Rules or Tournament Rules (online: the
 *                                                  lobby setting); '' or missing: the old foulRule and noHitFoul below
 * @param {'anywhere'|'behindLine'} [o.foulRule]   match only, without o.rules: where the cue ball may go after a foul
 * @param {boolean} [o.noHitFoul]                   local match only: the cue ball hitting nothing is a foul (online: the lobby setting)
 * @param {boolean} [o.nudge]                       local match only: the T nudge is on (online: the lobby setting; practice: its button)
 * @param {boolean} [o.ballsBack]                   local match only: false keeps balls shot off the table off (item 46; online: the lobby setting)
 * @param {OnlineLink} [o.online]                   online only
 * @param {{quality?:'low'|'medium'|'high', felt?:string, table?:string, cue?:string}} [o.look]   this player's picture settings (never sent;
 *        item 166: table, cue: their table look and cue stick)
 * @param {Object} [o.tracks]                       data/tracks.json: the tracks hard shots leave on the felt (drawing only)
 * @param {Object} [o.bot]                          data/bot.json: the computer player's numbers (item 26)
 * @param {{settings:import('./net/protocol.js').MatchSettings, computers:number}} [o.vsCpu]   item 26, "Play the computer" at
 *        this PC: the panel's match settings, and how many computer players (1 to 3 on every table, item 75). You are
 *        player 1; the computer players are players 2 to 4.
 * @param {string} [o.size]                         the local match: the table size (?size= for a test run wins)
 * @param {number} [o.practiceRack]                 item 75, practice only: 15 or 29 balls on the table (29: the 4 player rack)
 */
export function startPractice(o) {
  const { data, controls, input, hud } = o;
  const online = o.mode === 'online' && o.online ? o.online : null;
  const isMatch = o.mode === 'match' || !!online;
  // item 26: "Play the computer" at this PC: a local match with the panel's settings, computer players in seats 2 to 4
  const vsCpu = !online && o.mode === 'match' && o.vsCpu ? o.vsCpu : null;
  const cpuSettings = vsCpu ? vsCpu.settings : null;
  let me = online ? online.side : vsCpu ? 0 : -1;    // online: this PC's player (0 the host, 1 to 3 a friend); it can change at a rematch
  // item 42 stage 1: 3 or 4 players at this PC (a hidden test mode); stage 3: online, up to 4 players (the number of
  // players comes with the game's options). Item 75: 3 and 4 players on every table size, online and against the
  // computer (1 to 3 computer players on every table).
  const onlinePlayers = opts => (opts && (opts.players === 3 || opts.players === 4) ? opts.players : 2);
  const cpuCount = vsCpu ? Math.max(1, Math.min(3, vsCpu.computers | 0)) : 0;
  const players = online ? onlinePlayers(online.opts) : vsCpu ? 1 + cpuCount : (o.players === 3 || o.players === 4) ? o.players : 2;
  // online, the names, lines and rematch of up to four players: on the 12-foot table (also with 2 players, as before
  // item 75) and, item 75, when the table opens on a game of 3 or 4 players on any table (a rematch there that leaves
  // only 2 keeps them). A 2 player match on the 7, 8 and 9-foot tables keeps its own ("You", "Your friend").
  const bigOnline = !!online && (String(online.opts.size) === rules.BIG_SIZE || onlinePlayers(online.opts) > 2);
  /** Item 26: player p is a computer player. Online the host's roster says so; at this PC, every player but you. */
  const isCpu = p => (online ? !!(online.isCpu && online.isCpu(p)) : !!vsCpu && p > 0 && p < players);
  /** "Computer", or "Computer 1" to "Computer 3" when the game has more than one. */
  function cpuName(p, n) {
    const list = [];
    for (let q = 0; q < n; q++) if (isCpu(q)) list.push(q);
    return list.length > 1 ? 'Computer ' + (list.indexOf(p) + 1) : 'Computer';
  }
  /** The players' names in the lines ("You", "Player 3"), and on the match bar ("Player 3 (you)" online on the 12-foot table). */
  let NAMES = [], BAR = [];
  /** @param {number} n  players in the game now */
  function setNames(n) {
    if (online && !bigOnline) {
      NAMES = me === 0 ? ['You', isCpu(1) ? cpuName(1, 2) : 'Your friend'] : ['Your friend', 'You']; BAR = NAMES.slice(); return;
    }
    if (bigOnline) {
      NAMES = []; BAR = [];
      for (let p = 0; p < n; p++) {
        const c = isCpu(p) ? cpuName(p, n) : '';
        NAMES.push(p === me ? 'You' : c || 'Player ' + (p + 1)); BAR.push(c || 'Player ' + (p + 1) + (p === me ? ' (you)' : ''));
      }
      return;
    }
    if (vsCpu) { NAMES = []; for (let p = 0; p < n; p++) NAMES.push(p === 0 ? 'You' : cpuName(p, n)); BAR = NAMES.slice(); return; }
    NAMES = ['Player 1', 'Player 2', 'Player 3', 'Player 4'].slice(0, isMatch ? n : 2); BAR = NAMES.slice();
  }
  setNames(players);
  /** The verb that goes with a player's name ("You win", "Your friend wins"). */
  const says = (p, other, you) => NAMES[p] + ' ' + (NAMES[p] === 'You' ? you : other);
  const FOULS = {
    scratch: 'the cue ball went in a pocket', cueOffTable: 'the cue ball left the table', noHit: 'the cue ball hit nothing',
    wrongBall: 'the wrong ball was hit first', noCushion: 'no ball reached a cushion after the hit', ballOffTable: 'a ball left the table',
    eightEarly: 'the 8 went in too early (it is back on the table)',   // the big table (item 42)
  };
  /** The kinds of ball by the names on the match bar (white spots and checker: the big table, item 42). */
  const KIND_NAMES = { solid: 'solids', stripe: 'stripes', spots: 'white spots', checker: 'checker' };
  const ENDS = {
    eight: 'sank the 8', eightEarly: 'sank the 8 too early', eightOnFoul: 'sank the 8 on a foul', eightOffTable: 'knocked the 8 off the table',
  };
  let message = '';            // the small text line: a foul, or who is to shoot
  // test only (look stage): ?view=top ?look=break|pot|rail|raised ?freeze=seconds ?cam=name
  // (picture quality and felt colour come from the settings in o.look; main.js lets ?quality= and ?felt= win for a test run)
  // test only: ?size=7|8|9 (practice and the local match), ?speed=N (online: the clock runs N times faster)
  const testQ = new URLSearchParams(location.search);
  const TABLE_SIZES = ['7', '8', '9', '12'];
  const testSize = TABLE_SIZES.includes(testQ.get('size')) ? testQ.get('size') : '';
  // item 65: the practice table's size can also come from the settings screen (o.tableSize), and change while it is open
  // (setTableSize); ?size= still wins at the start, for test runs
  const practiceSize = !isMatch && TABLE_SIZES.includes(o.tableSize) ? o.tableSize : '';
  // (the hidden 3 and 4 player test mode is on the 12-foot table unless ?size= says another, item 75)
  let size = online ? String(online.opts.size) : vsCpu ? String(cpuSettings.size) : (testSize || practiceSize || o.size || (players > 2 ? rules.BIG_SIZE : data.table.defaultSize));
  // item 75: the practice table racks 15 or 29 balls (the settings screen's "Balls on the table", o.practiceRack); 29 is
  // the 4 player rack (a practice game with players 4: no turns, no fouls, no winner). A match racks for its players;
  // the hidden test mode ?players=3|4 keeps its own rack. ?rack=15|29 is a test switch that wins at the start (not saved).
  const RACK_COUNTS = [15, 29];
  const testRack = RACK_COUNTS.includes(Number(testQ.get('rack'))) ? Number(testQ.get('rack')) : 0;
  let rackPlayers = isMatch || players > 2 ? players : (testRack || o.practiceRack) === 29 ? 4 : 2;
  /** The balls of the rack (the cue ball not counted): 15, 22 or 29. */
  const rackCount = () => (rackPlayers === 4 ? 29 : rackPlayers === 3 ? 22 : 15);
  let ballCount = rackPlayers === 4 ? 30 : rackPlayers === 3 ? 23 : 16;   // the cue ball included
  const testSpeed = Math.max(1, Math.min(20, Number(testQ.get('speed')) || 1));
  // item 62: the ball size. Online: the host's lobby setting (in the game's options; a match kept from before has none:
  // normal). Practice: the settings screen's "Practice table" choice (o.ballSize), which can change while the table is
  // open (setBallSize). ?balls=normal|small|tiny|big|huge (practice and the local match) is a test switch that wins at the start.
  // Item 66 added big and huge.
  const BALL_SIZES = ['normal', 'small', 'tiny', 'big', 'huge'];
  const testBalls = BALL_SIZES.includes(testQ.get('balls')) ? testQ.get('balls') : '';
  let ballSize = online ? (BALL_SIZES.includes(online.opts.ballSize) ? online.opts.ballSize : 'normal')
    : vsCpu ? (BALL_SIZES.includes(cpuSettings.ballSize) ? cpuSettings.ballSize : 'normal')
    : (testBalls || (BALL_SIZES.includes(o.ballSize) ? o.ballSize : 'normal'));
  let geom = buildTable(data, size, ballSize);
  const picture = o.look || {};
  // items 52 and 55: this player's look for the balls (never sent); it can change while the table is open (setBallLook)
  let ballLook = picture.balls || null;
  const makeView = () => createGameView(o.canvas, geom, data, controls, { quality: picture.quality, felt: picture.felt, tableLook: picture.table, cueLook: picture.cue, tracks: o.tracks, ballCount, ballLook });
  let view = makeView();
  // item 157: the hover camera's look ahead (hoverAhead.js): this player's own shot played to its end on a copy at the
  // strike, so view/hoverCam.js can frame the whole roll once. data/controls.json camera.hover.enabled false: none of it
  const hoverAhead = controls.camera.hover && controls.camera.hover.enabled ? createHoverAhead(data, controls.camera.hover) : null;
  // item 106: gold confetti for a win on this screen, behind every button and card (last in #hud, z-index -1)
  const CONFETTI = { low: 350, medium: 550, high: 800 };
  const confetti = createConfetti(/** @type {HTMLElement} */ (document.getElementById('hud')), { count: CONFETTI[view.info().quality] || 550 });
  // item 136: the power gauge in 3D, drawn into the flat gauge's box (data/controls.json power3d; off: the flat gauge)
  const gauge3d = controls.power3d && controls.power3d.enabled ? createPowerGauge3d({ root: hud.power, cfg: controls.power3d, quality: view.info().quality }) : null;
  input.setTable(true);
  let prev = new Float32Array(ballCount * 3);
  const phys = data.physics;
  const allowTop = online ? online.settings.allowTop !== false : vsCpu ? cpuSettings.allowTop !== false : true;

  /** @type {import('./rules/types.js').GameState} */
  let state;
  let record = { opts: null, shots: [] };
  let gameNo = 0;              // games started on this table (the computer player's turn is known by it)
  let yaw = 0;                 // 0 aims down the table toward the rack; positive turns right
  let aimHelp = online ? Math.max(0, AIM_HELP.indexOf(online.settings.aimHelp)) : vsCpu ? Math.max(0, AIM_HELP.indexOf(cpuSettings.aimHelp)) : AIM_HELP.indexOf('full');   // Jon (2026-12-02): full by default
  // Item 18 (Jon, 2026-12-02: "if the host select full aim we should be able to select short or none still"): in a match
  // the host's (or the Play the computer panel's) aim help is the most a player may have; each player can pick less for
  // themselves with the Aim help button. It only changes what this PC draws, never the shot.
  const AIM_LEVEL = { none: 0, short: 1, full: 2 };
  /** @returns {string[]} the aim help choices this player may pick, in the button's order */
  function aimHelpChoices() {
    const cap = online ? online.settings.aimHelp : vsCpu ? cpuSettings.aimHelp : 'full';
    const top = AIM_LEVEL[cap] === undefined ? 2 : AIM_LEVEL[cap];
    return AIM_HELP.filter(n => AIM_LEVEL[n] <= top);
  }
  /** @param {number} i the aim help now (index into AIM_HELP) @returns {number} the next one this player may pick */
  function nextAimHelp(i) {
    const ok = aimHelpChoices();
    for (let k = 1; k <= AIM_HELP.length; k++) { const n = AIM_HELP[(i + k) % AIM_HELP.length]; if (ok.includes(n)) return AIM_HELP.indexOf(n); }
    return i;
  }
  let acc = 0, last = 0, running = true;
  /** @type {import('./rules/types.js').Action[]} */
  let pending = [];
  let ghost = null;            // the cue ball in hand
  let viewBeforePlace = null;
  /** @type {import('./rules/types.js').GameEvent[]} */
  let lastEvents = [];
  let eventCount = 0;
  let debugPull = -1;          // test only: a pull to show instead of the mouse's
  let testHidden = false;      // test only: the table acts as if its tab were hidden (item 49)
  let soundCalls = 0;          // test only: how many ticks handed their events to the sound
  // item 49: the tab was hidden (the table does not move then), and it came back with the other player's actions waiting
  let wasHidden = false, catchUp = false;
  const onVisibility = () => { if (document.hidden) wasHidden = true; };
  document.addEventListener('visibilitychange', onVisibility);
  let skipping = false;        // item 49: the waiting shots are being worked through at once: no sounds, no drops, no jolts
  const testLook = { yaw: 0, down: 0 };   // test only: a turn and tilt of the waiting player's standing view, added on the next frame (as the mouse would)
  let testOwnCue = false;   // test only (item 166): draw this player's own cue stick even on another player's turn, for pictures

  function savePrev() {
    for (let i = 0; i < state.balls.length && i < ballCount; i++) { const b = state.balls[i]; prev[i * 3] = b.x; prev[i * 3 + 1] = b.y; prev[i * 3 + 2] = b.z; }
  }
  /** Starts a game from createGame options. */
  function newGame(opts) {
    gameNo++;
    state = createGame(data, opts);
    record = { opts, shots: [] };
    yaw = 0; pending = []; ghost = null; acc = 0;
    if (viewBeforePlace) { view.setMode(viewBeforePlace); viewBeforePlace = null; }
    savePrev(); view.snapCamera(); view.clearTracks();
    if (isMatch) message = says(state.turn, 'breaks', 'break');
    if (state.phase === 'place') startPlacing();
    // item 86: the start of a game of a match with the nudge on (a rematch too). Item 84: the game's own nudge record
    // decides (a Tournament game never has one, whatever opts.nudge says)
    startNudgeNote(isMatch && opts.nudge === true && !!state.nudge);
  }
  // item 22: practice racks again by itself once every numbered ball is down; seconds left until then (0 = not waiting)
  let autoRackIn = 0;
  /** A fresh rack. In a match `breaker` says who breaks (the winner of the last game); without it, a coin flip. */
  function rack(breaker) {
    autoRackIn = 0;
    view.stopRackAnim();   // a rack without the show (a match, a new table) never keeps an old show going
    // ?seed=N (test only, practice and the local match): the same rack every time, so pictures can be compared (item 79)
    const testSeed = Number(testQ.get('seed')) >>> 0;
    const opts = { size, seed: testSeed || (Date.now() % 4294967296) >>> 0, mode: isMatch ? 'match' : 'practice' };
    // item 84: the rule set; an old test address without ?rules= keeps the two old settings
    const ruleSet = o.rules === 'bar' || o.rules === 'tournament' ? o.rules : '';
    if (isMatch) {
      if (ruleSet) opts.rules = ruleSet; else { opts.foulRule = o.foulRule || 'anywhere'; opts.noHitFoul = o.noHitFoul === true; }
      if (breaker === 0 || breaker === 1) opts.breaker = breaker;
    }
    // item 42: 3 or 4 players (also practice: the bigger rack; item 75: practice's "Balls on the table: 29"); a rematch on
    // the big table keeps the turn order, the winner breaks
    if (rackPlayers > 2) opts.players = rackPlayers;
    if (isMatch && state && state.order && typeof breaker === 'number' && breaker >= 0) { opts.order = state.order.slice(); opts.breaker = breaker; }
    // practice: a new rack keeps the button's choice; item 84: Tournament Rules have no nudge
    if (isMatch ? o.nudge === true && ruleSet !== 'tournament' : practiceNudge) opts.nudge = true;
    // item 46: balls shot off the table go back on. Practice has no button for it (the row would not fit on one line at
    // 800 px wide), so practice always uses the default, on; the local match: on unless ?offtable=stay
    if (isMatch ? o.ballsBack !== false : true) opts.ballsBack = true;
    if (ballSize !== 'normal') opts.ballSize = ballSize;   // item 62
    newGame(opts);
  }
  /**
   * Practice racks again (the auto rack of item 22, the R key, the Rack button): the rack as always, then the wooden
   * triangle's show round it (Jon, 2026-12-02; drawing only, the rules' state is the same with or without it). No shot
   * can be taken until it has lifted away; pressed again during it, the show starts over round the new rack.
   */
  function rerackPractice() {
    rack();
    if (!isMatch && view.playRackAnim(state.balls)) playRack(controls.rackAnim.drop.sec);   // item 28: its rattle
  }
  /**
   * Item 62, the practice table only: balls of another size. The table and its balls are drawn again for that size
   * (a new view: the cushion's nose follows the ball size) and the practice table is racked at once.
   * @param {'normal'|'small'|'tiny'|'big'|'huge'} name
   * @returns {boolean}
   */
  function setBallSize(name) {
    if (!running || isMatch || !BALL_SIZES.includes(name) || name === ballSize) return false;
    ballSize = name;
    rebuildPractice();
    return true;
  }
  /**
   * Item 65, the practice table only: the table at another size ('7', '8', '9' or '12'), drawn again and racked at once
   * the same way as a new ball size, with the rack chosen (item 75: 15 or 29 balls on every table).
   * @param {string} name
   * @returns {boolean}
   */
  function setTableSize(name) {
    if (!running || isMatch || !TABLE_SIZES.includes(name) || name === size) return false;
    size = name;
    rebuildPractice();
    return true;
  }
  /**
   * Item 75, the practice table only: 15 or 29 balls on the table (29: the 4 player rack). The table is drawn again for
   * that many balls and racked at once, the same way as a new table size. (Not in the hidden 3 and 4 player test mode.)
   * @param {number} n  15 or 29
   * @returns {boolean}
   */
  function setRackCount(n) {
    if (!running || isMatch || players > 2 || !RACK_COUNTS.includes(n) || n === rackCount()) return false;
    rackPlayers = n === 29 ? 4 : 2;
    ballCount = rackPlayers === 4 ? 30 : 16;
    prev = new Float32Array(ballCount * 3);
    pvKey = new Float64Array(5 + ballCount * 4); pvNew = new Float64Array(5 + ballCount * 4);
    rebuildPractice();
    return true;
  }
  /** The practice table drawn again for its ball and table size, and racked. */
  function rebuildPractice() {
    const mode = viewBeforePlace || view.getMode();
    viewBeforePlace = null;
    view.dispose();
    geom = buildTable(data, size, ballSize);
    view = makeView();
    view.setMode(mode);
    if (testQ.get('cam')) view.setDebugCamera(/^[-\d.,]+$/.test(testQ.get('cam')) ? testQ.get('cam').split(',').map(Number) : testQ.get('cam'));
    pvLast = null; pvState = null;
    rack();
    showButtons();
  }
  /** Item 69: a strip button's value (the gold word after "View:", "Aim help:", "Nudge:"). */
  function setBtnValue(btn, value) {
    const b = btn && (btn.querySelector('.val b') || btn.querySelector('.val'));
    if (b && b.textContent !== value) b.textContent = value;
  }
  function showButtons() {
    setBtnValue(hud.aimHelpBtn, AIM_HELP[aimHelp]);
    const top = view.getMode() === 'top';
    setBtnValue(hud.viewBtn, top ? 'above' : 'behind');
    const use = hud.viewBtn.querySelector('use');
    if (use && use.getAttribute('href') !== (top ? '#i-table' : '#i-eye')) use.setAttribute('href', top ? '#i-table' : '#i-eye');
    showNudgeBtn();
  }
  // ---- the nudge (item 41, W A S D while the balls roll): on in this game when the state has its nudge record
  let practiceNudge = false;   // practice: the button's choice, kept for the next rack
  const nudgeOn = () => !!(state && state.nudge);
  function showNudgeBtn() {
    if (!hud.nudgeBtn) return;
    setBtnValue(hud.nudgeBtn, nudgeOn() ? 'ON' : 'OFF');   // Jon, 2026-12-03: capitals
  }
  const nudgeStats = { pressed: 0, asked: 0, rollbacks: 0, waited: 0, heals: 0 };
  /** Every nudge the rules took on this PC, once each: "game:action:tick:player" -> its direction. */
  const nudgesSeen = new Map();
  function noteNudges(events, t) {
    for (const e of events) if (e.type === 'nudge') nudgesSeen.set((online ? sync.game : 0) + ':' + (online ? sync.applied : 0) + ':' + t + ':' + e.player, e.dirX + ',' + e.dirZ);
  }
  /**
   * W A S D was pressed while not aiming: a nudge the way the key points on the screen. It does nothing at all
   * unless a shot is in play and the rules would take it from this player.
   * @param {'up'|'down'|'left'|'right'} way
   */
  function pressNudge(way) {
    if (!nudgeOn() || state.phase !== 'rolling') return false;
    // the local match has one keyboard: it nudges for the shooter; against the computer it is always you (item 26)
    const by = online ? me : vsCpu ? 0 : isMatch ? state.turn : 0;
    if (!rules.canNudge(state, by)) return false;
    const d = view.screenWayToTable(way);
    nudgeStats.pressed++;
    if (!online) { pending.push({ type: 'nudge', by, dirX: d.dirX, dirZ: d.dirZ }); return true; }
    if (me === 0) { sync.nudgeAsks.push({ seq: sync.applied, by: 0, dirX: d.dirX, dirZ: d.dirZ }); return true; }
    nudgeStats.asked++;
    return online.send(make.nudgeAsk(sync.game, sync.applied, d.dirX, d.dirZ));
  }
  // ---- item 86: the nudge note. A game of a match with the nudge on (online, the local match with ?nudge=1, against
  // the computer; never practice) starts with a small bubble that says how the nudge works. It shows for
  // NUDGE_NOTE_SEC seconds of the table being on screen, fades, and is gone; it takes no click and stops nothing.
  const NUDGE_NOTE = 'Nudges are on: after a shot, press W A S D to shove the table. One nudge each per shot.';
  const NUDGE_NOTE_HTML = '<b>Nudges are on:</b> after a shot, press <b>W A S D</b> to shove the table. One nudge each per shot.';
  const NUDGE_NOTE_SEC = 6, NUDGE_NOTE_FADE = 0.6;
  const nudgeNote = { on: false, t: 0, shows: 0 };   // shows: how many times it was shown (test only)
  /** Shows the note (a new game with the nudge on) or takes it away (any other new game). */
  function startNudgeNote(show) {
    const el = hud.nudgeNote;
    if (!el) return;
    if (!show) { if (nudgeNote.on) endNudgeNote(); return; }
    el.innerHTML = NUDGE_NOTE_HTML;
    el.classList.remove('fade');
    el.hidden = false;
    nudgeNote.on = true; nudgeNote.t = 0; nudgeNote.shows++;
    bar.key = '';   // lay the screen out again with the note in its place
  }
  function endNudgeNote() {
    const el = hud.nudgeNote;
    nudgeNote.on = false;
    if (!el) return;
    el.hidden = true; el.classList.remove('fade'); el.textContent = '';
    for (const p of ['left', 'right', 'top', 'bottom', 'maxWidth', 'translate']) el.style[p] = '';
    hud.hint.style.visibility = '';
    bar.key = '';
  }
  /** Every picture while it shows: the time, then the fade, then gone. @param {number} dt seconds */
  function tickNudgeNote(dt) {
    if (!nudgeNote.on) return;
    nudgeNote.t += dt;
    if (nudgeNote.t >= NUDGE_NOTE_SEC + NUDGE_NOTE_FADE) endNudgeNote();
    else if (nudgeNote.t >= NUDGE_NOTE_SEC) hud.nudgeNote.classList.add('fade');
  }
  /**
   * Where the note sits (after each layout). Behind the ball: under the turn line, in the middle. From above nothing may
   * cover the table: it takes the help line's place in the band under the table (the help line waits under it until the
   * note is gone).
   */
  function placeNudgeNote(W, H, top) {
    const el = hud.nudgeNote;
    if (!el || !nudgeNote.on) return;
    const s = el.style, h = hud.hint.style;
    for (const p of ['left', 'right', 'top', 'bottom', 'maxWidth', 'translate']) s[p] = '';
    if (top) {
      s.left = h.left; s.right = h.right; s.maxWidth = h.maxWidth; s.translate = h.translate;
      h.visibility = 'hidden';
      places.note = 'in the help line\'s place under the table';
    } else {
      h.visibility = '';
      const m = hud.matchMsg, mb = m.textContent ? m.getBoundingClientRect() : null;
      const y = mb && mb.height ? mb.bottom : namesBottom();
      s.top = Math.round(y + 8) + 'px';
      places.note = 'under the turn line';
    }
  }
  /** The speed a pull of 0 to 1 gives the cue ball, with the cue raised `deg` degrees (this player's own cue when left out). */
  function pullToSpeed(pull, deg = elevDeg) {
    const p = controls.power;
    // a steeply raised cue cannot be swung as hard: full power when level, less the higher the butt is
    const raised = (deg - minElev) / Math.max(1, maxElev - minElev);
    const share = 1 - (1 - controls.cue.raisedPowerShare) * Math.max(0, Math.min(1, raised));
    return phys.shot.maxShotSpeed * share * (p.minShare + (1 - p.minShare) * Math.pow(pull, p.curve));
  }
  // where the tip hits the cue ball (-1 to 1, 1 = the edge; the rules allow up to shot.maxTipOffset)
  // and how far the butt of the cue is raised, in degrees
  const minElev = Math.asin(phys.shot.defaultElevSin) * 180 / Math.PI, maxElev = controls.cue.maxElevDeg;
  const maxTip = phys.shot.maxTipOffset;
  let spinX = 0, spinY = 0, elevDeg = minElev;
  function setSpin(x, y) {
    if (!controls.spin.sideSpin) x = 0;
    const len = Math.hypot(x, y);
    if (len > maxTip) { x = x / len * maxTip; y = y / len * maxTip; }
    spinX = x; spinY = y;
  }
  function setElev(deg) { elevDeg = Math.max(minElev, Math.min(maxElev, deg)); }
  /** Sine and cosine of a cue angle. At the lowest angle these are exactly the numbers in physics.json. */
  function elevOf(deg) {
    if (deg <= minElev + 0.01) return { sin: phys.shot.defaultElevSin, cos: phys.shot.defaultElevCos };
    const r = deg * Math.PI / 180;
    return { sin: Math.sin(r), cos: Math.cos(r) };
  }
  function elev() { return elevOf(elevDeg); }
  let fillShown = '';          // the power gauge's fill as last set
  let powerUse = 0;            // item 148: the power gauge's fade, 0 (gone) to 1 (shown), eased
  let powerUseShown = '';      // and its opacity as last set
  const elevNum = hud.elevText.querySelector('b') || hud.elevText;   // item 69: "Cue raised" and the angle in gold beside it
  function showSpin() {
    const half = hud.spinPad.clientWidth / 2;
    // `translate`, not `transform`: the dot's own `scale` (bigger while the picture is small, item 54) must not move it
    hud.spinDot.style.translate = (spinX * half).toFixed(1) + 'px ' + (-spinY * half).toFixed(1) + 'px';
    const deg = Math.round(elevDeg) + '°';
    if (elevNum.textContent !== deg) elevNum.textContent = deg;
    if (document.activeElement !== hud.elevSlider) hud.elevSlider.value = String(elevDeg);
    const fill = ((Number(hud.elevSlider.value) - minElev) / Math.max(1, maxElev - minElev) * 100).toFixed(1) + '%';
    if (hud.elevSlider.style.getPropertyValue('--fill') !== fill) hud.elevSlider.style.setProperty('--fill', fill);
  }
  hud.elevSlider.min = String(Math.round(minElev)); hud.elevSlider.max = String(maxElev);
  // item 54: the cue ball picture is small and see-through at rest, and opens while used (sizes and times: controls.json spinPicture)
  const spinPic = controls.spinPicture || { smallScale: 0.34, ballOpacity: 0.35, dotScale: 1.8, dotOpacity: 0.95, openHoldSec: 1, growSec: 0.15 };
  hud.spinBox.style.setProperty('--spin-small', String(spinPic.smallScale));
  hud.spinBox.style.setProperty('--spin-faint', String(spinPic.ballOpacity));
  hud.spinBox.style.setProperty('--spin-dot', String(spinPic.dotScale));
  hud.spinBox.style.setProperty('--spin-dot-alpha', String(spinPic.dotOpacity));
  hud.spinBox.style.setProperty('--spin-grow', spinPic.growSec + 's');
  let spinOpenLeft = 0;        // seconds the picture stays open after the last key, wheel turn or click on it
  /**
   * Opens the picture while the cursor is on it or it is being used, and for openHoldSec after; small otherwise
   * (always small for a player who only watches).
   * @param {boolean} mine  this player is aiming now
   * @param {{spinHover:boolean, spinUsed:boolean}} inp
   * @param {number} dt
   */
  function showSpinOpen(mine, inp, dt) {
    if (mine && inp.spinUsed) spinOpenLeft = spinPic.openHoldSec;
    else spinOpenLeft = Math.max(0, spinOpenLeft - dt);
    if (!mine) spinOpenLeft = 0;
    const open = mine && (inp.spinHover || spinOpenLeft > 0);
    if (hud.spinBox.classList.contains('open') !== open) hud.spinBox.classList.toggle('open', open);
  }

  /**
   * A player's action. Practice and the local match: applied on the next tick. Online: numbered, sent to the
   * other PC and queued here, and only when it is this player's turn and the table is free.
   * @returns {boolean} whether it was taken
   */
  function act(action, pull) {
    if (!online) { pending.push(action); return true; }
    if (!myTurnFree()) return false;
    const entry = { seq: ++sync.known, by: me, action, pull: pull || 0 };
    sync.queue.push(entry); sync.mine.push(entry);
    online.send(make.act(sync.game, entry.seq, me, action, entry.pull));
    return true;
  }
  function shotAction(pull) { return shotFrom(yaw, pull, elevDeg, spinX, spinY); }
  /** The shoot action for these cue values (the full aim help's look-ahead uses the very same one). */
  function shotFrom(y, pull, deg, offX, offY) {
    const e = elevOf(deg);
    return { type: 'shoot', dirX: Math.sin(y), dirZ: -Math.cos(y), speed: pullToSpeed(pull, deg), offX, offY,
      elevSin: e.sin, elevCos: e.cos };
  }

  // ---- the aim help's look-ahead (items 40 and 60): the shot played ahead with the real rules, for the short and
  // the full aim help alike, re-run only when something it depends on changes (the cue values, or the balls)
  const previewLimits = (controls.aimHelp && controls.aimHelp.preview) || { maxTicks: 600, cueAfterLength: 0.4, cueAfterTicks: 90, targetLength: 1.6, pointSpacing: 0.008, pullWhileAiming: 0.5 };
  const shortLength = (controls.aimHelp && controls.aimHelp.short && controls.aimHelp.short.targetLength) || 0.13;
  let pvKey = new Float64Array(5 + ballCount * 4), pvNew = new Float64Array(5 + ballCount * 4);   // item 75: new ones for another rack
  let pvState = null, pvPhase = '', pvLast = null, pvShort = null, pvShortOf = null, pvDrawn = null;
  const pvStats = { runs: 0, totalMs: 0, maxMs: 0, lastMs: 0 };
  /**
   * Item 60: the pull the lines are worked out for. While the cue has no power that can shoot (idle, aiming, or a
   * pull too small to shoot) they assume a medium shot (aimHelp.preview.pullWhileAiming); from the smallest pull that
   * can shoot on, the real pull.
   */
  function linePull(pull) {
    if (pull >= controls.power.minPullToShoot) return pull;
    return typeof previewLimits.pullWhileAiming === 'number' ? previewLimits.pullWhileAiming : 0.5;
  }
  /** The short aim help's lines from a look-ahead (the same object for the same look-ahead, so the view keeps its lines). */
  function shortOf(pv) {
    if (pvShortOf !== pv) { pvShortOf = pv; pvShort = shortLines(pv, shortLength); }
    return pvShort;
  }
  /** The look-ahead for these cue values (the pull as the cue has it; linePull decides which pull the lines assume). */
  function shotPreview(y, rawPull, deg, offX, offY) {
    const pull = linePull(rawPull);
    pvNew[0] = y; pvNew[1] = pull; pvNew[2] = deg; pvNew[3] = offX; pvNew[4] = offY;
    for (let i = 0; i < state.balls.length && i < ballCount; i++) {
      const b = state.balls[i], j = 5 + i * 4;
      pvNew[j] = b.x; pvNew[j + 1] = b.y; pvNew[j + 2] = b.z; pvNew[j + 3] = b.where === 'table' ? 1 : 0;
    }
    let same = pvLast !== null && pvState === state && pvPhase === state.phase;
    for (let i = 0; same && i < pvNew.length; i++) if (pvNew[i] !== pvKey[i]) same = false;
    if (same) return pvLast;
    const t0 = performance.now();
    pvLast = previewShot(state, data, shotFrom(y, pull, deg, offX, offY), previewLimits);
    const ms = performance.now() - t0;
    pvStats.runs++; pvStats.totalMs += ms; pvStats.lastMs = ms; if (ms > pvStats.maxMs) pvStats.maxMs = ms;
    pvKey.set(pvNew); pvState = state; pvPhase = state.phase;
    return pvLast;
  }
  function queueShot(pull) {
    const shot = shotAction(pull), cb = state.balls[0];
    if (!act(shot, pull)) return false;
    if (hoverAhead) hoverAhead.start(state, shot);   // item 157: the hover camera's look ahead at this player's own shot
    view.strike(cb.x, cb.y, cb.z, { dirX: shot.dirX, dirZ: shot.dirZ, elevSin: shot.elevSin, elevCos: shot.elevCos, offX: shot.offX, offY: shot.offY, pull });
    if (gauge3d) gauge3d.fired(pull);   // item 136: the 3D gauge's fill drains
    if (controls.spin.resetAfterShot) setSpin(0, 0);
    if (controls.cue.resetAfterShot) setElev(minElev);
    return true;
  }
  /**
   * Item 163 (Jon, 2026-12-04, "Every game"): the player with the cue ball in hand puts it down at this PC: practice, the
   * local match without computers (everyone plays here), or this PC's own player; never a computer player's or another
   * online player's turn (whoever only watches stays in the standing side view, item 91).
   */
  function placingHere() {
    if (!isMatch) return true;
    if (online) return state.turn === me;
    return !isCpu(state.turn);
  }
  let placeTurn = -1;          // the player the cue ball in hand was set up for (a skipped turn on the big table can pass it on)
  function startPlacing() {
    ghost = { x: 0, z: geom.lineZ + (geom.halfL - geom.lineZ) * 0.5, ok: true };
    ghost.ok = canPlaceCue(state, data, ghost.x, ghost.z);
    placeTurn = state.turn;
    placeView();
  }
  /** The whole table in sight (the view from above, also when it is off) for the player who places here; the others keep their view. */
  function placeView() {
    if (placingHere()) {
      if (!viewBeforePlace) viewBeforePlace = view.getMode();
      view.setMode('top');
    } else if (viewBeforePlace) { view.setMode(viewBeforePlace); viewBeforePlace = null; }
    showButtons();
  }
  function endPlacing() {
    ghost = null; placeTurn = -1;
    if (online) sync.shown.ghost = null;
    if (viewBeforePlace) { view.setMode(viewBeforePlace); viewBeforePlace = null; showButtons(); }
  }
  /**
   * @param {import('./rules/types.js').GameEvent[]} events
   * @param {Object|null} [shot]   the shoot action applied in this tick, if any (the view takes its direction for the felt track)
   */
  function onEvents(events, shot) {
    if (!events.length) return;
    view.onEvents(events, shot || null, skipping);
    if (!skipping) { playEvents(events); soundCalls++; }   // the sounds follow the hits (none for a skipped part, item 49)
    lastEvents = events; eventCount += events.length;
    let foul = '', skipped = '';
    for (const e of events) {
      if (e.type === 'foul') foul = 'Foul: ' + (FOULS[e.reason] || e.reason) + '. ';
      else if (e.type === 'skip') skipped = ' ';   // item 42 stage 3: the line about who is away comes first (online.js), so only whose turn it is now
      else if (e.type === 'turn' && skipped) message = (state.phase === 'place' ? says(e.player, 'has the cue ball in hand', 'have the cue ball in hand') : NAMES[e.player] + ' to shoot');
      else if (e.type === 'rerack') { message = (e.reason === 'eightOffTable' ? 'The 8 left the table on the break' : 'The 8 went in on the break') + ': racked again, ' + says(state.turn, 'breaks again', 'break again'); savePrev(); view.snapCamera(); }
      else if (e.type === 'turn') message = foul + (foul ? says(e.player, 'has the cue ball in hand', 'have the cue ball in hand')
        : (state.shot && state.shot.firstHit < 0 ? 'The cue ball hit nothing (no foul). ' : '') + NAMES[e.player] + ' to shoot');
      else if (e.type === 'gameOver') message = '';
    }
    for (const e of events) {
      if (e.type === 'settled' && state.phase === 'place') startPlacing();
      // item 22: the last numbered ball has gone (potted; balls shot off come back on): a short pause, then a new rack
      if (e.type === 'settled' && !isMatch && state.balls.every(b => b.id === 0 || b.where !== 'table')) autoRackIn = controls.practice.autoRackSec;
    }
  }
  /** One tick of the rules with these actions. Returns the tick's events. */
  function tick(acts) {
    savePrev();
    const t = state.tick;
    for (const a of acts) record.shots.push({ tick: t, action: a });
    if (hoverAhead && acts.some(a => a && a.type === 'shoot')) hoverAhead.played(t);   // item 157: the plan is for this roll only if it is this player's own shot
    const events = step(state, data, acts);
    noteNudges(events, t);
    onEvents(events, acts.find(a => a && a.type === 'shoot') || null);
    return events;
  }

  // item 128: what the peek last saw (a new turn lets the peek drop back; item 158: a shot of your own does not)
  const peekSeen = { phase: '', turn: -1 };
  let faceDue = false;   // item 130: aiming has started again and the cue has not been turned to face a ball yet
  /**
   * Item 130: the aim (yaw) from the cue ball to the nearest ball the player to shoot may hit first (rules.legalBalls:
   * the 8 when on it), any ball on the practice table, or the middle of the table if there is none; null to keep the aim.
   * @returns {number|null}
   */
  function faceYaw() {
    const cb = state.balls[0];
    if (!cb || cb.where !== 'table') return null;
    const ids = isMatch ? rules.legalBalls(state) : state.balls.filter(b => b.id !== 0 && b.where === 'table').map(b => b.id);
    let tx = 0, tz = 0, best = Infinity;
    for (const id of ids) {
      const b = state.balls.find(q => q.id === id);
      if (!b || b.where !== 'table') continue;
      const d = Math.hypot(b.x - cb.x, b.z - cb.z);
      if (d < best) { best = d; tx = b.x; tz = b.z; }
    }
    if (Math.hypot(tx - cb.x, tz - cb.z) < 1e-4) return null;
    return Math.atan2(tx - cb.x, -(tz - cb.z));
  }
  /**
   * Item 165 (Jon, 2026-12-04, Q): small brass arrowheads over the balls this player may hit first now (as item 130:
   * rules.legalBalls for this PC's player, also while another player has the turn; every ball on the practice table),
   * for about 3 seconds; Q again ends them. Drawing only, on this screen only (never sent).
   */
  function showYourBalls() {
    if (view.marksOn()) { view.hideMarks(); return; }
    let ids;
    if (!isMatch) ids = state.balls.filter(b => b.id !== 0 && b.where === 'table').map(b => b.id);
    else {
      const p = me >= 0 ? me : state.turn;   // the local match without computers: the player to shoot
      ids = rules.legalBalls(p === state.turn ? state : { ...state, turn: p, breakShot: false });
    }
    const places = [];
    state.balls.forEach((b, i) => { if (ids.includes(b.id) && b.where === 'table') places.push(i); });
    view.showMarks(places);
  }
  function frame(ms) {
    if (!running) return;
    requestAnimationFrame(frame);
    let dt = Math.min(0.1, last ? (ms - last) / 1000 : TICK); last = ms;
    if (document.hidden || testHidden) { wasHidden = true; return; }
    // item 72: back from a hidden tab online, the table is brought up to now at once, with no key: the other players'
    // waiting actions and a roll that stood still are worked through without being drawn (item 49's skip)
    if (wasHidden) { wasHidden = false; if (online && (skipNeeded() || state.phase === 'rolling')) { skipStats.auto++; skipWaiting(); } }
    if (catchUp && (!online || (!skipNeeded() && state.phase !== 'rolling'))) catchUp = false;
    if (testFreeze > 0) { testClock += dt; if (testClock >= testFreeze) dt = 0; }   // test only: stop the clock at a moment
    const simDt = dt * testSpeed;

    // item 163: the cue ball in hand passed to another player while it is still in hand (a skipped turn on the big
    // table): the view from above goes to (or leaves) this PC's player as for a new cue ball in hand
    if (ghost && state.phase === 'place' && state.turn !== placeTurn) { placeTurn = state.turn; placeView(); }
    const fromAbove = view.getMode() === 'top';
    // this player may act now (item 26: never on a computer player's turn at this PC)
    const cpuLocal = !online && isMatch && isCpu(state.turn) && state.phase !== 'over';
    const free = online ? myTurnFree() : !cpuLocal;
    // the practice rack's wooden triangle is being shown: the cue rests until it has lifted away ('watch': the mouse does
    // nothing on the table, the named keys and buttons still work, so R starts the show over and V switches the view)
    const racking = !isMatch && view.racking();
    input.setMode(!free || racking ? 'watch' : state.phase === 'aim' ? (fromAbove ? 'point' : 'aim') : state.phase === 'place' ? 'place' : 'off');
    // item 156 (2026-12-04): while your own balls roll the mouse no longer looks around; the camera stays behind the ball.
    // item 91: while it is another player's turn (a friend online, or the computer) the view stands at the side of the
    // table; from there the mouse, held down and moved, looks around. The view from above stays the match's own choice.
    const othersTurn = isMatch && state.phase !== 'over' && (online ? (me >= 0 && state.turn !== me) : cpuLocal);
    const watching = othersTurn && !fromAbove && !testQ.get('cam');
    input.setWatchLook(watching);
    const canSkip = !!online && catchUp;
    input.setSkip(canSkip);
    // item 128 (Jon, 2026-12-03: Space toggles the peek; "1. yes": it drops back by itself): when the turn passes to
    // another player, the peek ends. Item 158 (Jon, 2026-12-04: "if i have spacebar toggled it moves the camera back down
    // which i dont like it should've kept it up"): your own shot keeps it up while the balls roll and into your next turn
    if (state.turn !== peekSeen.turn) input.dropPeek();
    // item 130 (Jon, 2026-12-03: "face/aim the cue stick better at the start of each turn ... if they are on teh 8ball
    // it should face the 8ball right away"): when aiming starts again after a shot (or after the cue ball is put down),
    // the cue turns once to face the nearest ball this player may hit first (the 8 when on it; any ball on the
    // practice table), or the middle of the table if there is none; not on the break. Only on the PC whose player
    // aims now, never on a computer player's turn; the shot itself is untouched (the rules never see the aim before it).
    if (state.phase === 'aim' && peekSeen.phase !== 'aim' && peekSeen.phase !== '' && !state.breakShot) faceDue = true;
    if (state.phase !== 'aim') faceDue = false;
    else if (faceDue && free && !racking) { faceDue = false; const y = faceYaw(); if (y !== null) yaw = y; }
    peekSeen.phase = state.phase; peekSeen.turn = state.turn;
    const inp = input.poll(dt);
    for (const name of inp.pressed) {
      if (name === 'skip') { if (canSkip) skipWaiting(); continue; }
      if (name === 'rematch' && isMatch && state.phase === 'over') { if (online) pressRematch(); else rack(state.winner); continue; }
      // (item 163: whoever only watches another player put the cue ball down may switch the view as at any other time)
      if (name === 'switchView' && !(ghost && placingHere()) && allowTop && !(online && state.phase === 'place' && state.turn === me)) { view.setMode(view.getMode() === 'top' ? 'aim' : 'top'); showButtons(); }
      else if (name === 'aimHelp') { aimHelp = nextAimHelp(aimHelp); showButtons(); }
      else if (name === 'showBalls') showYourBalls();
      else if (name === 'rack' && !isMatch) rerackPractice();
      else if (name.startsWith('nudge:')) pressNudge(/** @type {any} */ (name.slice(6)));
      else if (name === 'nudgeSetting' && !isMatch) { practiceNudge = !practiceNudge; pending.push({ type: 'nudgeSetting', on: practiceNudge }); }
      else if (name === 'exit') { if (online) online.leave(); stop(); o.onExit(); return; }
    }

    let pull = 0;
    if (free && !racking && state.phase === 'aim') {
      yaw += inp.aimDelta; pull = debugPull >= 0 ? debugPull : inp.pull;
      const cb = state.balls[0];
      if (inp.pointing && inp.pointerX >= 0) {
        // from above the cue points at the cursor
        const t = view.screenToTable(inp.pointerX, inp.pointerY);
        if (t && Math.hypot(t.x - cb.x, t.z - cb.z) > geom.ballRadius) yaw = Math.atan2(t.x - cb.x, -(t.z - cb.z));
      }
      // tell the input which way the cue points on the screen, so pulling back follows the cue
      if (fromAbove) {
        const a = view.tableToScreen(cb.x, cb.z), b = view.tableToScreen(cb.x + Math.sin(yaw) * 0.3, cb.z - Math.cos(yaw) * 0.3);
        input.setPullAxis(b.x - a.x, b.y - a.y);
      } else input.setPullAxis(0, -1);
      if (inp.spinSet) setSpin(inp.spinSet.x, inp.spinSet.y);
      if (inp.spinDX || inp.spinDY) setSpin(spinX + inp.spinDX, spinY + inp.spinDY);
      if (inp.elevSet !== null) setElev(inp.elevSet);
      if (inp.elevDelta) setElev(elevDeg + inp.elevDelta);
      if (inp.shoot) queueShot(inp.shoot.pull);
    } else if (free && state.phase === 'place' && ghost) {
      // the cue ball in hand follows the cursor
      const t = inp.pointerX >= 0 ? view.screenToTable(inp.pointerX, inp.pointerY) : null;
      if (t) { ghost.x = t.x; ghost.z = t.z; }
      const R = geom.ballRadius;
      ghost.x = Math.max(-geom.halfW + R, Math.min(geom.halfW - R, ghost.x));
      ghost.z = Math.max(-geom.halfL + R, Math.min(geom.halfL - R, ghost.z));
      ghost.ok = canPlaceCue(state, data, ghost.x, ghost.z);
      if (inp.confirm && ghost.ok) {
        if (act({ type: 'place', x: ghost.x, z: ghost.z }, 0)) endPlacing();
      }
    }

    // item 26: a computer player's turn: the host's PC (or this PC, playing the computer) thinks and shoots for it
    if (isMatch && (!online || me === 0)) cpuTurn(dt);
    if (autoRackIn > 0 && (autoRackIn -= dt) <= 0) rerackPractice();   // item 22
    if (online) { onlineTicks(simDt); if (me === 0 && bigOnline) awayCheck(); }
    else {
      acc += vsCpu ? simDt : dt;   // ?speed=N (test only) also runs a game against the computer N times faster
      while (acc >= TICK) {
        acc -= TICK;
        const acts = pending; pending = [];
        tick(acts);
      }
    }

    // what the cue looks like: this player's own, or online while the other player shoots, theirs (smoothed)
    let dirX = Math.sin(yaw), dirZ = -Math.cos(yaw), e = elev(), offX = spinX, offY = spinY, shownGhost = ghost;
    let shownYaw = yaw, shownDeg = elevDeg;
    // another player's cue (online), or a computer player's at this PC: drawn from the newest values, smoothed
    if ((online && state.turn !== me) || cpuLocal) {
      smoothRemote(dt);
      const s = sync.shown;
      dirX = Math.sin(s.yaw); dirZ = -Math.cos(s.yaw); e = elevOf(s.elevDeg); offX = s.offX; offY = s.offY; pull = s.pull;
      shownGhost = s.ghost; shownYaw = s.yaw; shownDeg = s.elevDeg;
    } else if (online && free) sendAim(pull);
    const aiming = state.phase === 'aim' && !racking;
    // Item 60: the short and the full aim help both draw the real paths from the look-ahead, every shot (no plain-shot
    // straight lines any more). Online, while another player shoots, the look-ahead runs on the newest cue values that
    // player sent (the very numbers the shooter's own lines come from, so every PC draws the same lines); the drawn cue
    // glides toward them. Before any have come for this shot, the cue as drawn is used.
    const help = AIM_HELP[aimHelp];
    const sent = ((online && state.turn !== me) || cpuLocal) && sync.aimIn && sync.aimIn.seq === sync.applied ? sync.aimIn : null;
    const full = aiming && help !== 'none' && state.balls[0].where === 'table'
      ? (sent ? shotPreview(sent.yaw, sent.pull, sent.elevDeg, sent.offX, sent.offY) : shotPreview(shownYaw, pull, shownDeg, offX, offY)) : null;
    if (!full) pvLast = null;
    const preview = full && help === 'short' ? shortOf(full) : full;
    pvDrawn = preview;
    // the plain straight lines only when there is no look-ahead (there always is while aiming with the cue ball on the table)
    const contact = aiming && help !== 'none' && !preview ? firstContact(state, data, dirX, dirZ) : null;

    if (isMatch) showMatch();
    const mine = aiming && free;
    hud.power.style.visibility = mine ? 'visible' : 'hidden';
    // Item 148 (Jon, 2026-12-03): "the power meter should fade in when in power mode and fade out when not in use";
    // in power mode = from the press that turns the power on (his choice: "On mouse press"). An eased fade both ways
    // (data/controls.json power3d.useFade). Not this player's aim: the gauge is hidden anyway and its drain after the
    // shot shows at full strength; the next turn starts with the fade at nothing.
    const UF = controls.power3d && controls.power3d.useFade;
    if (UF && UF.enabled) {
      if (mine) {
        const want = pull > 0 || (input.cueState && input.cueState() === 'power') ? 1 : 0;
        const sec = want ? UF.inSec : UF.outSec;
        powerUse = sec > 0 ? (want ? Math.min(1, powerUse + dt / sec) : Math.max(0, powerUse - dt / sec)) : want;
      } else powerUse = 0;
      const k = powerUse * powerUse * (3 - 2 * powerUse);
      const uo = !mine || k >= 1 ? '' : k.toFixed(3);
      if (powerUseShown !== uo) { powerUseShown = uo; hud.power.style.opacity = uo; }
    }
    hud.spinBox.style.visibility = mine ? 'visible' : 'hidden';
    showSpinOpen(mine, inp, dt);
    showSpin();
    // item 69: the upright gauge; its fill follows the pull exactly, as the old bar did
    const fillPct = (pull * 100).toFixed(1) + '%';
    if (fillShown !== fillPct) { fillShown = fillPct; hud.powerFill.style.height = fillPct; hud.powerFill.classList.toggle('lit', pull > 0); }
    if (gauge3d) gauge3d.frame(dt, pull, mine);   // item 136: the same pull, drawn in 3D (only when something changed)
    const peekHint = fromAbove || canSkip ? '' : ' · Space: peek';   // item 128: a press peeks, the next comes back   // while shots wait, Space skips (no hint, item 49)
    const waiting = !free ? watchHint() : '';
    showNudgeBtn();
    const nudgeHint = nudgeOn() && state.phase === 'rolling' ? 'W A S D: nudge the table' : '';
    const hintText = state.phase === 'rolling' && free && !watching
      ? peekHint.replace(/^ · /, '')   // your own roll: only the peek (item 156: no looking around)
      : !free ? (watching ? (waiting ? waiting + ' · ' : '') + 'Hold the left mouse button and move: look around' : waiting + (waiting && state.phase === 'aim' ? peekHint : ''))
      : state.phase === 'place'
        ? 'Cue ball in hand' + (state.placeBehindLine ? ' behind the line' : '') + ': move it with the mouse, click to put it down'
        : aiming
          ? (inp.idle ? 'Left click: power · Right click (hold): aim · Cue ball picture or W A S D: where the tip hits · Wheel: raise cue' + (isMatch ? ' · Q: your balls' : ' · Q: show balls')
            : inp.power ? (inp.clickToPower ? 'Power: move the mouse back to draw the cue · Left click: shoot · Right click or Esc: let go'
              : POWER_HINT)
            : (inp.pointing ? 'Aiming: the cue points at the mouse' : inp.free ? 'Aiming: mouse left or right of the middle turns' : 'Aiming: move the mouse')
              + (inp.clickToPower ? ' · Let go of the right click: stop aiming' : ' · Let go of the right click: back to power')) + peekHint
          : '';
    // the nudge is only for while the balls roll, so its line shows only then
    const fullHint = nudgeHint ? (hintText ? hintText + ' · ' + nudgeHint : nudgeHint) : hintText;
    showHint(fullHint);
    tickNudgeNote(dt);   // item 86: the start note's time (the real clock, while the table is on screen)
    layoutHud();   // item 67: only does anything when the window, the view, the table or what is shown changes
    // item 153: from above the gauge follows the cue stick (seen: shown and, with the fade, faded in at all)
    if (fromAbove) placeTopPower(dt, mine && (!(UF && UF.enabled) || powerUse > 0), state.balls[0].x, state.balls[0].z, shownYaw);

    if (hoverAhead) hoverAhead.work();   // item 157: the look ahead, a few milliseconds a picture
    if (skipping) stopRolling(); else updateRolling(state.balls, geom.ballRadius, 1, geom.railTopHeight);   // item 113: the rolling sound follows the balls
    view.render({ state, prev, alpha: acc / TICK, dt, dirX, dirZ, elevSin: e.sin, elevCos: e.cos, offX, offY,
      pull, aimHelp: AIM_HELP[aimHelp], contact, preview, ghost: state.phase === 'place' ? shownGhost : null,
      peek: inp.peek, lookDelta: inp.lookDelta + testLook.yaw, lookDown: inp.lookDown + testLook.down, watch: watching, cueOwn: !othersTurn || testOwnCue,
      hover: hoverAhead && !skipping ? hoverAhead.forView(state) : null });
    testLook.yaw = 0; testLook.down = 0;
    setListener(view.cameraPose());   // item 32: the off-table recordings are heard from the camera
  }

  /** The match part of the screen: whose turn, which balls, the small text line, the end. */
  function showMatch() {
    if (turnSeq().join(',') !== laidOrder) showNames();   // note 2: a new game (a rematch) has a new turn order
    const content = [];
    const over = state.phase === 'over';
    for (let p = 0; p < state.groups.length && p < hud.who.length; p++) {
      const g = state.groups[p], left = rules.ballsLeft ? rules.ballsLeft(state, p) : 7;
      hud.who[p].classList.toggle('turn', !over && state.turn === p);
      hud.who[p].classList.toggle('win', over && state.winner === p);   // item 69: the winner's plate, with a gold star
      const down = showSunk(p, g);
      showChip(p, g, left);
      barText[p] = { g, left, down };
      content.push(g + ':' + left + ':' + sunkShown[p]);
    }
    hud.matchBar.classList.toggle('over', over);
    showBarTexts(bar.level);
    const netLine = online ? online.statusText() : '';
    // the 7, 8 and 9-foot tables have a line only while the table is frozen; on the 12-foot table play can go on while
    // someone is away, so the line about them comes first and whose turn it is after it
    let msgText = netLine ? (online.up() && !over && message ? netLine + ' · ' + message : netLine) : (over ? '' : message);
    if (testLine !== null) msgText = testLine;   // test only
    showMsg(msgText);
    barContent = content.join('/');   // item 67: laid out with everything else in layoutHud
    if (hud.overPanel.hidden === over) {
      hud.overPanel.hidden = !over;
      if (over) {
        hud.overText.textContent = says(state.winner, 'wins', 'win');
        const why = state.overReason;
        // item 69: the same words, the name in gold
        hud.overWhy.innerHTML = withNames(esc(why === 'eight' ? NAMES[state.winner] + ' ' + ENDS.eight : NAMES[1 - state.winner] + ' ' + (ENDS[why] || why)));
        input.release();
        // item 106: gold confetti on the winner's screen (one PC for everyone: on every win)
        if (me < 0 || state.winner === me) { confetti.setCount(CONFETTI[view.info().quality] || 550); confetti.start(); playWin(); }   // and Jon's win cheer
      } else { confetti.stop(); stopWin(); }
    }
    if (online && over) {
      if (!bigOnline) {
        const other = 1 - me;
        hud.overWait.textContent = isCpu(other) ? '' : sync.rematch[me] ? 'Waiting for the other player' : sync.rematch[other] ? 'Your friend wants a rematch' : '';
      } else {
        // the 12-foot table: who else pressed Rematch, and who is still to press (players who are away are left out;
        // a computer player is always ready, item 26)
        const wants = [], still = [];
        for (let p = 0; p < NAMES.length; p++) {
          if (p === me || isCpu(p)) continue;
          if (sync.rematch[p]) wants.push(p); else if (online.seatUp(p)) still.push(p);
        }
        const list = ps => (ps.length === 1 ? 'Player ' + (ps[0] + 1) : 'Players ' + ps.slice(0, -1).map(p => p + 1).join(', ') + ' and ' + (ps[ps.length - 1] + 1));
        hud.overWait.textContent = sync.rematch[me] ? (still.length ? 'Waiting for ' + list(still) : 'Starting...')
          : wants.length ? list(wants) + (wants.length > 1 ? ' want' : ' wants') + ' a rematch' : '';
      }
      hud.overWait.hidden = !hud.overWait.textContent;
      hud.rematchBtn.disabled = sync.rematch[me] || !online.up();
    }
  }
  /**
   * Item 44: by a player's name, small numbered pictures of the balls of their kind that are down (sunk, or off the
   * table and not back on); nothing while the table is open. Drawn in the game's own ball colours.
   * @param {number} p @param {string} g  that player's group
   */
  const sunkShown = ['', '', '', ''];
  /** @returns {number} how many balls are shown by the name */
  function showSunk(p, g) {
    const el = hud.sunk && hud.sunk[p];
    if (!el) return 0;
    const ids = [];
    if (g !== 'open') for (const b of state.balls) if (b.id > 0 && b.id !== 8 && rules.kindOfId(b.id) === g && b.where !== 'table') ids.push(b.id);
    const key = ids.join(',');
    if (key === sunkShown[p]) return ids.length;
    sunkShown[p] = key;
    el.textContent = '';
    // items 52 and 55: drawn with this player's look (the solids and stripes looks only with two kinds of ball)
    const look = lookForGame(ballLook, ballCount);
    for (const id of ids) {
      const i = document.createElement('i');
      i.dataset.n = String(id);
      if (id >= 10) i.className = 'two';
      i.style.background = ballBg(id, look);
      i.title = String(id);
      el.appendChild(i);
    }
    return ids.length;
  }
  /**
   * A small ball's picture as a CSS background, in this player's look and colours (items 42, 44, 52 and 55).
   * White spots: a spot in the middle and five round it. Checker: four quarters, colour and ivory in turn.
   * @param {number} id @param {Object} look  lookForGame's answer
   */
  function ballBg(id, look) {
    const paint = ballPaint(id, look), c = paint.col, col = 'rgb(' + c.join(',') + ')';
    const ivory = '#f6f0e0';
    const dot = (deg, r) => 'radial-gradient(circle at ' + (50 + r * Math.cos(deg * Math.PI / 180)).toFixed(1) + '% ' + (50 + r * Math.sin(deg * Math.PI / 180)).toFixed(1) + '%, ' + ivory + ' 0 1.35px, transparent 1.85px)';
    return paint.painter === 'checker' ? 'conic-gradient(' + col + ' 0 25%, ' + ivory + ' 25% 50%, ' + col + ' 50% 75%, ' + ivory + ' 75%)'
      : paint.painter === 'spots' ? 'radial-gradient(circle at 50% 50%, ' + ivory + ' 0 2.5px, transparent 3px), ' + [-90, -18, 54, 126, 198].map(d => dot(d, 34)).join(', ') + ', ' + col
      : paint.painter === 'stripe' ? 'linear-gradient(180deg, #f6f0e0 0 24%, ' + col + ' 24% 76%, #f6f0e0 76%)' : 'radial-gradient(circle at 35% 30%, rgba(255,255,255,.35), rgba(255,255,255,0) 55%), ' + col;
  }
  /** Item 69: the small ball by a player's kind ("solids · 4 left"): a ball of that kind; half and half on the open table; the 8 when only the 8 is left. */
  const KIND_BALL = { solid: 3, stripe: 11, spots: 18, checker: 25 };
  const chipShown = ['', '', '', ''];
  function showChip(p, g, left) {
    const chip = hud.who[p] && hud.who[p].querySelector('.chip');
    if (!chip) return;
    const look = lookForGame(ballLook, ballCount);
    const key = g + ':' + (left <= 0) + ':' + JSON.stringify(look);
    if (chipShown[p] === key) return;
    chipShown[p] = key;
    const id = g === 'open' ? 3 : left <= 0 ? 8 : KIND_BALL[g] || 3;
    if (g === 'open') {
      const c = ballPaint(3, look).col;
      chip.style.background = 'linear-gradient(90deg, rgb(' + c.join(',') + ') 0 50%, #e8dcc0 50%)';
    } else chip.style.background = ballBg(id, look);
  }

  // ---- item 69: the lines written with a little markup (the words are exactly the game's, so every check reads them)
  /** @param {string} s */
  const esc = s => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  /** Escaped text with the players' names in <b> (the longest first, whole words only). */
  function withNames(html) {
    const list = [...new Set(NAMES.concat(BAR))].filter(Boolean).sort((a, b) => b.length - a.length).map(n => esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!list.length) return html;
    return html.replace(new RegExp('(^|[^\\w])(' + list.join('|') + ')(?![\\w])', 'g'), '$1<b>$2</b>');
  }
  /** The turn and status line: a foul ("Foul: ...") gets the red seal, the names are in gold. */
  function showMsg(text) {
    const m = hud.matchMsg;
    if (m.textContent === text && (text === '' || m.firstElementChild)) return;
    if (!text) { m.textContent = ''; m.classList.remove('foul'); return; }
    const parts = text.split('Foul: ');
    let html = withNames(esc(parts[0]));
    for (let i = 1; i < parts.length; i++) {
      const rest = parts[i], first = rest.charAt(0);
      html += '<span class="seal">Foul<span class="gone">: </span></span>' +
        (/[a-z]/.test(first) ? '<span class="up">' + first + '</span>' + withNames(esc(rest.slice(1))) : withNames(esc(rest)));
    }
    m.innerHTML = '<span class="mt">' + html + '</span>';
    m.classList.toggle('foul', parts.length > 1);
  }
  /** Item 69: the help line, with small mouse and key pictures; the words are the game's own. */
  const HINT_ICONS = [[/^Left or right click/, 'm-both'], [/^Left click/, 'm-left'], [/^Right click/, 'm-right'], [/^Let go of the right click/, 'm-right'], [/^Wheel/, 'm-wheel'],
    [/^Cue ball picture/, 'i-cueball'], [/^Cue ball in hand/, 'i-hand', 'wide'], [/^Mouse/, 'm-move']];
  function hintHtml(text) {
    return text.split(' · ').map(seg => {
      let h = esc(seg)
        .replace(/W A S D/g, '<kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>')
        .replace(/\bEsc\b/g, '<kbd>Esc</kbd>').replace(/\bSpace\b/g, '<kbd>Space</kbd>').replace(/^V:/, '<kbd>V</kbd>:');
      const ic = HINT_ICONS.find(q => q[0].test(seg));
      if (ic) h = '<svg class="ic' + (ic[2] ? ' ' + ic[2] : '') + '"><use href="#' + ic[1] + '"/></svg>' + h;
      return h;
    }).join('<span class="sep"> · </span>');
  }
  function showHint(text) {
    const el = hud.hint;
    if (el.textContent === text && (text === '' || el.firstElementChild)) return;
    if (!text) { el.textContent = ''; return; }
    el.innerHTML = '<span class="hl">' + hintHtml(text) + '</span>';
  }

  // ---- item 61: the names in one row. Item 69 stage 2: from above nothing covers the table: the table is drawn into
  // the room a band above it and one below leave (in a wide window also a short column of buttons on each side); see layoutHud
  const barHalves = [hud.matchBar.querySelector('#barL'), hud.matchBar.querySelector('#barR')];
  const homeHalf = hud.who.map(w => w.parentElement);   // where each name sits in index.html (put back on stop)
  /**
   * What the HUD shows now: the names' fit step and whether they fit their room (x0, x1), where the message line went,
   * the layout ('behind', or from above 'cols' or 'bands') and the table's box on the screen from above.
   */
  const bar = { key: '', level: 0, lastFit: true, room: /** @type {number[]|null} */ (null), msgPlace: 'top', mode: 'behind',
    table: /** @type {{x0:number,y0:number,x1:number,y1:number}|null} */ (null), namesPlace: '' };
  const FIT_STEPS = 7;    // the last fit step (hud.css)
  /** @type {{g:string, left:number, down:number}[]} */
  const barText = [];
  let testLine = /** @type {string|null} */ (null);
  /** The kind names when room is short (fit step 2 and on). */
  const SHORT_KIND = { spots: 'spots' };
  /**
   * The kind and "N left" text by each name, for a fit step (step 0: always the full text).
   * @param {number} lv
   */
  function showBarTexts(lv) {
    for (let p = 0; p < barText.length && p < hud.grp.length; p++) {
      const { g, left, down } = barText[p];
      let text;
      if (g === 'open') text = lv >= 2 ? 'open' : 'open table';
      else if (left <= 0) text = 'on the 8';
      else {
        const parts = [];
        if (!(lv >= 6 && down > 0)) parts.push(lv >= 2 ? (SHORT_KIND[g] || KIND_NAMES[g] || g) : (KIND_NAMES[g] || g));
        if (!(lv >= 3 && down > 0)) parts.push(left + ' left');
        text = parts.join(' · ');
      }
      if (hud.grp[p].textContent !== text) hud.grp[p].textContent = text;
    }
  }
  /** @param {number} lv */
  function setFitStep(lv) {
    bar.level = lv;
    for (let k = 1; k <= FIT_STEPS; k++) hud.matchBar.classList.toggle('fit' + k, k <= lv);
    showBarTexts(lv);
  }
  /** Does a box overlap another (with a margin)? */
  const overlaps = (a, b, m = 0) => a.x0 < b.x1 + m && a.x1 > b.x0 - m && a.y0 < b.y1 + m && a.y1 > b.y0 - m;
  const boxOf = r => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });

  // ---- item 69 stage 2: where everything sits
  const doc = hud.matchBar.ownerDocument;
  const hudEl = /** @type {HTMLElement} */ (doc.getElementById('hud'));
  const hudRow = /** @type {HTMLElement} */ (doc.querySelector('.hudrow'));
  const clusters = /** @type {HTMLElement[]} */ ([...hudRow.querySelectorAll('.cluster')]);
  const rowButtons = /** @type {HTMLElement[]} */ ([...hudRow.querySelectorAll('button')]);
  const fineNote = doc.getElementById('fineNote');
  /**
   * The layout's numbers (data/controls.json hudFit): gap between the table and the HUD, the HUD's distance from the
   * window's edges, the thin side gutters of the narrow layout, the widest a column of buttons may be, the gap between
   * the button row and the names, the message lines always kept free under the table, the cue ball picture's ball
   * (largest, smallest, the flat card's), the power gauge (tallest, shortest), and behind the ball how far above the
   * middle the gauge starts.
   */
  const FIT = Object.assign({ gap: 6, edge: 6, gutter: 40, colMax: 160, bandGap: 5, msgLines: 2, spinMax: 96, spinMin: 56, flatBall: 64,
    powerMax: 130, powerMin: 56, behindPowerMin: 40, behindPowerUp: 150,
    behindPowerShare: 0.2, behindPowerCueGap: 72, behindPowerCueShare: 0.075, behindPowerCueLeast: 58, behindPowerHintGap: 14, behindPowerHighest: 0.5, behindPowerLeast: 70,
    topPowerScale: 0.7, topPowerLeast: 48, topPowerCueGap: 26, topPowerBack: 10, topPowerEaseSec: 0.12 }, controls.hudFit || {});
  /** Behind the ball: the highest a pocket reaches at the window's right edge, as a share of its height (measured 0.31). */
  const BEHIND_POCKET_TOP = 0.28;
  /** Pixels kept clear round a pocket, and between two things. */
  const PLACE_MARGIN = 4, THING_GAP = 4;
  let barContent = '';
  let hudView = null;
  /** Where each thing went (for the checks): the name of the place it took. */
  const places = { buttons: '', names: '', hint: '', power: '', fine: '', spin: '', note: '' };
  const LAYOUT_CLASSES = ['above', 'cols', 'bands', 'edges', 'tight', 'compact', 'compact2'];
  /** The text lines of an element as boxes. */
  const textLines = el => { const r = doc.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].filter(q => q.width > 0.5).map(boxOf); };

  /**
   * Lays out everything on the screen (the buttons, the names, the message line, the help line, the power gauge, the
   * "Fine aim on (F)" line, the cue ball picture) when the window, the view, the table or what they show changes; never
   * every frame.
   * Behind the ball (behind.html): the buttons either side of the middle at the top, the names under them, the message
   * pill under the names, the power gauge at the left edge, the cue ball picture at the right edge, the help line along
   * the bottom.
   * From above (above2.html) nothing may cover the table: two layouts are measured and the one that leaves the larger
   * table wins. "cols": the names in one line each in a slim band above the table, the buttons as two short columns in
   * the dark beside it with the power gauge (left) and the cue ball picture (right) under them. "bands": the buttons
   * along the top edge and the names under them in a band above the table, thin gutters left and right (the power
   * gauge in the left one), the cue ball picture as a flat card at the top right that opens over that band. Both: the
   * message line and the help line in a band under the table. The view then draws the table into what is left
   * (view.setAboveRoom).
   */
  function layoutHud() {
    const W = window.innerWidth, H = window.innerHeight, top = view.getMode() === 'top';
    const hintLong = hud.hint.textContent.length > POWER_HINT.length ? hud.hint.textContent : '';
    const key = [W, H, top, isMatch ? BAR.length + ':' + barContent + ':' + labels.map(b => (b ? b.textContent : '')).join(',') + ':' + hud.matchMsg.textContent : '',
      rowButtons.map(b => (b.hidden ? '-' : b.textContent)).join(','), fineNote ? fineNote.hidden : '', hintLong, nudgeNote.on].join('|');
    if (key === bar.key && hudView === view) return;
    bar.key = key; hudView = view;
    clearPlaces();
    if (top) layoutAbove(W, H); else layoutBehind(W, H);
    placeNudgeNote(W, H, top);   // item 86
    if (!top && hoverAhead) view.setHoverRoom(hoverRoom(W, H));   // item 157
  }
  /**
   * Item 157: the room the HUD leaves for the hover camera behind the ball while the balls roll, in pixels from each
   * edge: under the buttons, the names, the message line and the nudge note at the top, over the help line at the
   * bottom (the power gauge and the cue ball picture are hidden during the roll).
   */
  function hoverRoom(W, H) {
    let top = 0;
    const boxes = clusterBoxes().concat(nameBoxes());
    if (hud.matchMsg.textContent) boxes.push(boxOf(hud.matchMsg.getBoundingClientRect()));
    if (hud.nudgeNote && nudgeNote.on && !hud.nudgeNote.hidden) boxes.push(boxOf(hud.nudgeNote.getBoundingClientRect()));
    for (const b of boxes) if (b.y1 > b.y0 && b.y1 < H / 2) top = Math.max(top, b.y1);
    const hb = hud.hint.getBoundingClientRect();
    const bottom = hb.height > 0 && hb.top > H / 2 ? H - hb.top : 0;
    return { left: 8, top: top + 6, right: 8, bottom: bottom + 6 };
  }
  /** Everything back where index.html and hud.css put it (before each layout, and when the table closes). */
  function clearPlaces(keepAbove) {
    for (const c of LAYOUT_CLASSES) if (!(keepAbove && c === 'above')) hudEl.classList.remove(c);
    hudEl.style.removeProperty('--colW');
    const mb = hud.matchBar.style; mb.top = mb.left = mb.right = '';
    hud.matchBar.classList.remove('line', 'wrap');
    for (const p of ['left', 'right', 'top', 'bottom', 'maxWidth', 'translate']) { hud.matchMsg.style[p] = ''; hud.hint.style[p] = ''; }
    hud.matchMsg.classList.remove('long');
    hud.power.style.left = hud.power.style.top = '';
    hud.power.classList.remove('bare');
    hud.power.style.removeProperty('--gaugeH');
    if (fineNote) for (const p of ['left', 'right', 'top', 'bottom']) fineNote.style[p] = '';
    for (const p of ['left', 'right', 'top', 'bottom', 'translate']) hud.spinBox.style[p] = '';
    hud.spinBox.classList.remove('flat');
    for (const v of ['--spinW', '--spinOX', '--spinOY']) hud.spinBox.style.removeProperty(v);
    hud.overPanel.style.removeProperty('--overTop');
    for (const k of Object.keys(places)) places[k] = '';
  }
  /** The two clusters of buttons as boxes now. */
  const clusterBoxes = () => clusters.map(c => boxOf(c.getBoundingClientRect()));
  /** The lowest edge of the shown buttons. */
  const buttonsBottom = () => Math.max(0, ...clusterBoxes().filter(b => b.y1 > b.y0).map(b => b.y1));
  /** The shown name plates as boxes. */
  const nameBoxes = () => hud.who.filter(w => !w.hidden).map(w => boxOf(w.getBoundingClientRect()));
  const namesBottom = () => Math.max(0, ...nameBoxes().map(b => b.y1));
  /**
   * The buttons a step tighter at a time until the two clusters fit side by side inside the window.
   * @param {string[]} steps  classes for each step ('edges': at the window's edges; 'compact', 'compact2': fewer words)
   */
  function fitButtons(W, steps) {
    let used = '';
    for (const s of steps) {
      hudEl.classList.remove('edges', 'tight', 'compact', 'compact2');
      for (const c of s.split(' ').filter(Boolean)) hudEl.classList.add(c);
      used = s;
      const [L, R] = clusterBoxes();
      if (L.x0 >= FIT.edge - 0.5 && R.x1 <= W - FIT.edge + 0.5 && L.x1 + 8 <= R.x0) return s || 'either side of the middle';
    }
    return used + ' (tight)';
  }
  /**
   * The names in one row in the room x0..x1 (item 61's fit steps, one at a time until it fits; `wrapOk`: a very small
   * window may then take two rows). `line`: one line each (from above in a wide window).
   */
  function layoutNames(W, room, line, wrapOk) {
    const m = hud.matchBar, s = m.style;
    m.classList.toggle('many', BAR.length > 2);
    m.classList.toggle('pair', BAR.length <= 2);
    m.classList.toggle('line', !!line);
    m.classList.remove('wrap');
    s.left = Math.round(room[0]) + 'px'; s.right = Math.round(W - room[1]) + 'px';
    bar.room = room;
    let lv = 0;
    for (;;) {
      setFitStep(lv);
      bar.lastFit = barFits(room);
      if (bar.lastFit || lv >= FIT_STEPS) break;
      lv++;
    }
    if (!bar.lastFit && wrapOk) { m.classList.add('wrap'); bar.lastFit = barFits(room); }
  }
  function barFits(room) {
    const bs = nameBoxes();
    return !bs.length || (Math.min(...bs.map(b => b.x0)) >= room[0] - 0.5 && Math.max(...bs.map(b => b.x1)) <= room[1] + 0.5);
  }
  /** The help line with its longest text (the one while the cue is drawn), measured by fn; then put back. */
  function measureHint(fn) {
    const el = hud.hint, html = el.innerHTML;
    el.innerHTML = '<span class="hl">' + hintHtml(hintLongest()) + '</span>';
    const r = fn(el);
    el.innerHTML = html;
    return r;
  }
  /** The longest help line: the one while the cue is drawn (or the one shown now, if that is longer). */
  const hintLongest = () => (hud.hint.textContent.length > POWER_HINT.length ? hud.hint.textContent : POWER_HINT);
  /** The cue ball picture grows from the right-hand edge of its ball: the small ball lies inside the big one (item 54). */
  function setSpinOrigin() {
    const pad = hud.spinPad, s = hud.spinBox.style;
    s.setProperty('--spinOX', (pad.offsetLeft + pad.offsetWidth) + 'px');
    s.setProperty('--spinOY', (pad.offsetTop + pad.offsetWidth / 2) + 'px');
  }
  /** The cue ball picture's box, open and small (with the ring round the small ball), if its top left were at L, T. */
  function spinBoxes(L, T) {
    const el = hud.spinBox, pad = hud.spinPad, k = spinPic.smallScale, ring = 6 * k;
    const pw = pad.offsetWidth, ox = L + pad.offsetLeft + pw, oy = T + pad.offsetTop + pw / 2;
    return { open: { x0: L, y0: T, x1: L + el.offsetWidth, y1: T + el.offsetHeight },
      small: { x0: ox - pw * k - ring, y0: oy - pw * k / 2 - ring, x1: ox + ring, y1: oy + pw * k / 2 + ring } };
  }
  function putSpin(L, T) { const s = hud.spinBox.style; s.left = L + 'px'; s.top = T + 'px'; s.right = 'auto'; s.bottom = 'auto'; s.translate = '0 0'; }
  /**
   * "Fine aim on (F)": the first place on the list that is inside the window, clear of the table (from above) and of
   * the things listed; else the first.
   * @param {{name:string, at:(w:number, h:number) => {x:number, y:number}}[]} cands
   */
  function placeFine(cands, avoid, table, W, H) {
    if (!fineNote || fineNote.hidden) { places.fine = 'hidden'; return null; }
    const s = fineNote.style;
    s.left = '0px'; s.top = '0px'; s.right = 'auto'; s.bottom = 'auto';
    const fw = fineNote.offsetWidth, fh = fineNote.offsetHeight;
    let pick = null;
    for (const c of cands) {
      const p = c.at(fw, fh);
      if (!p) continue;
      const b = { x0: p.x, y0: p.y, x1: p.x + fw, y1: p.y + fh };
      if (b.x0 < 0 || b.y0 < 0 || b.x1 > W || b.y1 > H) continue;
      if (table && overlaps(b, table, FIT.gap - 1)) continue;
      if (avoid.some(a => overlaps(b, a, THING_GAP))) continue;
      pick = { c, p }; break;
    }
    if (!pick) { const c = cands.find(q => q.at(fw, fh)); pick = c ? { c: { name: c.name + ' (not quite clear)' }, p: c.at(fw, fh) } : null; }
    if (!pick) { places.fine = 'no place'; return null; }
    s.left = Math.round(pick.p.x) + 'px'; s.top = Math.round(pick.p.y) + 'px';
    places.fine = pick.c.name;
    return { x0: pick.p.x, y0: pick.p.y, x1: pick.p.x + fw, y1: pick.p.y + fh };
  }

  // ---- behind the ball
  function layoutBehind(W, H) {
    bar.mode = 'behind'; bar.table = null;
    places.buttons = fitButtons(W, ['', 'edges', 'edges tight', 'edges tight compact', 'edges tight compact compact2']);
    const placed = clusterBoxes().filter(b => b.y1 > b.y0);
    let y = buttonsBottom(), overTop = y;
    if (isMatch) {
      hud.matchBar.style.top = Math.round(y + 7) + 'px';
      // the names keep clear of the left edge's top, where the power gauge goes (and the same at the right, so the row
      // stays in the middle)
      // (when they do not fit that way, they take the whole width and the gauge goes under them)
      const col = Math.ceil(hud.power.getBoundingClientRect().right + 8);
      layoutNames(W, [col, W - col], false, false);
      if (!bar.lastFit) layoutNames(W, [8, W - 8], false, true);
      places.names = bar.namesPlace = 'in the middle, under the buttons';
      y = Math.max(y, namesBottom()); overTop = y;
      placed.push(...nameBoxes());
      // the message pill under the names (as behind.html)
      const m = hud.matchMsg;
      m.style.top = Math.round(y + 11) + 'px';
      bar.msgPlace = 'under the names';
      const mh = m.textContent ? m.getBoundingClientRect().height : 0;
      m.classList.toggle('long', mh > 40);
      if (mh) { placed.push(boxOf(m.getBoundingClientRect())); overTop = y + 11 + mh; }
      y += 11 + Math.max(mh, 31);
    } else places.names = 'none';
    hud.overPanel.style.setProperty('--overTop', Math.round(overTop + 8) + 'px');
    places.hint = 'along the bottom';
    const hintTop = H - 6 - measureHint(el => el.getBoundingClientRect().height);
    // the cue ball picture first: the power gauge keeps clear of it
    spinBehind(W, H, placed);
    // (its place as spinBehind left it: at its top left, or round the middle of the right edge as hud.css puts it)
    const sb = hud.spinBox, spinOpen = spinBoxes(sb.offsetLeft, sb.style.top ? sb.offsetTop : sb.offsetTop - sb.offsetHeight / 2).open;
    const el = hud.power, s = el.style;
    const ghMax = parseFloat(getComputedStyle(el).getPropertyValue('--gaugeH')) || 200;
    let gh = ghMax, pw = null;
    // Item 141 (Jon, 2026-12-03, mock-up A, "more into view"): the power gauge sits low on the screen, upright over the
    // felt just left of the cue's butt (the cue runs up the middle of the screen from the bottom), its bottom a little
    // over the help line. As tall as before at 1080 px high (behindPowerShare of the height), smaller in smaller
    // windows. Its nearest edge stays behindPowerCueGap px from the middle (the cue shifts a little with spin and when
    // raised), and it keeps clear of the cue ball picture and everything above. When the left side is taken it goes
    // the same way right of the cue; when neither fits (a very low window), to the top of the left edge as before.
    const low = lowPowerPlace(W, H, hintTop, ghMax, placed.concat([spinOpen]));
    if (low) { gh = low.gh; pw = low.box; places.power = low.name; }
    else {
      // the place before item 141: the top of the left edge. Behind the ball the pockets turn with the aim and reach
      // up to about 31% of the window's height at its edges (measured, see spinBehind), so the gauge sits in the top
      // part of the left edge, above BEHIND_POCKET_TOP of the height and under anything above it there; only when that
      // leaves too little room (a very low window) it goes from 150 px above the middle, as behind.html, between the
      // things above and the help line.
      s.left = '';
      const extra = el.offsetHeight - ghMax + 6;   // its label, and the crown over its top
      const gx1 = el.getBoundingClientRect().right;
      let under = 8;
      for (const b of placed) if (b.x0 < gx1 + THING_GAP + 4) under = Math.max(under, b.y1 + 6);
      const z0 = under, z1 = H * BEHIND_POCKET_TOP - PLACE_MARGIN;
      let top;
      if (z1 - z0 - extra >= FIT.behindPowerMin) {
        gh = Math.min(ghMax, Math.floor(z1 - z0 - extra)); top = z0;
        places.power = 'the top of the left edge, above the pockets';
      } else {
        // a very low window: down the left edge under what is above it there, as far as the help line
        const y1 = hintTop - 10;
        gh = Math.max(24, Math.min(ghMax, Math.floor(y1 - z0 - extra)));
        top = Math.max(z0, Math.min(H / 2 - FIT.behindPowerUp, y1 - gh - extra));
        places.power = 'the left edge (a low window)';
      }
      if (gh !== ghMax) s.setProperty('--gaugeH', gh + 'px'); else s.removeProperty('--gaugeH');
      s.top = Math.round(top + 6) + 'px';
      pw = powerBox();
    }
    // "Fine aim on (F)": low beside the cue, on the gauge's far side from the cue (else over it); at the left edge,
    // beside the gauge, else over or under it. Clear of the cue ball picture and (low) the cue's strip up the middle.
    const away = pw.x1 <= W / 2 ? -1 : 1, cueStrip = { x0: W / 2 - FIT.behindPowerCueLeast + 8, y0: H / 2, x1: W / 2 + FIT.behindPowerCueLeast - 8, y1: H };
    placeFine(low ? [
      { name: 'beside the power gauge, away from the cue', at: (fw, fh) => ({ x: away < 0 ? pw.x0 - 10 - fw : pw.x1 + 10, y: (pw.y0 + pw.y1) / 2 - fh / 2 }) },
      { name: 'over the power gauge', at: (fw, fh) => ({ x: away < 0 ? pw.x1 - fw : pw.x0, y: pw.y0 - 8 - fh }) },
    ] : [
      { name: 'beside the power gauge', at: (fw, fh) => ({ x: pw.x1 + 10, y: pw.y0 + Math.min(gh, 60) / 2 - fh / 2 }) },
      { name: 'over the power gauge', at: (fw, fh) => ({ x: Math.max(FIT.edge, (pw.x0 + pw.x1) / 2 - fw / 2), y: pw.y0 - 6 - 8 - fh }) },
      { name: 'under the power gauge', at: (fw, fh) => ({ x: Math.max(FIT.edge, (pw.x0 + pw.x1) / 2 - fw / 2), y: pw.y1 + 8 }) },
    ], placed.concat([spinOpen], low ? [cueStrip] : []), null, W, H);
  }
  /** The power gauge on the screen as a box: the element and, when it is drawn in 3D, its canvas (a little wider). */
  function powerBox() {
    const b = boxOf(hud.power.getBoundingClientRect()), c = hud.power.querySelector('canvas.g3d');
    if (c && c.style.display !== 'none') {
      const q = c.getBoundingClientRect();
      if (q.width > 0) { b.x0 = Math.min(b.x0, q.left); b.y0 = Math.min(b.y0, q.top); b.x1 = Math.max(b.x1, q.right); b.y1 = Math.max(b.y1, q.bottom); }
    }
    return b;
  }
  /**
   * Item 141: the power gauge low beside the cue (see layoutBehind): left of it, else right of it, sized for the
   * window. Places it and returns its size and box, or null (nothing changed) when neither side is clear.
   * @param {Object[]} avoid  boxes to keep clear of
   */
  function lowPowerPlace(W, H, hintTop, ghMax, avoid) {
    const el = hud.power, s = el.style;
    const bottom = hintTop - FIT.behindPowerHintGap, highest = H * FIT.behindPowerHighest;
    let gh = Math.min(ghMax, Math.round(H * FIT.behindPowerShare));
    s.left = '0px'; s.top = '0px';
    s.setProperty('--gaugeH', gh + 'px');
    let e = powerBox();   // its box when its top left is at 0, 0 (the label, and the 3D canvas's margins round the box)
    // a low window: smaller, down to behindPowerLeast, so its top stays under `highest`
    if (bottom - (e.y1 - e.y0) < highest) {
      gh = Math.floor(gh - (highest - (bottom - (e.y1 - e.y0))));
      if (gh < FIT.behindPowerLeast) { s.left = s.top = ''; s.removeProperty('--gaugeH'); return null; }
      s.setProperty('--gaugeH', gh + 'px');
      e = powerBox();
    }
    // (a narrow window: a little nearer, as the cue there is thinner too; the label is the widest part, the tube's
    // own edge stays about 20 px further out)
    const gap = Math.max(FIT.behindPowerCueLeast, Math.min(FIT.behindPowerCueGap, W * FIT.behindPowerCueShare)), top = bottom - e.y1;
    for (const side of [-1, 1]) {
      const left = side < 0 ? W / 2 - gap - e.x1 : W / 2 + gap - e.x0;
      const box = { x0: left + e.x0, y0: top + e.y0, x1: left + e.x1, y1: top + e.y1 };
      if (box.x0 < FIT.edge || box.x1 > W - FIT.edge || box.y0 < 0) continue;
      if (avoid.some(a => a && a.x1 > a.x0 && overlaps(box, a, THING_GAP))) continue;
      s.left = Math.round(left) + 'px'; s.top = Math.round(top) + 'px';
      return { gh, box: powerBox(), name: side < 0 ? 'low, left of the cue' : 'low, right of the cue (the left is taken)' };
    }
    s.left = s.top = ''; s.removeProperty('--gaugeH');
    return null;
  }
  /**
   * Behind the ball the pockets move with every turn of the aim, and the far ones land near the middle of the screen's
   * height. Measured over 15 places of the cue ball and 12 aims each (1280 x 720 and 800 x 600), no pocket ever reached
   * higher than 31% of the window's height at its right edge. So in a wide window the small cue ball picture is lifted
   * up the right edge until it ends above BEHIND_POCKET_TOP of the height (but never onto anything above it).
   */
  function spinBehind(W, H, placed) {
    setSpinOrigin();
    places.spin = 'the middle of the right edge, as in behind.html';
    const el = hud.spinBox, pad = hud.spinPad, k = spinPic.smallScale, ring = 6 * k, pw = pad.offsetWidth;
    const bw = el.offsetWidth, bh = el.offsetHeight, L = W - 14 - bw, homeT = H / 2 - bh / 2;
    // a tall window: the bottom right, where it was before item 69 (the pockets cross the middle of the right edge there)
    if (W < H) { putSpin(L, H - 50 - bh); places.spin = 'the bottom of the right edge (a tall window)'; return; }
    const ballMid = pad.offsetTop + pw / 2;   // the small ball's middle, from the box's top
    let T = H * BEHIND_POCKET_TOP - PLACE_MARGIN - ring - pw * k / 2 - ballMid;
    if (T >= homeT) return;
    const ballX0 = L + pad.offsetLeft + pw - pw * k - ring;
    let under = 6;
    for (const b of placed) if (b.x1 > ballX0 - THING_GAP) under = Math.max(under, b.y1 + THING_GAP);
    T = Math.max(T, under + ring + pw * k / 2 - ballMid, 6);
    if (T >= homeT) return;
    putSpin(L, T);
    places.spin = 'behind the ball: higher on the right edge';
  }

  // ---- from above
  function layoutAbove(W, H) {
    hudEl.classList.add('above');
    const a = tryAbove('cols', W, H), b = tryAbove('bands', W, H);
    const best = a.ok && (!b.ok || a.size > b.size + 0.5) ? tryAbove('cols', W, H) : b;
    finishAbove(best, W, H);
  }
  /**
   * One layout from above, measured: its bands and columns give the room for the table, the view fits the table into
   * it, and the table's box on the screen comes back with the layout. ok: everything has its place.
   * @param {'cols'|'bands'} mode
   */
  function tryAbove(mode, W, H) {
    clearPlaces(true);
    hudEl.classList.add(mode);
    const g = FIT.gap, e = FIT.edge;
    const t = { mode, ok: true, room: null, rect: null, size: 0, colBottom: [0, 0], spin: null, top: 0 };
    let side, top;
    if (mode === 'cols') {
      // the columns as wide as their widest button, both the same
      const cw = Math.ceil(Math.max(...clusters.map(c => c.getBoundingClientRect().width)));
      hudEl.style.setProperty('--colW', cw + 'px');
      if (cw > FIT.colMax) t.ok = false;
      side = e + cw + g;
      t.colBottom = clusterBoxes().map(b => b.y1);
      places.buttons = 'two columns beside the table';
      if (isMatch) {
        hud.matchBar.style.top = '4px';
        layoutNames(W, [side, W - side], true, false);
        if (!bar.lastFit) t.ok = false;
        top = namesBottom() + g;
        places.names = bar.namesPlace = 'one line each, in the band above the table';
      } else top = g;
    } else {
      places.buttons = 'along the top edge: ' + fitButtons(W, ['', 'tight', 'tight compact', 'tight compact compact2']);
      const bb = buttonsBottom();
      side = FIT.gutter;
      t.spin = spinFlat(W, bb);
      let y = bb;
      if (isMatch) {
        hud.matchBar.style.top = Math.round(bb + FIT.bandGap) + 'px';
        // clear of the small cue ball at the right, the row still in the middle
        const off = Math.max(8, W - t.spin.small.x0 + THING_GAP + 2);
        layoutNames(W, [off, W - off], false, true);
        y = Math.max(y, namesBottom());
        places.names = bar.namesPlace = 'under the buttons, in the band above the table';
      }
      top = Math.max(y, t.spin.open.y1, t.spin.small.y1) + g;
    }
    t.top = top;
    const bottom = bottomBand(mode, W) + g;
    t.room = { left: side, top, right: side, bottom };
    view.setAboveRoom(t.room);
    t.rect = tableRect();
    t.size = t.rect.x1 - t.rect.x0;
    if (mode === 'cols') {
      // each column must hold the power gauge (left) and the cue ball picture (right) under its buttons
      const bandTop = H - bottom + g;
      if (bandTop - t.colBottom[0] - 14 < FIT.powerMin + 70) t.ok = false;
      if (bandTop - t.colBottom[1] - 8 < FIT.spinMin + 110) t.ok = false;
    }
    if (t.size < 40) t.ok = false;
    return t;
  }
  /** The table's box on the screen from above: the wood's outer edge with the pocket castings. */
  function tableRect() {
    const a = view.pocketsFromAbove(), r = { ...a.outer };
    for (const p of a.pockets) { r.x0 = Math.min(r.x0, p.x0); r.y0 = Math.min(r.y0, p.y0); r.x1 = Math.max(r.x1, p.x1); r.y1 = Math.max(r.y1, p.y1); }
    return r;
  }
  /**
   * The band under the table: the message line and the help line side by side (in practice the help line alone, in the
   * middle), each as tall as it gets: the help with its longest text, the message with at least FIT.msgLines lines kept
   * free, so the table does not move as the lines change. Returns its height.
   */
  function bottomBand(mode, W) {
    const e = FIT.edge, m = hud.matchMsg.style, h = hud.hint.style;
    if (isMatch) {
      // the message takes msgShare of the width (from the left edge, or up to the middle), the help line the rest
      const split = Math.round(mode === 'cols' ? W / 2 : e + (W - 2 * e) * (FIT.msgShare || 0.42));
      if (mode === 'cols') { m.left = 'auto'; m.right = (W - split + 4) + 'px'; m.maxWidth = (split - 4 - e) + 'px'; }
      else { m.left = e + 'px'; m.right = 'auto'; m.maxWidth = (split - 4 - e) + 'px'; }
      h.left = (split + 4) + 'px'; h.right = 'auto'; h.maxWidth = (W - e - split - 4) + 'px';
      if (mode !== 'cols') { h.left = 'auto'; h.right = e + 'px'; }
    } else { h.left = '50%'; h.right = 'auto'; h.translate = '-50% 0'; h.maxWidth = (W - 2 * e) + 'px'; }
    const hintH = measureHint(el => el.getBoundingClientRect().height);
    let msgH = 0;
    if (isMatch) {
      const cs = getComputedStyle(hud.matchMsg);
      msgH = FIT.msgLines * (parseFloat(cs.lineHeight) || 16) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      if (hud.matchMsg.textContent) msgH = Math.max(msgH, hud.matchMsg.getBoundingClientRect().height);
    }
    return 4 + Math.ceil(Math.max(hintH, msgH));
  }
  /**
   * The flat cue ball card (the narrow layout from above): at the top right, its small ball just under the buttons; it
   * opens over that band, never over the table (the band is made as tall as the open card).
   */
  function spinFlat(W, bb) {
    const el = hud.spinBox, pad = hud.spinPad, k = spinPic.smallScale, ring = 6 * k;
    el.classList.add('flat');
    el.style.setProperty('--spinW', FIT.flatBall + 'px');
    setSpinOrigin();
    const pw = pad.offsetWidth, L = W - FIT.edge - el.offsetWidth;
    const T = Math.max(FIT.edge, bb + THING_GAP + ring + pw * k / 2 - (pad.offsetTop + pw / 2));
    putSpin(L, T);
    places.spin = 'a flat card at the top right (it opens over the band above the table)';
    return spinBoxes(L, T);
  }
  /** The layout from above, chosen: the lines under the table, the power gauge, the fine aim line, the cue ball picture. */
  function finishAbove(t, W, H) {
    const r = t.rect, e = FIT.edge, g = FIT.gap;
    bar.mode = t.mode; bar.table = r;
    const bandTop = H - t.room.bottom + g;   // where the band under the table starts
    if (isMatch) {
      bar.msgPlace = t.mode === 'cols' ? 'under the table, left of the middle' : 'under the table, on the left';
      hud.matchMsg.classList.toggle('long', !!hud.matchMsg.textContent && hud.matchMsg.getBoundingClientRect().height > 40);
      places.hint = t.mode === 'cols' ? 'under the table, right of the middle' : 'under the table, on the right';
    } else places.hint = 'under the table, in the middle';
    hud.overPanel.style.setProperty('--overTop', Math.round(t.top) + 'px');
    const placed = clusterBoxes().filter(b => b.y1 > b.y0).concat(isMatch ? nameBoxes() : []);
    // the power gauge's old place (before item 153) in the dark left of the table, as tall as there is room for
    // (powerMax at most): still worked out, as the place the "Fine aim on (F)" line keeps to
    const el = hud.power, s = el.style;
    s.setProperty('--gaugeH', FIT.powerMax + 'px');
    let extra = el.offsetHeight - FIT.powerMax + 6;   // its upright label, and the crown over its top
    const fine = fineNote && !fineNote.hidden ? fineNote.offsetHeight + 8 : 0;
    const y0 = t.mode === 'cols' ? t.colBottom[0] + 14 : r.y0 + 6, y1 = t.mode === 'cols' ? bandTop - 4 - fine : r.y1 - 2;
    // a very small window: no room for the word under the gauge
    if (y1 - y0 - extra < 40) { el.classList.add('bare'); extra = el.offsetHeight - FIT.powerMax + 6; }
    const gh = Math.max(24, Math.min(FIT.powerMax, Math.floor(y1 - y0 - extra)));
    s.setProperty('--gaugeH', gh + 'px');
    const total = gh + extra, mid = (r.y0 + r.y1) / 2;
    const top = Math.max(y0, Math.min(mid - total / 2, y1 - total));
    const pwW = el.offsetWidth;
    s.left = Math.round(Math.max(3, r.x0 / 2 - pwW / 2)) + 'px';
    s.top = Math.round(top + 6) + 'px';
    const pw = boxOf(el.getBoundingClientRect());
    placed.push(pw);
    // "Fine aim on (F)"
    const cl = clusterBoxes();
    const fineBox = placeFine(t.mode === 'cols' ? [
      { name: 'left of the table, low', at: (fw, fh) => ({ x: Math.max(e, Math.min(r.x0 - g - fw, (pw.x0 + pw.x1) / 2 - fw / 2)), y: pw.y1 + 8 }) },
      { name: 'left of the table', at: (fw, fh) => ({ x: Math.max(e, Math.min(r.x0 - g - fw, (pw.x0 + pw.x1) / 2 - fw / 2)), y: pw.y0 - 6 - 8 - fh }) },
    ] : [
      { name: 'between the buttons', at: (fw, fh) => ({ x: (cl[0].x1 + cl[1].x0) / 2 - fw / 2, y: (cl[0].y0 + cl[0].y1) / 2 - fh / 2 }) },
      { name: 'under the buttons, left', at: (fw, fh) => ({ x: e, y: Math.max(cl[0].y1, cl[1].y1) + FIT.bandGap }) },
      { name: 'under the buttons, right', at: (fw, fh) => ({ x: (t.spin ? t.spin.small.x0 : W - e) - THING_GAP - 2 - fw, y: Math.max(cl[0].y1, cl[1].y1) + FIT.bandGap }) },
    ], placed, r, W, H);
    if (fineBox) placed.push(fineBox);
    topPowerSize(W, H);
    places.power = 'beside the cue stick, on the table (item 153)';
    // the cue ball picture
    if (t.mode === 'cols') {
      // right of the table, under the buttons: the open card as wide as the dark there allows (a smaller ball if need be)
      const sideR = W - r.x1, room = sideR - g - e, sp = hud.spinBox;
      const y0s = t.colBottom[1] + 8, y1s = bandTop - 4;
      let ball = Math.max(32, Math.min(FIT.spinMax, Math.floor(room - 30)));   // the card is the ball and 30 px (hud.css)
      sp.style.setProperty('--spinW', ball + 'px');
      while (ball > 32 && sp.offsetHeight > y1s - y0s) { ball -= 4; sp.style.setProperty('--spinW', ball + 'px'); }
      setSpinOrigin();
      const bw = sp.offsetWidth, bh = sp.offsetHeight;
      const L = r.x1 + g + Math.max(0, (room - bw) / 2);
      const T = Math.max(y0s, Math.min(mid - bh / 2, y1s - bh));
      putSpin(Math.round(L), Math.round(T));
      places.spin = 'right of the table, under the buttons' + (ball < FIT.spinMax ? ', smaller (' + ball + ' px ball)' : '');
    }
  }
  // ---- item 153 (Jon, 2026-12-04: "when in top view the power meter should still be by the cue stick but maybe a little
  // smaller"): from above the power gauge sits on the table beside the cue stick, as behind the ball (item 141), a
  // little smaller (hudFit.topPowerScale of its size behind the ball). Its place follows the cue stick each picture
  // (placeTopPower): beside it, on the player's left (as behind the ball) or else the right, kept clear of the cue
  // stick's line (so also of the cue ball and the straight aim line ahead of it) and inside the table's box on the
  // screen (or, where neither side is clear there, as at a corner, inside the window). It glides there
  // (hudFit.topPowerEaseSec) and jumps only while it cannot be seen.
  const topPower = { x: 0, y: 0, side: 1, shown: false, ext: { x0: 0, y0: 0, x1: 0, y1: 0 }, gh: 0, clear: 0 };
  /** The gauge's size from above (set with the layout): topPowerScale of its height behind the ball. */
  function topPowerSize(W, H) {
    const el = hud.power, s = el.style;
    el.classList.remove('bare');
    s.removeProperty('--gaugeH');
    hudEl.classList.remove('above');   // its height behind the ball, as hud.css gives it for this window
    const behindMax = parseFloat(getComputedStyle(el).getPropertyValue('--gaugeH')) || 200;
    hudEl.classList.add('above');
    const gh = Math.max(FIT.topPowerLeast, Math.round(Math.min(behindMax, Math.round(H * FIT.behindPowerShare)) * FIT.topPowerScale));
    s.setProperty('--gaugeH', gh + 'px');
    topPower.gh = gh;
    s.left = topPower.x.toFixed(1) + 'px'; s.top = topPower.y.toFixed(1) + 'px';
  }
  /**
   * Item 153: the gauge's place from above for this picture, beside the cue stick.
   * @param {number} dt  @param {boolean} seen  the gauge can be seen now (else it jumps to its place)
   * @param {number} cbx  @param {number} cbz  the cue ball on the table  @param {number} yawNow  the aim
   */
  function placeTopPower(dt, seen, cbx, cbz, yawNow) {
    if (view.getMode() !== 'top' || !bar.table) { topPower.shown = false; return; }
    const r = bar.table, s = hud.power.style;
    // its box now, from its top left (the label, and the 3D canvas round the tube, which may show only once drawn)
    const pb = powerBox(), L0 = parseFloat(s.left) || 0, T0 = parseFloat(s.top) || 0;
    const ex = topPower.ext = { x0: pb.x0 - L0, y0: pb.y0 - T0, x1: pb.x1 - L0, y1: pb.y1 - T0 };
    const Wd = window.innerWidth, Hd = window.innerHeight, m = FIT.edge;
    const a = view.tableToScreen(cbx, cbz), b = view.tableToScreen(cbx - Math.sin(yawNow) * 0.3, cbz + Math.cos(yawNow) * 0.3);
    let ux = b.x - a.x, uy = b.y - a.y;
    const pxPerM = Math.hypot(ux, uy) / 0.3;
    if (!(pxPerM > 1e-6)) return;
    ux /= pxPerM * 0.3; uy /= pxPerM * 0.3;            // along the cue stick, from the cue ball toward the butt
    const hw = (ex.x1 - ex.x0) / 2, hh = (ex.y1 - ex.y0) / 2, cx0 = (ex.x0 + ex.x1) / 2, cy0 = (ex.y0 + ex.y1) / 2;
    const eu = Math.abs(ux) * hw + Math.abs(uy) * hh;   // the box's half size along the cue stick
    const back = geom.ballRadius * pxPerM + FIT.topPowerBack + eu;
    /**
     * Where the box's middle goes on side sd (1: the player's left, -1: the right), kept inside the box b, and how clear
     * of the cue's line it is.
     */
    const at = (sd, b) => {
      const nx = -uy * sd, ny = ux * sd, en = Math.abs(nx) * hw + Math.abs(ny) * hh;
      let x = a.x + ux * back + nx * (FIT.topPowerCueGap + en), y = a.y + uy * back + ny * (FIT.topPowerCueGap + en);
      x = b.x1 - b.x0 > 2 * hw ? Math.max(b.x0 + hw, Math.min(b.x1 - hw, x)) : (b.x0 + b.x1) / 2;
      y = b.y1 - b.y0 > 2 * hh ? Math.max(b.y0 + hh, Math.min(b.y1 - hh, y)) : (b.y0 + b.y1) / 2;
      return { x, y, sd, clear: (x - a.x) * nx + (y - a.y) * ny - en };   // pixels between the cue's line and the box
    };
    // this side, then the other, inside the table's box; then the same inside the window; the first clear one wins
    const win = { x0: m, y0: m, x1: Wd - m, y1: Hd - m }, need = FIT.topPowerCueGap * 0.5;
    const tries = [at(topPower.side, r), at(-topPower.side, r), at(topPower.side, win), at(-topPower.side, win)];
    const p = tries.find(q => q.clear >= need) || tries.reduce((best, q) => (q.clear > best.clear ? q : best));
    topPower.side = p.sd;
    const wantX = p.x - cx0, wantY = p.y - cy0;          // the element's top left
    if (!seen || !topPower.shown) { topPower.x = wantX; topPower.y = wantY; }
    else {
      const k = 1 - Math.exp(-Math.max(0, dt) / Math.max(0.01, FIT.topPowerEaseSec));
      topPower.x += (wantX - topPower.x) * k; topPower.y += (wantY - topPower.y) * k;
    }
    topPower.shown = seen;
    topPower.clear = p.clear;
    const l = topPower.x.toFixed(1) + 'px', t = topPower.y.toFixed(1) + 'px';
    if (s.left !== l) s.left = l;
    if (s.top !== t) s.top = t;
  }
  /** The bottom line for the player who waits. */
  function watchHint() {
    if (online && !online.up()) return '';
    const p = state.turn;
    if (state.phase === 'over') return '';
    if (p === me) return state.phase === 'rolling' ? '' : 'Your shot in a moment';
    if (state.phase === 'rolling') return '';
    if (online && !online.seatUp(p)) return '';   // the 12-foot table: they are away (the top line says so)
    return state.phase === 'place' ? NAMES[p] + ' has the cue ball in hand' : NAMES[p] + ' is aiming' + (allowTop ? ' · V: view from above' : '');
  }
  const labels = hud.who.map(w => w.querySelector('.nm') || w.querySelector('b'));
  const oldLabels = labels.map(b => (b ? b.textContent : ''));
  /** The names on the match bar: one per player (Player 3 and 4 only on the big table), one line each when there are more than two. */
  function showNames() {
    if (online || vsCpu) labels.forEach((b, i) => { if (b && BAR[i] && b.textContent !== BAR[i]) b.textContent = BAR[i]; });
    hud.who.forEach((w, i) => { w.hidden = i >= BAR.length; w.classList.toggle('me', !!online && bigOnline && i === me); });
    hud.matchBar.classList.toggle('many', BAR.length > 2);
    // item 61: one row in player order: the first half of the names in the left half (the odd one on the left with 3).
    // Note 2 (Jon, 2026-12-02, against 3 computers: "it doesnt order us on turn right so it gets confusing"): the row
    // follows the TURN order (state.order, shuffled at the start of each game), so the turn moves left to right along it.
    const seq = turnSeq(), nLeft = Math.ceil(seq.length / 2);
    if (barHalves[0] && barHalves[1]) seq.forEach((p, k) => { if (hud.who[p]) barHalves[k < nLeft ? 0 : 1].appendChild(hud.who[p]); });
    laidOrder = seq.join(',');
    bar.key = '';
  }
  /** @returns {number[]} the players in the order they take turns (seat order when the game has no turn order) */
  function turnSeq() {
    const n = Math.min(BAR.length, hud.who.length), o = state && Array.isArray(state.order) ? state.order : null;
    if (o && o.length === n && o.every(p => p >= 0 && p < n)) return o.slice();
    const seq = []; for (let p = 0; p < n; p++) seq.push(p); return seq;
  }
  let laidOrder = '';
  showNames();
  hud.matchBar.hidden = !isMatch; hud.matchMsg.hidden = !isMatch; hud.rackBtn.hidden = isMatch;
  hud.aimHelpBtn.hidden = aimHelpChoices().length < 2; hud.viewBtn.hidden = !allowTop;   // item 18: in a match too, when there is a choice
  if (hud.nudgeBtn) hud.nudgeBtn.hidden = isMatch;   // practice only; a match has the host's lobby setting (or ?nudge=1 at this PC)
  showNudgeBtn();
  hud.overPanel.hidden = true; hud.overWait.hidden = true; hud.rematchBtn.disabled = false;

  function stop() {
    if (!running) return;
    stopRolling(); stopWin();
    document.removeEventListener('visibilitychange', onVisibility);
    hud.matchBar.hidden = true; hud.matchMsg.hidden = true; hud.overPanel.hidden = true; hud.rackBtn.hidden = false;
    hud.aimHelpBtn.hidden = false; hud.viewBtn.hidden = false; hud.overWait.hidden = true; hud.rematchBtn.disabled = false;
    if (hud.nudgeBtn) hud.nudgeBtn.hidden = true;
    labels.forEach((b, i) => { if (b) b.textContent = oldLabels[i]; });
    hud.who.forEach((w, i) => { w.hidden = i >= 2; w.classList.remove('turn', 'win', 'me'); });
    hud.matchBar.classList.remove('many', 'pair', 'line', 'wrap', 'over');
    // item 61: the names back in their places in index.html, the bar and the line as they were
    hud.who.forEach((w, i) => { if (homeHalf[i]) homeHalf[i].appendChild(w); });
    for (let k = 1; k <= FIT_STEPS; k++) hud.matchBar.classList.remove('fit' + k);
    hud.matchMsg.textContent = ''; hud.matchMsg.classList.remove('foul', 'long'); hud.hint.textContent = '';
    endNudgeNote();   // item 86
    clearPlaces();   // item 69: everything as index.html and hud.css put it (the view behind the ball)
    hud.powerFill.style.height = '0%'; hud.powerFill.classList.remove('lit');
    if (hud.sunk) hud.sunk.forEach(el => { if (el) el.textContent = ''; });
    running = false;
    input.setMode('off'); input.setTable(false); input.release();
    view.dispose();
    confetti.dispose();   // item 106
    if (gauge3d) gauge3d.dispose();   // item 136
    delete window.GAME.debug.practice;
  }

  // ==================================================================================== the computer player (item 26)
  // On a computer player's turn this PC (online: only the host's) thinks a few milliseconds every picture (the rules'
  // startBotTurn / thinkBot, the unfinished work kept here, never in the game's state), then shows the cue where it will
  // shoot (or the cue ball where it will put it) for a short pause, then plays the action exactly as a player's: at this
  // PC on the next tick; online numbered into the one action stream and sent to everyone, so every PC runs the same rules.
  const botCfg = o.bot || null;
  const botTurn = (botCfg && botCfg.turn) || { pauseSec: 0.5, thinkMsPerFrame: 6 };
  const cpu = { key: '', job: null, action: null, wait: 0, thinkMs: 0, frames: 0,
    stats: { decisions: 0, worstFrameMs: 0, worstDecisionMs: 0, lastDecisionMs: 0, lastFrames: 0, actions: 0 } };
  /** The pull (0 to 1) that would give this speed with the cue at its lowest, for drawing the computer's stroke. */
  function speedToPull(speed) {
    const p = controls.power;
    const share = speed / phys.shot.maxShotSpeed;
    const x = (share - p.minShare) / (1 - p.minShare);
    return Math.max(0, Math.min(1, Math.pow(Math.max(0, x), 1 / p.curve)));
  }
  /** @param {number} dt */
  function cpuTurn(dt) {
    const p = state.turn;
    const ready = state.phase === 'aim' || state.phase === 'place';
    if (!botCfg || !ready || !isCpu(p)) { cpu.key = ''; cpu.job = null; cpu.action = null; return; }
    if (online) { if (!(online.up() && sync.queue.length === 0 && sync.restDone === sync.applied)) return; }
    else if (pending.length) return;
    const key = (online ? 'g' + sync.game + ':' + sync.applied : 'l' + gameNo + ':' + record.shots.length) + ':' + p + ':' + state.phase;
    if (cpu.key !== key) {
      cpu.key = key; cpu.action = null; cpu.wait = 0; cpu.thinkMs = 0; cpu.frames = 0; cpu.thrust = null;
      cpu.job = rules.startBotTurn(state, data, botCfg);
      sync.aimIn = null; sync.shown.ghost = null;   // nothing chosen yet
    }
    if (!cpu.job) return;
    if (!cpu.action) {
      const t0 = performance.now();
      let done = cpu.job.done;
      while (!done) {
        done = rules.thinkBot(cpu.job, data, botCfg, 30);
        if (performance.now() - t0 >= botTurn.thinkMsPerFrame) break;
      }
      const ms = performance.now() - t0;
      cpu.thinkMs += ms; cpu.frames++;
      if (ms > cpu.stats.worstFrameMs) cpu.stats.worstFrameMs = ms;
      if (!done) return;
      cpu.action = rules.botAction(cpu.job);
      cpu.wait = botTurn.pauseSec;
      cpu.stats.decisions++; cpu.stats.lastDecisionMs = cpu.thinkMs; cpu.stats.lastFrames = cpu.frames;
      if (cpu.thinkMs > cpu.stats.worstDecisionMs) cpu.stats.worstDecisionMs = cpu.thinkMs;
      showCpuAim(cpu.action);
      return;
    }
    cpu.wait -= dt;
    if (cpu.wait > 0) return;
    const a = cpu.action;
    // item 36 (Jon, 2026-12-03: "make sure teh break stutter thing doesnt happen in game either"): the computer's cue
    // is pushed forward from where it is drawn back, speeding up, over bot.json turn.thrustSec, and the shot goes when
    // the tip reaches the ball (before: it jumped the whole way in 0.05 s). On this PC only; online the computer's shot
    // goes as before, so both players see the same.
    let shownPull = -1;
    if (!online && a.type === 'shoot' && botTurn.thrustSec > 0) {
      if (!cpu.thrust) cpu.thrust = { t: 0, from: sync.shown.pull };
      cpu.thrust.t += dt;
      const u = Math.min(1, cpu.thrust.t / botTurn.thrustSec), pl = cpu.thrust.from * (1 - u * u);
      sync.shown.pull = pl;
      if (sync.aimIn) sync.aimIn.pull = pl;
      if (u < 1) return;
      cpu.thrust = null; shownPull = 0;
    }
    cpu.action = null; cpu.job = null;
    cpu.stats.actions++;
    playCpu(a, p, shownPull);
  }
  /** The computer's choice, drawn as another player's cue is: where it aims (or where the cue ball goes down). */
  function showCpuAim(a) {
    const s = sync.shown;
    const aim = a.type === 'shoot'
      ? { seq: sync.applied, yaw: Math.atan2(a.dirX, -a.dirZ), pull: speedToPull(a.speed), offX: a.offX || 0, offY: a.offY || 0, elevDeg: minElev, ghost: null }
      : { seq: sync.applied, yaw: s.yaw, pull: 0, offX: 0, offY: 0, elevDeg: minElev, ghost: { x: a.x, z: a.z, ok: true } };
    sync.aimIn = aim;
    if (online) online.send(make.aim(sync.game, sync.applied, aim));
  }
  /**
   * The computer player's action, played as a player's.
   * @param {Object} a @param {number} p
   * @param {number} [shownPull]  the cue's drawn-back pull when it strikes (0: it was already pushed to the ball); -1: as the shot's speed
   */
  function playCpu(a, p, shownPull = -1) {
    if (online) {
      const pull = a.type === 'shoot' ? speedToPull(a.speed) : 0;
      const entry = { seq: ++sync.known, by: p, action: a, pull };
      sync.queue.push(entry);
      online.send(make.act(sync.game, entry.seq, p, a, pull));   // applied below in its order, like any other player's
      return;
    }
    pending.push(a);
    if (a.type === 'shoot') {
      const cb = state.balls[0];
      view.strike(cb.x, cb.y, cb.z, { dirX: a.dirX, dirZ: a.dirZ, elevSin: a.elevSin, elevCos: a.elevCos, offX: a.offX, offY: a.offY, pull: shownPull >= 0 ? shownPull : speedToPull(a.speed) });
      yaw = Math.atan2(a.dirX, -a.dirZ); sync.shown.yaw = yaw;
    } else if (a.type === 'place') endPlacing();
  }

  // ==================================================================================== online
  const T = online ? online.timing : null;
  const sync = {
    game: 0,
    known: 0,          // the highest action number known (applied or waiting)
    applied: 0,        // the number of the last action applied
    restDone: -1,      // the action whose rest point was handled last
    /** @type {{seq:number, by:number, action:Object, pull:number}[]} */
    queue: [],         // known, not yet applied
    /** @type {{seq:number, by:number, action:Object, pull:number}[]} */
    mine: [],          // this player's own actions (sent again after taking over the host's state)
    myHash: new Map(), hostHash: new Map(),
    mismatches: 0, checks: 0, adopted: 0,
    aimOut: { at: 0, sig: '' },
    /** @type {Object|null} */
    aimIn: null, aimInCount: 0,
    shown: { yaw: 0, pull: 0, offX: 0, offY: 0, elevDeg: minElev, ghost: null },
    rematch: [false, false, false, false],   // who pressed Rematch, by player
    // the T nudge (item 41)
    /** @type {{seq:number, by:number}[]} */
    nudgeAsks: [],     // host: nudges pressed (here, or asked by the friend) for the roll of action seq, not yet applied
    /** @type {{seq:number, tick:number, by:number}[]} */
    nudges: [],        // friend: nudges the host applied, waiting for this PC to reach their tick
    /** @type {{seq:number, state:Object, acts:{tick:number, action:Object}[]}|null} */
    rollBase: null,    // friend: the state at the start of the roll now in play, and every action applied in it since
  };

  /** This player may act now: their turn, the table at rest, nothing waiting, and the friend connected. */
  function myTurnFree() {
    return !!online && online.up() && state.turn === me && state.phase !== 'rolling' && state.phase !== 'over' && sync.queue.length === 0;
  }
  /** A new game of the match, numbered `game`. */
  function startOnlineGame(game, opts) {
    sync.game = game; sync.known = 0; sync.applied = 0; sync.restDone = -1;
    sync.queue = []; sync.mine = []; sync.myHash.clear(); sync.hostHash.clear();
    sync.aimIn = null; sync.rematch = [false, false, false, false];
    sync.nudgeAsks = []; sync.nudges = []; sync.rollBase = null;
    setNames(onlinePlayers(opts)); showNames();   // a rematch may have fewer players (one who was away is left out)
    newGame(opts);
    sync.shown.yaw = 0; sync.shown.ghost = null;
  }
  /**
   * Online ticking: only while balls roll or to apply an action, so both PCs make the same ticks.
   * @param {number} dt
   */
  function onlineTicks(dt) {
    acc += dt;
    while (acc >= TICK) {
      const r = onlinePass();
      if (r === 0) { acc = 0; savePrev(); break; }
      if (r === 1) acc -= TICK;
    }
    if (state.phase !== 'rolling') restPoint();
  }
  /**
   * One step of online play: a tick of the roll, or the next waiting action. The frame loop and the skip (item 49)
   * both go through here, so a skipped shot is worked out exactly as a watched one.
   * @returns {0|1|2} 0 nothing to do, 1 a tick was made, 2 a waiting action was dropped (not its player's turn; no tick)
   */
  function onlinePass() {
    if (state.phase === 'rolling') rollingTick();
    else if (sync.queue.length) {
      const q = sync.queue.shift();
      sync.applied = q.seq;
      // an action is only used on its player's turn; both PCs check this on the same state, so they agree
      if (state.turn === q.by && state.phase !== 'over') {
        if (q.by !== me) showRemoteAction(q);
        // friend: keep the state at the strike, to play the roll again if a nudge comes in late
        if (me > 0 && q.action && q.action.type === 'shoot') sync.rollBase = { seq: q.seq, state: cloneState(state), acts: [{ tick: state.tick, action: q.action }] };
        tick([q.action]);
      } else { restPoint(); return 2; }
    } else return 0;
    if (state.phase !== 'rolling') restPoint();
    return 1;
  }
  /** Item 49: the other player's actions wait to be played on this PC (it was hidden while they played). */
  function skipNeeded() {
    for (const q of sync.queue) if (q.by !== me) return true;
    return false;
  }
  const skipStats = { presses: 0, auto: 0, ticks: 0, actions: 0, lastTicks: 0 };   // presses: every skip; auto: those done on coming back to the tab (item 72)
  /**
   * Item 49: Space while the other player's shots wait; item 72: also by itself on coming back to the tab. Everything waiting (and the roll in play) is worked through the
   * rules at once, through the same steps as when watching (so the fingerprints still match the other PC and the host's
   * nudges still land on their ticks), with no sounds, no drops and no jolts. It stops once none of their actions wait
   * and the table is at rest.
   */
  function skipWaiting() {
    skipStats.presses++;
    const a0 = sync.applied;
    let n = 0;
    skipping = true;
    try {
      for (let guard = 0; guard < 60 * 600 * 50; guard++) {
        if (!skipNeeded() && state.phase !== 'rolling') break;
        const r = onlinePass();
        if (r === 0) break;
        if (r === 1) n++;
      }
    } finally { skipping = false; }
    skipStats.ticks += n; skipStats.lastTicks = n; skipStats.actions += sync.applied - a0;
    acc = 0; savePrev(); view.snapCamera();   // no glide from where the camera was, no ball drawn between two places
  }
  /**
   * One tick of a roll, online. Host: with the nudges pressed for this roll (its own and the friend's), and the
   * friend is told the tick of each nudge the rules took. Friend: with the host's nudges that belong to this tick.
   */
  function rollingTick() {
    const t = state.tick, seq = sync.applied;
    if (me === 0) {
      const acts = [];
      sync.nudgeAsks = sync.nudgeAsks.filter(n => {
        if (n.seq === seq) { acts.push({ type: 'nudge', by: n.by, dirX: n.dirX, dirZ: n.dirZ }); return false; }
        return n.seq > seq;   // an ask for a roll that is over is dropped
      });
      const events = tick(acts);
      for (const e of events) if (e.type === 'nudge') online.send(make.nudge(sync.game, seq, t, e.player, e.dirX, e.dirZ));
      return;
    }
    const acts = [];
    sync.nudges = sync.nudges.filter(n => {
      if (n.seq === seq && n.tick === t) { acts.push({ type: 'nudge', by: n.by, dirX: n.dirX, dirZ: n.dirZ }); return false; }
      return n.seq > seq || (n.seq === seq && n.tick > t);
    });
    if (sync.rollBase && sync.rollBase.seq === seq) for (const a of acts) sync.rollBase.acts.push({ tick: t, action: a });
    tick(acts);
  }
  /**
   * Friend: the host applied a nudge. Use it at its tick: wait for that tick, or, when this PC is already past it,
   * play the roll again from the strike with the nudge in it. When neither can be done, take the host's state.
   * @param {{seq:number, tick:number, by:number}} n
   */
  function nudgeFromHost(n) {
    if (n.seq > sync.applied) { sync.nudges.push(n); nudgeStats.waited++; return; }        // that shot has not started here yet
    if (n.seq === sync.applied && state.phase === 'rolling' && n.tick >= state.tick) { sync.nudges.push(n); nudgeStats.waited++; return; }
    if (n.seq === sync.applied && n.tick < state.tick && rollAgainWith(n)) { nudgeStats.rollbacks++; return; }
    nudgeStats.heals++;
    console.info('[online] a nudge from the host came too late to play again (action ' + n.seq + ', tick ' + n.tick + '): taking the host\'s state');
    online.send(make.needState(sync.game));
  }
  /**
   * Friend: play the roll in play again from the strike, with nudge `n` added at its tick, up to the tick this PC
   * had reached (or until the balls rest, as both PCs stop ticking there).
   * @param {{seq:number, tick:number, by:number}} n
   * @returns {boolean} false when there is no copy of this roll's start to play from
   */
  function rollAgainWith(n) {
    const base = sync.rollBase;
    if (!base || base.seq !== n.seq || n.tick < base.state.tick) return false;
    const target = state.tick;
    let at = base.acts.length;
    while (at > 0 && base.acts[at - 1].tick > n.tick) at--;
    const nudge = { type: 'nudge', by: n.by, dirX: n.dirX, dirZ: n.dirZ };
    base.acts.splice(at, 0, { tick: n.tick, action: nudge });
    const s = cloneState(base.state);
    const shown = [];
    let k = 0;
    for (let guard = 0; guard < 60 * 600; guard++) {
      while (k < base.acts.length && base.acts[k].tick < s.tick) k++;
      const acts = [];
      while (k < base.acts.length && base.acts[k].tick === s.tick) acts.push(base.acts[k++].action);
      const t = s.tick;
      const ev = step(s, data, acts);
      if (t >= n.tick) { for (const e of ev) shown.push(e); noteNudges(ev, t); }   // what happened before the nudge has been seen already
      if (s.phase !== 'rolling' || s.tick >= target) break;
    }
    state = s;
    // the record for the replay check: the nudge in its place
    let r = record.shots.length;
    while (r > 0 && record.shots[r - 1].tick > n.tick) r--;
    record.shots.splice(r, 0, { tick: n.tick, action: nudge });
    sync.restDone = -1;                 // fingerprint this roll again when it rests
    sync.myHash.delete(n.seq);
    savePrev();
    onEvents(shown, null);
    return true;
  }
  /** The other player's action is being applied here: their cue strokes, and the aim stays where they shot. */
  function showRemoteAction(q) {
    const a = q.action;
    if (a.type === 'shoot') {
      const cb = state.balls[0];
      if (!skipping) view.strike(cb.x, cb.y, cb.z, { dirX: a.dirX, dirZ: a.dirZ, elevSin: a.elevSin, elevCos: a.elevCos, offX: a.offX, offY: a.offY, pull: q.pull });
      yaw = Math.atan2(a.dirX, -a.dirZ); sync.shown.yaw = yaw;
    } else if (a.type === 'place') endPlacing();
  }
  /** The table has come to rest after action `applied`: fingerprint it (the host sends it, the friend compares). */
  function restPoint() {
    if (sync.restDone === sync.applied) return;
    sync.restDone = sync.applied;
    if (state.phase !== 'place' && ghost) endPlacing();
    else if (state.phase === 'place' && !ghost) startPlacing();
    const h ={ seq: sync.applied, tick: state.tick, hash: hashState(state) };
    if (me === 0) {
      online.send(make.check(sync.game, h.seq, h.tick, h.hash));
      online.save(state.phase === 'over' ? null : snapshot());
    } else {
      sync.myHash.set(h.seq, h);
      compareChecks();
    }
  }
  /** Friend: compare my fingerprints with the host's; on a difference, ask for the host's state. */
  function compareChecks() {
    for (const [seq, hh] of sync.hostHash) {
      const mine = sync.myHash.get(seq);
      if (!mine) continue;
      sync.hostHash.delete(seq); sync.myHash.delete(seq);
      sync.checks++;
      if (mine.hash !== hh.hash || mine.tick !== hh.tick) {
        sync.mismatches++;
        console.info('[online] state differs from the host after action ' + seq + ' (tick ' + mine.tick + '/' + hh.tick + '): taking the host\'s state');
        online.send(make.needState(sync.game));
      }
    }
    // keep the lists short: anything far behind will never be matched
    for (const m of [sync.hostHash, sync.myHash]) for (const k of m.keys()) if (k < sync.applied - 20) m.delete(k);
  }
  /**
   * Host: everything the friend needs to carry on from here. The host's own state is swapped for its JSON copy
   * first, so both PCs hold exactly the same numbers (JSON turns -0 into 0).
   */
  function snapshot(forSending) {
    const copy = JSON.parse(JSON.stringify(state));
    if (forSending) { state = copy; savePrev(); }
    return {
      game: sync.game, opts: record.opts, settings: online.settings, state: forSending ? JSON.parse(JSON.stringify(copy)) : copy,
      seq: sync.applied, queue: sync.queue.map(q => ({ ...q })), rematch: { list: sync.rematch.slice() },
    };
  }
  /**
   * Take over a state from the host (after a difference, a reconnect, or a saved match).
   * @param {Object} s       the state (already a fresh copy)
   * @param {number} seq     the host's last applied action
   * @param {Object[]} queue the host's actions still waiting
   */
  function adoptState(s, seq, queue) {
    state = s;
    sync.applied = seq;
    sync.restDone = state.phase === 'rolling' ? -1 : seq;   // a rolling state gets its fingerprint checked when it rests
    const waiting = (queue || []).filter(q => q && typeof q.seq === 'number' && q.seq > seq).map(q => ({ ...q }));
    let top = waiting.length ? waiting[waiting.length - 1].seq : seq;
    // my own actions the host does not have yet: number them on and send them again
    const known = new Set(waiting.map(q => q.seq));
    const resend = [];
    for (const m of sync.mine) {
      if (m.seq <= seq || known.has(m.seq)) continue;
      const again = { ...m, seq: ++top };
      waiting.push(again); resend.push(again);
    }
    sync.queue = waiting; sync.mine = waiting.filter(q => q.by === me);
    sync.known = top;
    sync.myHash.clear();
    for (const k of [...sync.hostHash.keys()]) if (k <= seq) sync.hostHash.delete(k);
    sync.adopted++;
    // the nudge: the host's state already holds every nudge it applied so far; a later one may still need the roll
    // played again, so a rolling state taken over becomes the new start of the roll
    sync.nudges = []; sync.nudgeAsks = [];
    sync.rollBase = me > 0 && state.phase === 'rolling' ? { seq, state: cloneState(state), acts: [] } : null;
    pending = []; acc = 0;
    savePrev(); view.snapCamera();
    if (state.phase === 'place') { if (!ghost) startPlacing(); } else if (ghost || viewBeforePlace) endPlacing();
    message = state.phase === 'over' ? '' : state.phase === 'place' ? says(state.turn, 'has the cue ball in hand', 'have the cue ball in hand')
      : state.phase === 'aim' ? NAMES[state.turn] + ' to shoot' : message;
    for (const r of resend) online.send(make.act(sync.game, r.seq, r.by, r.action, r.pull));
  }
  /** Rematch pressed here. */
  function pressRematch() {
    if (!online.up() || sync.rematch[me]) return;
    sync.rematch[me] = true;
    online.send(make.rematch(sync.game, true, me));
    maybeRematch();
  }
  /**
   * Host: once every connected player pressed Rematch, the next game starts, with the winner breaking. The 12-foot
   * table: a player who is away then is left out of the next game, the others move up (Player 4 may become Player 3),
   * and the turn order carries on from the winner without them (when the winner is the one away, the next in the order
   * who is still there breaks).
   */
  function maybeRematch() {
    if (me !== 0 || state.phase !== 'over' || !sync.rematch[0]) return;
    // a computer player is always ready for a rematch (item 26)
    if (!bigOnline) { if (!sync.rematch[1] && !isCpu(1)) return; }
    else {
      if (!online.up()) return;
      for (let p = 1; p < NAMES.length; p++) if (online.seatUp(p) && !sync.rematch[p] && !isCpu(p)) return;
    }
    // item 84: the rule set (a match kept from before item 84 got the nearest one from keptMatchSettings)
    const rs = online.settings.rules === 'tournament' ? 'tournament' : 'bar';
    const opts = { size, seed: (Date.now() % 4294967296) >>> 0, mode: 'match', rules: rs, breaker: state.winner };
    if (bigOnline && state.order) {
      const map = online.rematchSeats(), old = state.order;
      const order = old.filter(p => p < map.length && map[p] >= 0).map(p => map[p]);
      let breaker = map[state.winner];
      for (let k = 1; !(breaker >= 0) && k <= old.length; k++) { const q = old[(old.indexOf(state.winner) + k) % old.length]; if (map[q] >= 0) breaker = map[q]; }
      opts.order = order; opts.breaker = breaker >= 0 ? breaker : 0;
      if (order.length > 2) opts.players = order.length;
    }
    if (online.settings.nudge === true && rs !== 'tournament') opts.nudge = true;
    if (online.settings.ballsBack === true) opts.ballsBack = true;
    if (online.settings.ballSize !== 'normal' && BALL_SIZES.includes(online.settings.ballSize)) opts.ballSize = online.settings.ballSize;   // items 62 and 66
    const game = sync.game + 1;
    online.send(make.start(game, opts, online.settings));
    startOnlineGame(game, opts);
  }
  /** The shooter's cue, sent about 12 times a second (and once a second when it does not move). */
  function sendAim(pull) {
    if (!online.up() || state.turn !== me || (state.phase !== 'aim' && state.phase !== 'place')) return;
    const now = performance.now();
    if (now - sync.aimOut.at < 1000 / T.aimSendPerSec) return;
    const a = { yaw, pull, offX: spinX, offY: spinY, elevDeg, ghost: state.phase === 'place' && ghost ? { x: ghost.x, z: ghost.z, ok: !!ghost.ok } : null };
    const sig = [a.yaw.toFixed(4), a.pull.toFixed(3), a.offX.toFixed(3), a.offY.toFixed(3), a.elevDeg.toFixed(1), a.ghost ? a.ghost.x.toFixed(3) + ',' + a.ghost.z.toFixed(3) + a.ghost.ok : ''].join('|');
    if (sig === sync.aimOut.sig && now - sync.aimOut.at < T.aimResendMs) return;
    sync.aimOut.at = now; sync.aimOut.sig = sig;
    online.send(make.aim(sync.game, sync.applied, a));
  }
  /** Glide the other player's cue toward the newest values. */
  function smoothRemote(dt) {
    const t = sync.aimIn, s = sync.shown;
    if (!t || state.turn === me || t.seq !== sync.applied) return;   // only the cue of the turn being played now
    const k = 1 - Math.exp(-dt * (T ? T.aimSmoothing : 12));
    let d = t.yaw - s.yaw;
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    s.yaw += d * k;
    s.pull += (t.pull - s.pull) * k; s.offX += (t.offX - s.offX) * k; s.offY += (t.offY - s.offY) * k; s.elevDeg += (t.elevDeg - s.elevDeg) * k;
    if (t.ghost) {
      if (!s.ghost) s.ghost = { x: t.ghost.x, z: t.ghost.z, ok: !!t.ghost.ok };
      else { s.ghost.x += (t.ghost.x - s.ghost.x) * k; s.ghost.z += (t.ghost.z - s.ghost.z) * k; s.ghost.ok = !!t.ghost.ok; }
    } else if (state.phase === 'place' && ghost) s.ghost = s.ghost || { ...ghost };
  }
  /** A player number a message may carry: 0 to 3, and in this game. */
  const isPlayer = p => typeof p === 'number' && p >= 0 && p < 4 && Math.floor(p) === p;
  /**
   * A message from another PC for the table (online.js passes these on). The host is the hub: a friend's action, cue,
   * and rematch press are taken here and sent on to every other friend; a friend hears everything from the host.
   * @param {Object} msg  already checked by net/protocol.js validate()
   * @param {number} [from]  the player who sent it (on a friend's PC always 0, the host)
   */
  function onMessage(msg, from) {
    if (!running) return;
    const host = me === 0, sender = typeof from === 'number' ? from : host ? 1 : 0;
    if (msg.type === 'start') { if (!host) startOnlineGame(msg.game, msg.opts); return; }
    if (msg.type === 'resume') { if (!host) carryOn(msg); return; }
    if (msg.game !== sync.game) return;   // from an earlier game of the match
    if (msg.type === 'act') {
      if (msg.seq <= sync.known || !isPlayer(msg.by)) return;
      if (host && msg.by !== sender) return;   // a friend acts only for themselves
      sync.known = msg.seq;
      sync.queue.push({ seq: msg.seq, by: msg.by, action: msg.action, pull: msg.pull });
      if (host) online.sendExcept(sender, msg);   // on to the other friends, in the host's order
    } else if (msg.type === 'aim') {
      // only the shooter sends it; each PC draws it only for the action now in play (seq)
      sync.aimIn = msg; sync.aimInCount++;
      if (host) online.sendExcept(sender, msg);
    }
    else if (msg.type === 'check' && !host) { sync.hostHash.set(msg.seq, msg); compareChecks(); }
    else if (msg.type === 'needState' && host) {
      const s = snapshot(true);
      online.sendTo(sender, make.state(sync.game, s.seq, s.state, s.queue));
    } else if (msg.type === 'state' && !host) adoptState(msg.state, msg.seq, msg.queue);
    else if (msg.type === 'rematch') {
      const by = host ? sender : msg.by;
      if (!isPlayer(by) || (host && msg.by !== sender)) return;
      sync.rematch[by] = !!msg.want;
      if (host) online.sendExcept(sender, msg);
      maybeRematch();
    } else if (msg.type === 'nudgeAsk' && host) {
      // a friend nudged: taken on the next rolling tick of that roll (the rules check the way and that it is their first this shot, item 86), else dropped
      if (msg.seq >= sync.applied) sync.nudgeAsks.push({ seq: msg.seq, by: sender, dirX: msg.dirX, dirZ: msg.dirZ });
    } else if (msg.type === 'nudge' && !host && isPlayer(msg.by)) nudgeFromHost({ seq: msg.seq, tick: msg.tick, by: msg.by, dirX: msg.dirX, dirZ: msg.dirZ });
  }
  /** Carry on from a 'resume' message or a saved match. */
  function carryOn(r) {
    if (r.game !== sync.game) {
      sync.game = r.game; sync.mine = []; sync.known = 0;
      record = { opts: r.opts, shots: [] };
      setNames(onlinePlayers(r.opts)); showNames();
    }
    adoptState(r.state, r.seq, r.queue);
    const rm = r.rematch || {};
    // rematch.list: who pressed, by player; a match kept from before item 42 stage 3 has host and guest
    sync.rematch = Array.isArray(rm.list) ? [0, 1, 2, 3].map(p => !!rm.list[p]) : [!!rm.host, !!rm.guest, false, false];
  }

  // ---- the 12-foot table (item 42 stage 3): a friend who is away. The host's PC waits up to awayWaitMs (data/net.json)
  // for them when it is their turn, then sends the rules' 'skip' action for them; a later turn of theirs while they are
  // still away is skipped at once. A friend who left on purpose is skipped at once. The clock is here, never in the rules.
  const awayWait = Number(testQ.get('awayWait')) > 0 ? Number(testQ.get('awayWait')) : (T && T.awayWaitMs) || 60000;   // ?awayWait=ms: test only
  const away = [0, 1, 2, 3].map(() => ({ waited: false, since: 0 }));
  let awaySig = '';
  const awayStats = { skips: 0, waits: 0, skipMs: [] };   // skipMs: how long each skip came after the turn was theirs (test only)
  let dueSeq = -1, dueAt = 0;
  function awayCheck() {
    const n = NAMES.length;
    for (let p = 1; p < 4; p++) if (p >= n || online.seatUp(p)) { away[p].waited = false; away[p].since = 0; }
    let waitFor = -1;
    const p = state.turn;
    const atRest = (state.phase === 'aim' || state.phase === 'place') && sync.queue.length === 0 && sync.restDone === sync.applied;
    if (state.players && online.up() && atRest && p > 0 && p < n && !online.seatUp(p)) {
      const a = away[p];
      if (dueSeq !== sync.game * 100000 + sync.applied) { dueSeq = sync.game * 100000 + sync.applied; dueAt = Date.now(); }
      if (online.seatLeft(p)) a.waited = true;
      if (!a.waited && !a.since) { a.since = Date.now(); awayStats.waits++; }
      if (a.waited || Date.now() - a.since >= awayWait) {
        a.waited = true; a.since = 0;
        const entry = { seq: ++sync.known, by: p, action: { type: 'skip', player: p }, pull: 0 };
        sync.queue.push(entry);
        online.send(make.act(sync.game, entry.seq, p, entry.action, 0));
        awayStats.skips++; awayStats.skipMs.push(Date.now() - dueAt);
      } else waitFor = p;
    }
    const skipping = away.map((a, i) => i > 0 && i < n && a.waited && !online.seatUp(i));
    const sig = waitFor + ':' + skipping.join();
    if (sig !== awaySig) { awaySig = sig; online.setWait(waitFor, waitFor >= 0 ? Math.max(0, awayWait - (Date.now() - away[waitFor].since)) : 0, skipping); }
  }

  if (online) {
    if (online.resume) { newGame(online.resume.opts); startNudgeNote(false); carryOn(online.resume); }   // item 86: carrying on is not a start
    else startOnlineGame(online.game, online.opts);
  } else rack(vsCpu ? 0 : undefined);   // item 164: against the computer you break the first game (a rematch: the winner)
  showButtons();

  // ---- test only (look stage): set up a moment to look at, from the address
  let testFreeze = Number(testQ.get('freeze')) || 0, testClock = 0;
  if (testQ.get('view') === 'top' && allowTop) { view.setMode('top'); showButtons(); }
  if (testQ.get('testlight')) view.testLight(Number(testQ.get('testlight')) || 2);   // test only: ?testlight=2 lights the pockets up
  if (testQ.get('cam')) view.setDebugCamera(/^[-\d.,]+$/.test(testQ.get('cam')) ? testQ.get('cam').split(',').map(Number) : testQ.get('cam'));
  if (testQ.get('aim')) yaw = Number(testQ.get('aim')) * Math.PI / 180;
  const look = online ? null : testQ.get('look'), put = (id, x, z) => { const b = state.balls[id]; b.x = x; b.z = z; b.y = geom.ballRadius; savePrev(); };
  if (look === 'break') queueShot(1);
  if (look === 'raised') setElev(30);
  if (look === 'rail') { put(0, geom.halfW - 0.12, 0.62); yaw = -Math.PI / 2 + 0.25; }
  if (look === 'railClose') { put(0, geom.halfW - 0.045, 0.62); yaw = -Math.PI / 2 + 0.25; }
  if (look === 'pot') {   // ball 1 just short of the near right corner pocket, the cue ball behind it on the same line
    const p = geom.pockets[5], ux = Math.SQRT1_2, uz = Math.SQRT1_2;
    put(1, p.x - ux * 0.25, p.z - uz * 0.25); put(0, p.x - ux * 0.6, p.z - uz * 0.6);
    yaw = Math.atan2(ux, -uz); queueShot(Number(testQ.get('pull')) || 0.45);
  }
  if (testQ.get('info')) {   // test only: show the view's numbers on screen
    const box = document.body.appendChild(document.createElement('pre'));
    box.style.cssText = 'position:fixed;left:10px;top:60px;margin:0;color:#fff;background:#000c;font:14px monospace;padding:6px;z-index:9';
    setInterval(() => { box.textContent = JSON.stringify({ view: view.info(), audio: window.GAME.debug.audio() }, null, 1); }, 500);
  }
  requestAnimationFrame(frame);

  // debug helpers for the practice table (build rule: only under window.GAME.debug)
  window.GAME.debug.practice = {
    state: () => state,
    view: () => view.info(),
    /** Item 157: the hover camera's look ahead (the last shot's). */
    hoverAhead: () => (hoverAhead ? hoverAhead.info() : null),
    /** Test only (item 157): the camera of the last picture and the balls on the screen. */
    camNow: () => view.camNow(),
    events: () => ({ count: eventCount, last: lastEvents }),
    record: () => record,
    /** The table's shape: pockets, the line, the half length and width. */
    geom: () => ({ size, pockets: geom.pockets.map(p => ({ x: p.x, z: p.z, r: p.r, kind: p.kind })), lineZ: geom.lineZ, halfW: geom.halfW, halfL: geom.halfL, R: geom.ballRadius, ballSize,
      rackCount: rackCount(), rackZ: geom.rackZ }),   // item 75: the balls racked (15, 22 or 29) and the foot spot
    /** Aim by degrees (0 = straight down the table, positive = right). */
    setAim(deg) { yaw = deg * Math.PI / 180; },
    /** Test only: where the cue points now, degrees (0 toward the rack end, positive to the right). */
    aimDeg() { return yaw * 180 / Math.PI; },
    aim: () => yaw * 180 / Math.PI,
    /** Where the tip hits (-1 to 1) and the cue angle in degrees. */
    setSpin(x, y) { setSpin(x, y); return { x: spinX, y: spinY }; },
    setElev(deg) { setElev(deg); return elevDeg; },
    spin: () => ({ x: spinX, y: spinY, elevDeg }),
    /** The aim help's last look-ahead (items 40 and 60, the full lines), or null when it is not in use. */
    preview: () => pvLast,
    /** Item 60: the lines handed to the view in the last picture (the short aim help's cut lines, or the full ones), or null. */
    aimLines: () => pvDrawn,
    /** Item 60: the pull the lines assume for a pull of the cue (a medium shot while it cannot shoot). */
    linePull: p => linePull(p),
    /** What the look-ahead has cost so far: runs, average, highest and last time in ms. */
    previewStats: () => ({ runs: pvStats.runs, avgMs: pvStats.runs ? pvStats.totalMs / pvStats.runs : 0, maxMs: pvStats.maxMs, lastMs: pvStats.lastMs }),
    /** Test only: time n look-aheads of the shot as it stands now (pull 0 to 1), in ms each. */
    previewCost(n, pull) {
      if (state.phase !== 'aim') return null;
      const a = shotFrom(yaw, pull, elevDeg, spinX, spinY), times = [];
      for (let i = 0; i < (n || 20); i++) { const t0 = performance.now(); previewShot(state, data, a, previewLimits); times.push(performance.now() - t0); }
      times.sort((p, q) => p - q);
      return { n: times.length, minMs: times[0], medianMs: times[times.length >> 1], maxMs: times[times.length - 1] };
    },
    /** Item 165, test only: press Q (the arrowheads over your balls), and what shows now. */
    showBalls() { showYourBalls(); return view.marksInfo(); },
    marks: () => view.marksInfo(),
    /** Test only (items 163 and 164): a local match starts a new game now, broken by this player (as a rematch is by its winner). */
    rackFor(p) { if (!isMatch || online || !(p >= 0 && p < players)) return false; rack(p); return state.breaker; },
    /** Test only: stop the clock this many seconds from now (the picture keeps drawing); 0 lets it run again. */
    freeze(sec) { testFreeze = sec > 0 ? testClock + sec : 0; },
    /** Test only: turn (right) and tilt (down) the waiting player's standing view by these degrees on the next frame, as the mouse would (item 91; nothing elsewhere since item 156). */
    look(yawDeg, downDeg) { testLook.yaw += (yawDeg || 0) * Math.PI / 180; testLook.down += (downDeg || 0) * Math.PI / 180; },
    /** Test only: show this pull (0 to 1) instead of the mouse's; -1 gives the mouse back. */
    setPull(p) { debugPull = p; },
    /** Test only: the parts drawn at a point of the picture (x, y from 0 to 1 from the top left), nearest first. */
    pick(x, y) { return view.pick(x, y); },
    /** Test only: the colour drawn at a point of the picture. */
    pixel(x, y, inFrame) { return view.pixel(x, y, inFrame); },
    /** Test only: milliseconds to draw the picture as it stands, averaged over n drawings (the graphics card waited for). */
    frameCost(n) { return view.timeFrames(n || 100); },
    /** Test only (item 123): what each part of the picture costs (view.partCosts). */
    partCosts(n) { return view.partCosts(n || 20); },
    /** Test only (item 123): the ball shadows the new way against the old, pixel by pixel, and both timed (view.shadowPathDiff). */
    shadowPathDiff(n) { return view.shadowPathDiff(n || 20); },
    /** Test only: switch the picture quality, as the settings screen does. */
    setQuality(name) { view.setQuality(name); if (gauge3d) gauge3d.setQuality(view.info().quality); return view.info().quality; },
    /** Item 136: the 3D power gauge now (level, glow, draws, sizes), or null when it is switched off in the data. */
    power3d: () => (gauge3d ? gauge3d.info() : null),
    /** Item 136, test only: milliseconds for one drawing of the 3D gauge, averaged over n (the graphics card waited for). */
    power3dCost(n) { return gauge3d ? gauge3d.time(n || 40) : null; },
    /** Test only (item 166): draw this player's own cue stick on every turn (for pictures of it in the standing view). */
    ownCueAlways(on) { testOwnCue = !!on; },
    /** Test only: a fingerprint of the tracks hard shots left on the felt (both players online must have the same). */
    tracks: () => view.tracksPrint(),
    /** Shoot with a pull of 0 to 1, as if the mouse had done it. Online: only on your turn (returns false otherwise). */
    shoot(pull) {
      if (state.phase !== 'aim') return online ? false : state.phase;
      if (!isMatch && view.racking()) return 'racking';   // the rack's wooden triangle is still being shown
      const ok = queueShot(Math.max(0, Math.min(1, pull)));
      return online ? ok : state.phase;
    },
    place(x, z) {
      if (state.phase === 'place' && canPlaceCue(state, data, x, z) && (!online || myTurnFree())) { act({ type: 'place', x, z }, 0); endPlacing(); return true; }
      return false;
    },
    /** Test only: move the cue ball in hand as the mouse would. */
    moveGhost(x, z) { if (ghost) { ghost.x = x; ghost.z = z; ghost.ok = canPlaceCue(state, data, x, z); } return ghost; },
    message: () => message,
    /** Item 106, test only: start the gold confetti now (as on a win), and what is falling. */
    confetti() { confetti.start(); return confetti.info(); },
    confettiInfo: () => confetti.info(),
    confettiHold() { confetti.hold(); return confetti.info(); },
    /** The nudge (item 41): as if W A S D ('up', 'down', 'left', 'right') were pressed now. False when it does nothing. */
    nudge(way) { return pressNudge(way || 'up'); },
    /** Practice: the table's nudge button (on true / false). Applied on the next tick. */
    setNudge(on) { if (isMatch) return false; practiceNudge = !!on; pending.push({ type: 'nudgeSetting', on: practiceNudge }); return true; },
    /** The nudge: on or off, who has used theirs in this shot (item 86), what this PC did, and every nudge the rules took here ("game:action:tick:player" -> way). */
    nudgeInfo: () => ({ on: nudgeOn(), used: state.nudge ? (state.nudge.used ? state.nudge.used.slice() : []) : null, stats: { ...nudgeStats }, seen: [...nudgesSeen.entries()],
      ways: { up: view.screenWayToTable('up'), down: view.screenWayToTable('down'), left: view.screenWayToTable('left'), right: view.screenWayToTable('right') },
      jolts: view.info().nudges }),
    /** Item 86: the start note: shown now, how long so far, how many times it was shown, its text, box and place, and the table's box from above. */
    nudgeNoteInfo: () => {
      const el = hud.nudgeNote, r = el && !el.hidden ? el.getBoundingClientRect() : null;
      return { on: nudgeNote.on, t: nudgeNote.t, shows: nudgeNote.shows, faded: !!el && el.classList.contains('fade'), text: el ? el.textContent : '',
        expect: NUDGE_NOTE, seconds: NUDGE_NOTE_SEC + NUDGE_NOTE_FADE, box: r ? { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom } : null,
        pointer: el ? getComputedStyle(el).pointerEvents : '', place: places.note, table: view.getMode() === 'top' ? bar.table : null,
        hintHidden: hud.hint.style.visibility === 'hidden' };
    },
    setView(m) { if (m !== 'top' || allowTop) view.setMode(m); showButtons(); return view.getMode(); },
    setAimHelp(name) { if (aimHelpChoices().includes(name)) aimHelp = AIM_HELP.indexOf(name); showButtons(); return AIM_HELP[aimHelp]; },
    aimHelpChoices: () => aimHelpChoices(),
    rack,
    /** Practice racks again as the R key, the Rack button and the auto rack do: with the wooden triangle's show. */
    rerack() { if (!isMatch) rerackPractice(); return view.racking(); },
    /** The wooden triangle's show: playing or not, where it is (view/rackTriangle.js). */
    racking: () => view.info().rack,
    /** The replay check: run the recorded shots again from the start and compare the hash. Only meaningful while the balls are at rest. */
    replayCheck() {
      const live = hashState(state), again = runReplay(data, JSON.parse(JSON.stringify(record)));
      while (again.state.tick < state.tick) step(again.state, data, []);   // the live table has sat still for a while longer
      const replay = hashState(again.state);
      return { same: replay === live, live, replay, shots: record.shots.length, tick: state.tick, phase: state.phase };
    },
    // ---- online only
    /** Where this PC is: game, actions known/applied, tick, fingerprint, whose turn, and the check counters. */
    sync: () => ({ online: !!online, side: me, players: NAMES.length, game: sync.game, known: sync.known, applied: sync.applied, restDone: sync.restDone,
      waiting: sync.queue.length, tick: state.tick, phase: state.phase, turn: state.turn, winner: state.winner, breaker: state.breaker,
      hash: hashState(state), atRest: state.phase !== 'rolling' && sync.queue.length === 0 && sync.restDone === sync.applied,
      free: online ? myTurnFree() : true, checks: sync.checks, mismatches: sync.mismatches, adopted: sync.adopted,
      rematch: sync.rematch.slice(), view: view.getMode(), allowTop, aimHelp: AIM_HELP[aimHelp] }),
    /** The newest cue values from the other player, and what is drawn now. */
    remoteAim: () => ({ last: sync.aimIn, count: sync.aimInCount, shown: { ...sync.shown, ghost: sync.shown.ghost ? { ...sync.shown.ghost } : null } }),
    /** Test only: nudge a ball so this PC's state differs (to see the host's state heal it). */
    corrupt() { const b = state.balls.find(x => x.id > 0 && x.where === 'table'); if (b) b.x += 1e-7; return !!b; },
    /** Online: press Rematch. */
    rematch() { if (state.phase === 'over') pressRematch(); return sync.rematch.slice(); },
    /** Test only (item 49): the table acts as if its tab were hidden (true) or shown again (false). */
    hide(on) { testHidden = !!on; if (on) wasHidden = true; },
    /** Item 49: whether Space would skip now, and what the skips did so far (presses, ticks worked through, actions applied). */
    skipInfo: () => ({ available: !!online && catchUp, waitingTheirs: skipNeeded(), waiting: sync.queue.length, ...skipStats, soundCalls, drops: view.info().drops, nudges: view.info().nudges }),
    /** Test only: the felt spot under a point of the canvas (pixels from its top left), or null. */
    screenToTable: (x, y) => view.screenToTable(x, y),
    /** Test only (item 69): where a felt spot (at ball height) is on the canvas, in pixels from its top left. */
    tableToScreen: (x, z) => view.tableToScreen(x, z),
    /** Test only (item 69): the cue ball in hand now ({x, z, ok}), or null. */
    ghost: () => (ghost ? { ...ghost } : null),
    /** Item 54: the cue ball picture now: open or small, shown or hidden, the ball's place and size on screen, and how long it stays open. */
    spinPicture: () => {
      const r = hud.spinPad.getBoundingClientRect();
      return { open: hud.spinBox.classList.contains('open'), shown: hud.spinBox.style.visibility !== 'hidden', openLeft: spinOpenLeft,
        ball: { left: r.left, top: r.top, width: r.width, height: r.height }, scale: getComputedStyle(hud.spinBox).scale };
    },
    /**
     * Item 26: the computer players: who they are, whether one is thinking or pausing now, and what the thinking cost on
     * this PC (the most milliseconds in one picture, the longest decision in milliseconds of thinking, decisions made).
     */
    cpu: () => ({ players: NAMES.map((n, p) => isCpu(p)), names: NAMES.slice(), bar: BAR.slice(), thinking: !!cpu.job && !cpu.action, pausing: !!cpu.action,
      pauseLeft: cpu.wait, ...cpu.stats }),
    /** Item 42 stage 3 (host, 12-foot table): the wait for players who are away, and the skips sent so far. */
    awayInfo: () => ({ waitMs: awayWait, away: away.map(a => ({ ...a })), stats: { ...awayStats, skipMs: awayStats.skipMs.slice() }, names: BAR.slice(), me }),
    /**
     * Item 61: the match bar and the message line as laid out now: the view, the fit step, split or whole, the gap and
     * the room of each half, every name box and text line on screen, the pockets from above (from the view).
     */
    barInfo: () => {
      const box = el => { const r = el.getBoundingClientRect(); return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; };
      const rg = document.createRange(); rg.selectNodeContents(hud.matchMsg);
      // item 69: the smallest text on a name plate (the name, or the kind line)
      const fontOf = w => Math.min(...[...w.querySelectorAll('.nm, .kd')].map(e => parseFloat(getComputedStyle(e).fontSize)));
      return { view: view.getMode(), W: window.innerWidth, H: window.innerHeight, players: BAR.length, level: bar.level, fits: bar.lastFit,
        mode: bar.mode, room: bar.room, msgPlace: bar.msgPlace, line: hud.matchBar.classList.contains('line'), wrap: hud.matchBar.classList.contains('wrap'),
        boxes: hud.who.filter(w => !w.hidden).map(w => ({ id: w.id, half: w.parentElement.id, text: w.textContent, ...box(w),
          font: fontOf(w), icons: w.querySelectorAll('.sunk i').length })),
        halves: barHalves.map(box), msg: hud.matchMsg.textContent, msgLines: [...rg.getClientRects()].filter(r => r.width > 0.5).map(r => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom })),
        msgBox: box(hud.matchMsg), msgFont: Math.min(...[hud.matchMsg, ...hud.matchMsg.querySelectorAll('*')].filter(e => e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) > 0).map(e => parseFloat(getComputedStyle(e).fontSize))),
        hint: box(hud.hint), power: box(hud.power), buttons: box(hud.matchBar.ownerDocument.querySelector('.hudrow')),
        above: view.pocketsFromAbove(), table: view.getMode() === 'top' ? tableRect() : null, aboveRoom: view.aboveRoom(), places: { ...places },
        topPower: { side: topPower.side, clear: +topPower.clear.toFixed(1), gh: topPower.gh, shown: topPower.shown } };   // item 153
    },
    /** Item 67, test only: the pockets as the camera in use shows them now (behind the ball too). */
    pocketsOnScreen: () => view.pocketsOnScreen(),
    /** Test only: show this text on the message line instead of the game's (null gives the game's line back). */
    testLine(text) { testLine = typeof text === 'string' ? text : null; },
    /** Lines on screen now. */
    lines: () => ({ top: hud.matchMsg.textContent, bottom: hud.hint.textContent, over: hud.overPanel.hidden ? '' : hud.overText.textContent + ' / ' + hud.overWhy.textContent + ' / ' + hud.overWait.textContent }),
  };

  return { stop, onMessage, snapshot: () => (online ? snapshot(true) : null), running: () => running,
    /** Online: this PC is now player n (the seats closed up before a rematch). */
    setSeat(n) { if (!online || n === me || !isPlayer(n)) return; me = n; setNames(NAMES.length); showNames(); },
    /**
     * Online: who is in changed (online.js keeps the roster). The names follow it (item 26: which seats are computer
     * players), and the host checks the rematch again (a player who left is not waited for).
     */
    onRoster() {
      if (!online || !running) return;
      setNames(NAMES.length); showNames();
      if (me === 0 && state.phase === 'over') maybeRematch();
    },
    /** The settings screen: picture quality and felt colour, at once. This player's own view only. */
    // (kept in `picture` too, so a view built again for another ball or table size keeps them)
    setQuality(name) { if (running) { view.setQuality(name); picture.quality = name; if (gauge3d) gauge3d.setQuality(view.info().quality); } },
    setFelt(name) { if (running) { view.setFelt(name); picture.felt = name; } },
    /** Item 166: this player's table look and cue stick, at once. Never sent. @param {string} id */
    setTableLook(id) { if (running) { view.setTableLook(id); picture.table = id; } },
    setCueLook(id) { if (running) { view.setCueLook(id); picture.cue = id; } },
    /**
     * Items 52 and 55: this player's look for the balls, at once: the balls and the small balls by the names. Never sent.
     * @param {import('./view/textures.js').BallLook|null} look
     */
    setBallLook(look) { if (!running) return; ballLook = look || null; view.setBallLook(ballLook); sunkShown.fill(''); },
    /** Item 62: the ball size of this table ('normal', 'small', 'tiny', 'big' or 'huge'), and whether it is the practice table. */
    ballSize: () => ballSize,
    isPractice: () => !isMatch,
    /** Item 62, practice only: new balls of this size, racked at once. Returns whether it changed anything. */
    setBallSize,
    /** Item 65: the table size ('7', '8', '9' or '12'). */
    tableSize: () => size,
    /** Item 65, practice only: the practice table at this size, racked at once. Returns whether it changed anything. */
    setTableSize,
    /** Item 75: the balls on the table when racked (15, 22 or 29). */
    rackCount,
    /** Item 75, practice only: 15 or 29 balls, racked at once. Returns whether it changed anything. */
    setRackCount };
}
