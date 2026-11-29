// Online play around the table: hosting and joining by code, the lobby, starting the match, and keeping it
// going through dropped connections and a closed host game. The table itself (practice.js, mode 'online')
// plays the match; net/net.js is the connection; net/protocol.js lists every message.
//
// Up to four players (item 42 stage 3): only on the 12-foot table can more than one friend join. The host's PC is the
// hub: each friend talks only to the host, and the host sends on what the others need. The host also keeps the list
// of who is in (the roster) and sends it to everyone, so each PC can say who dropped.
import { createNet } from './net/net.js';
import { make, cleanCode, isCode, cleanSettings, keptMatchSettings, defaultSettings, SETTING_CHOICES } from './net/protocol.js';
import { bindPageButton, bindTextField } from './input/input.js';
import { buildSettingCards, icon } from './menuCards.js';

/** The table size that takes up to four players (item 42). */
const BIG = '12';

/**
 * A setting and its value in words, as the old lobby plates said it (item 69: the cards show the same by their
 * chosen tile). Kept for window.GAME.debug (the "Play the computer" panel's `plates`).
 */
export const LABEL = {
  aimHelp: v => 'Aim help: ' + v,
  foulRule: v => 'After a foul: ' + (v === 'behindLine' ? 'behind the line' : 'cue ball anywhere'),
  size: v => 'Table: ' + v + '-foot' + (v === BIG ? ', 2 to 4 players' : ''),
  allowTop: v => 'View from above: ' + (v ? 'allowed' : 'off'),
  noHitFoul: v => 'Cue ball hits nothing: ' + (v ? 'foul' : 'no foul'),
  nudge: v => 'Nudge (W A S D): ' + (v ? 'on' : 'off'),
  ballsBack: v => 'Balls shot off the table: ' + (v ? 'go back on' : 'stay off'),
  ballSize: v => 'Balls: ' + v,   // item 62: normal, small or tiny; item 66: big or huge
};
const FAILED = {
  unreachable: () => 'Could not reach the join-code service. Check your internet connection and try again.',
  noPeerJs: () => 'The online part of the game could not start (lib/peerjs.min.js did not load).',
  notFound: code => 'No game found with code ' + code + '. Check the code with your friend.',
  full: () => 'That game is full: two players are already in it.',
  fullBig: () => 'That game is full: four players are already in it.',
  running: () => 'That game has already started, so nobody new can join it. Ask the host to start a new game.',
  cannotConnect: () => 'Found the game, but could not connect to the host\'s PC. Try again in a moment.',
  taken: code => (code ? 'Code ' + code + ' is still in use at the join-code service. Try Resume again in a minute.' : 'Could not get a free join code. Try again in a moment.'),
};
/**
 * Item 69: the lobby's own words (the seats, the lines by the code and the settings). Here so they are easy to find
 * and change; Jon has not confirmed them yet.
 */
const WORDS = {
  hintHost: 'Your friend types this in to join.',
  hintHostBig: 'Your friends type this in to join.',
  hintGuest: 'The join code of this game.',
  seeHost: ['You change these.', 'Your friend sees them.'],
  seeHostBig: ['You change these.', 'Your friends see them.'],
  seeGuest: ['The host chooses these.', 'You see them as they change.'],
  taken: (n, of) => n + ' of ' + of + ' taken',
  host: 'Host', friend: 'Friend', open: 'Open seat',
  waitFriend: 'waiting for your friend', waitAny: 'waiting for a friend',
  cpuSub: 'computer player', friendSub: 'Friend',
  connected: 'Connected', notConnected: 'Not connected', reconnecting: 'Reconnecting', left: 'Left', hostTag: 'Host',
  you: '(you)', hostAside: '(host)',
  add: '+ Computer', remove: 'Remove',
  copy: 'Copy', copied: 'Copied', copyFailed: 'Copy did not work',
};
/** The name of a player by seat (0 is the host). */
const nameOf = p => 'Player ' + (p + 1);
/**
 * Writes a line whose first sentence is bold ("<b>First.</b> The rest."); the text stays the same as plain words.
 * @param {HTMLElement} el
 * @param {string} text
 */
export function setLine(el, text) {
  if (el.textContent === text) return;
  const cut = text.indexOf('. ');
  if (cut < 0) { el.textContent = text; return; }
  const span = document.createElement('span'), b = document.createElement('b');
  b.textContent = text.slice(0, cut + 1);
  span.append(b, text.slice(cut + 1));
  el.replaceChildren(span);
}
/** A seat that is in the game: a friend who is connected, or a computer player (item 26). */
const isIn = s => s === 'in' || s === 'cpu';
/** Item 26: "Computer", or "Computer 1" to "Computer 3" when the seats hold more than one. */
function cpuName(seats, p) {
  const list = [];
  for (let q = 0; q < seats.length; q++) if (seats[q] === 'cpu') list.push(q);
  return list.length > 1 ? 'Computer ' + (list.indexOf(p) + 1) : 'Computer';
}
/** "Player 3", "Players 3 and 4", "Players 2, 3 and 4". */
function names(list) {
  const n = list.map(p => String(p + 1));
  if (n.length === 1) return 'Player ' + n[0];
  return 'Players ' + n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
}

/**
 * @param {Object} o
 * @param {string} o.version                       this game's play-test number (a test-only address switch may fake it)
 * @param {() => Promise<Object>} o.loadTiming      data/net.json
 * @param {Object<string, HTMLElement>} o.ui        the title and lobby elements (see main.js)
 * @param {(link:Object) => Promise<{stop:Function, onMessage:Function, snapshot:Function, running:Function, setSeat:Function, onRoster:Function}>} o.openTable
 * @param {() => void} o.showTitle
 * @param {(m:Object|null) => void} o.saveMatch     keep the host's match (null clears it)
 * @param {() => Object|null} o.savedMatch          the kept match, or null
 * @param {string} [o.tabKey]                       test only: keeps several copies in one browser tab apart
 */
export function createOnline(o) {
  const ui = o.ui;
  /** @type {ReturnType<typeof createNet>|null} */
  let net = null;
  let timing = null;
  let role = 'none';               // 'host' | 'guest' | 'none'
  let screen = 'title';            // 'title' | 'join' | 'lobby' | 'table'
  let settings = defaultSettings();
  let st = null;                   // the newest net status
  let table = null;                // the table while it is open
  let opening = false;             // the table is being opened
  let early = [];                  // messages that came while the table was opening
  let linkWas = false;
  let leftOnPurpose = false;
  let seat = -1;                   // this PC's player: 0 the host, 1 to 3 a friend
  let seatsWas = ['in', '', '', ''];   // host: the seats at the last status (to see who came in)
  let lobbyWarn = '';              // a short line after a setting change that was refused
  /** The roster: who is in, whose turns are skipped, and whom the table waits for (friend: as the host last sent it). */
  let roster = { seats: ['in', '', '', ''], skipping: [false, false, false, false], waitFor: -1, waitUntil: 0 };
  let rosterSent = '';

  // ---------------------------------------------------------------- the title buttons and the join box
  bindPageButton(ui.hostBtn, () => hostGame());
  bindPageButton(ui.joinBtn, () => showJoin(''));
  bindPageButton(ui.joinBackBtn, () => { screen = 'title'; showTitlePanel(); });
  bindPageButton(ui.joinGoBtn, () => joinGame(ui.codeBox.value));
  bindPageButton(ui.resumeBtn, () => resumeSaved());
  bindTextField(ui.codeBox, {
    clean: cleanCode,
    onChange: v => { ui.joinGoBtn.disabled = !isCode(v); drawCode(); },
    onEnter: v => { if (isCode(cleanCode(v))) joinGame(v); },
  });
  bindPageButton(ui.leaveBtn, () => { leave(); o.showTitle(); });
  bindPageButton(ui.startBtn, () => startMatch());
  // item 69: each setting is a card with all its choices; a click on a choice sets it (host only, in the lobby)
  const cards = buildSettingCards(ui.cards, 'set', (name, value) => pickSetting(name, value));
  const settingBoxes = cards.boxes;
  const slots = [ui.lobbyHost, ui.lobbyFriend, ui.lobbyP3, ui.lobbyP4];
  // item 26: the host's small plate on a seat: "+ Computer" on the first open seat, "Remove" on a computer player's
  const seatBtns = slots.map(el => (el ? el.querySelector('button') : null));
  seatBtns.forEach((b, p) => { if (b) bindPageButton(b, () => seatButton(p)); });
  // item 69: Copy puts the join code on the clipboard
  let copyTimer = 0;
  if (ui.copyBtn) bindPageButton(ui.copyBtn, () => copyCode());

  /** The four tiles of the join screen show what is typed in the (unseen) text field over them. */
  function drawCode() {
    if (!ui.codeTray) return;
    const v = ui.codeBox.value || '', tiles = ui.codeTray.querySelectorAll('.slot');
    tiles.forEach((t, i) => {
      const ch = v[i] || '';
      if (t.firstChild && t.firstChild.nodeType === 3) t.firstChild.remove();
      if (ch) t.insertBefore(document.createTextNode(ch), t.firstChild);
      t.classList.toggle('empty', !ch);
      t.classList.toggle('here', i === Math.min(v.length, 3) && v.length < 4);
    });
  }
  /** The lobby's code tiles. @param {string} code */
  function drawLobbyCode(code) {
    const tiles = ui.lobbyCode.querySelectorAll('span');
    if (!tiles.length) { ui.lobbyCode.textContent = code || '····'; return; }
    tiles.forEach((t, i) => { const c = code ? code[i] || '' : '·'; if (t.textContent !== c) t.textContent = c; });
    ui.lobbyCode.setAttribute('aria-label', code ? 'Join code ' + code.split('').join(' ') : 'Join code: not yet');
  }
  function copyCode() {
    const code = st && st.code ? st.code : '';
    if (!code || !ui.copyBtn) return;
    const word = ui.copyBtn.querySelector('span');
    const done = ok => {
      ui.copyBtn.classList.toggle('done', ok);
      if (word) word.textContent = ok ? WORDS.copied : WORDS.copyFailed;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { ui.copyBtn.classList.remove('done'); if (word) word.textContent = WORDS.copy; }, 1400);
    };
    try { navigator.clipboard.writeText(code).then(() => done(true), () => done(false)); } catch (e) { done(false); }
  }
  /**
   * One seat in the lobby: its name, the small words under it, its state, open or taken.
   * `line` is the seat in one line of words (as the old lobby wrote it); it is the seat's accessible name and what
   * window.GAME.debug.online.status().lobbySlots reads.
   * @param {HTMLElement} el
   * @param {{name:string, aside?:string, sub?:string, state?:string, kind?:string, tag?:string, open?:boolean, me?:boolean, line:string}} r
   */
  function drawSeat(el, r) {
    const nm = el.querySelector('.sname'), sub = el.querySelector('.ssub'), state = el.querySelector('.state');
    nm.textContent = r.name;
    if (r.aside) { const a = document.createElement('span'); a.className = 'aside'; a.textContent = r.aside; nm.appendChild(a); }
    sub.textContent = r.sub || '';
    state.replaceChildren();
    state.className = 'state' + (r.kind ? ' ' + r.kind : '');
    if (r.tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = r.tag; state.appendChild(t); }
    else if (r.state) { const j = document.createElement('i'); j.className = 'jewel'; state.append(j, r.state); }
    el.classList.toggle('open', !!r.open);
    el.classList.toggle('me', !!r.me);
    el.setAttribute('aria-label', r.line);
  }
  /** The seat plate's look and words: "+ Computer" or "Remove" with a small cross. */
  function drawSeatBtn(b, cpu) {
    const kind = cpu ? 'remove' : 'add';
    if (b.dataset.kind === kind) return;
    b.dataset.kind = kind;
    b.className = 'btn-small ' + kind;
    if (cpu) b.replaceChildren(icon('i-x'), WORDS.remove); else b.replaceChildren(WORDS.add);
  }

  /** The title shows the normal buttons (and Resume when a match is kept). Called by main.js each time the title shows. */
  function showTitlePanel(note) {
    ui.titlePanel.hidden = false; ui.lobby.hidden = true;
    ui.titleButtons.hidden = false; ui.joinBox.hidden = true;
    const saved = o.savedMatch();
    ui.resumeBtn.hidden = !saved;
    if (saved) resumeName().textContent = 'Resume online game ' + saved.code;
    if (note !== undefined) { setLine(ui.note, note); ui.note.classList.remove('warn'); }
  }
  /** The name on the Resume tile (item 69: the tile also has a medal and a line under the name). */
  function resumeName() { return ui.resumeBtn.querySelector('.tname') || ui.resumeBtn; }
  function showJoin(note) {
    screen = 'join';
    ui.titlePanel.hidden = false; ui.lobby.hidden = true;
    ui.titleButtons.hidden = true; ui.joinBox.hidden = false;
    setLine(ui.note, note || ''); ui.note.classList.remove('warn');
    ui.joinGoBtn.disabled = !isCode(ui.codeBox.value);
    drawCode();
    try { ui.codeBox.focus(); } catch (e) { /* fine */ }
  }
  function showLobby() {
    screen = 'lobby';
    ui.titlePanel.hidden = true; ui.lobby.hidden = false;
    drawLobby();
  }

  // ---------------------------------------------------------------- starting a connection

  async function getNet() {
    if (!timing) timing = await o.loadTiming();
    if (!net) net = createNet({ version: o.version, timing, onMessage, onStatus, tabKey: o.tabKey });
    return net;
  }
  function freshRoster() { roster = { seats: ['in', '', '', ''], skipping: [false, false, false, false], waitFor: -1, waitUntil: 0 }; rosterSent = ''; }
  async function hostGame() {
    o.saveMatch(null);                     // a new game: the kept match is given up
    role = 'host'; settings = defaultSettings(); leftOnPurpose = false; linkWas = false; seat = 0; seatsWas = ['in', '', '', '']; lobbyWarn = '';
    freshRoster();
    st = null; showLobby();
    try { (await getNet()).host(); net.setRoom({ max: maxFriends(settings.size) }); } catch (e) { failed('unreachable'); }
  }
  async function joinGame(text) {
    const code = cleanCode(text);
    if (!isCode(code)) { showJoin('A join code has 4 characters.'); return; }
    role = 'guest'; settings = defaultSettings(); leftOnPurpose = false; linkWas = false; seat = -1; lobbyWarn = '';
    freshRoster();
    st = { code, phase: 'opening', link: false, reason: '', seat: -1, seats: ['', '', '', ''] };
    showLobby();
    try { (await getNet()).join(code); } catch (e) { failed('unreachable'); }
  }
  /** Host: carry on with the kept match: open the same code again and wait for the friends. */
  async function resumeSaved() {
    const saved = o.savedMatch();
    if (!saved) { showTitlePanel(); return; }
    role = 'host'; settings = keptMatchSettings(saved.settings); leftOnPurpose = false; linkWas = false; seat = 0; seatsWas = ['in', '', '', ''];
    freshRoster();
    st = { code: saved.code, phase: 'opening', link: false, reason: '', seat: 0, seats: ['in', '', '', ''] };
    try { await getNet(); } catch (e) { failed('unreachable'); return; }
    net.host(saved.code);
    const players = saved.opts && (saved.opts.players === 3 || saved.opts.players === 4) ? saved.opts.players : 2;
    net.setRoom({ max: maxFriends(settings.size), players });
    if (Array.isArray(saved.cpu)) net.setBots(saved.cpu);   // item 26: the computer players back in their seats
    openTable({ game: saved.game, opts: saved.opts, resume: saved });
  }
  /** Leave on purpose (Leave, Title): tell the others, and the host gives up the kept match. */
  function leave() {
    leftOnPurpose = true;
    if (role === 'host') o.saveMatch(null);
    if (net) net.close(false);
    const t = table;
    role = 'none'; screen = 'title'; table = null; early = [];
    if (t) t.stop();
  }
  function failed(reason) {
    const code = st && st.code ? st.code : '';
    const text = reason === 'version' ? versionLine(st && st.otherVersion ? st.otherVersion : '')
      : (FAILED[reason] ? FAILED[reason](reason === 'taken' && !table ? '' : code) : 'Online play stopped: ' + reason);
    const wasGuest = role === 'guest';
    if (net) net.close(true);
    role = 'none';
    if (table) { table.stop(); table = null; o.showTitle(); }
    if (wasGuest) { o.showTitle(); showJoin(text); ui.codeBox.value = code; ui.joinGoBtn.disabled = !isCode(code); drawCode(); }
    else { screen = 'title'; o.showTitle(); showTitlePanel(text); }
    // a different version is the one reason a friend can fix at once: the line stands out (HANDOFF item 57)
    ui.note.classList.toggle('warn', reason === 'version');
  }
  /**
   * The line when this copy and the host's are different versions: which number each has, and what to do.
   * @param {string} other  the other copy's play-test number ('' when it did not say)
   */
  function versionLine(other) {
    const theirs = !other ? 'another version' : other === o.version ? 'a different copy of play-test ' + other : 'play-test ' + other;
    return 'Different versions, so the game did not let you in. You have play-test ' + o.version + ', the host has ' + theirs +
      '. Reload this page with Ctrl+F5 (both of you need the same version), then join again.';
  }
  /** How many friends a table size lets in. */
  function maxFriends(size) { return String(size) === BIG ? 3 : 1; }

  // ---------------------------------------------------------------- the roster (who is in)

  /** Host: the roster as it stands now, sent to every friend when it changed. */
  function sendRoster(force) {
    if (role !== 'host' || !net || !st) return;
    roster.seats = (st.seats || ['in', '', '', '']).slice();
    for (let p = 1; p < 4; p++) if (isIn(roster.seats[p])) roster.skipping[p] = false;
    const left = roster.waitFor >= 0 ? Math.max(0, roster.waitUntil - Date.now()) : 0;
    const msg = make.roster({ seats: roster.seats.slice(), skipping: roster.skipping.slice(), waitFor: roster.waitFor, waitMs: left });
    const sig = JSON.stringify([msg.seats, msg.skipping, msg.waitFor]);
    if (!force && sig === rosterSent) return;
    rosterSent = sig;
    net.send(msg);
  }

  // ---------------------------------------------------------------- status and messages

  /** @param {import('./net/net.js').NetStatus} s */
  function onStatus(s) {
    if (s.role === 'none') return;
    st = s;
    if (s.phase === 'failed') { failed(s.reason); return; }
    if (role === 'host') {
      // a friend is (back) in: the lobby settings, or everything to carry on with the match
      for (let p = 1; p < 4; p++) {
        if (s.seats[p] === 'in' && seatsWas[p] !== 'in') {
          if (table) net.sendTo(p, make.resume(table.snapshot()));
          else if (!opening) net.sendTo(p, make.lobby(settings));
        }
      }
      const changed = s.seats.join() !== seatsWas.join();
      seatsWas = s.seats.slice();
      if (changed) { sendRoster(true); if (table) table.onRoster(); }
    } else if (typeof s.seat === 'number' && s.seat >= 0 && s.seat !== seat) {
      seat = s.seat;
      if (table) table.setSeat(seat);
    }
    linkWas = s.link;
    if (screen === 'lobby') drawLobby();
  }
  /** A checked message from another PC (from: the player who sent it). */
  function onMessage(msg, from) {
    if (msg.type === 'roster' && role === 'guest') {
      roster = { seats: msg.seats.slice(0, 4), skipping: msg.skipping.slice(0, 4), waitFor: msg.waitFor, waitUntil: msg.waitFor >= 0 ? Date.now() + msg.waitMs : 0 };
      if (screen === 'lobby') drawLobby();
      if (table) table.onRoster();
      return;
    }
    if (msg.type === 'lobby' && role === 'guest') { settings = cleanSettings(msg.settings); if (screen === 'lobby') drawLobby(); return; }
    if (msg.type === 'start' && role === 'guest' && !table && !opening) {
      settings = cleanSettings(msg.settings);
      openTable({ game: msg.game, opts: msg.opts, resume: null });
      return;
    }
    if (msg.type === 'resume' && role === 'guest' && !table && !opening) {
      settings = cleanSettings(msg.settings);
      openTable({ game: msg.game, opts: msg.opts, resume: msg });
      return;
    }
    if (opening) { early.push([msg, from]); return; }
    if (table) table.onMessage(msg, from);
  }

  // ---------------------------------------------------------------- the lobby

  /** Item 69: the host clicked a choice on a setting card. */
  function pickSetting(name, value) {
    if (role !== 'host' || screen !== 'lobby') return;
    if (settings[name] === value) return;
    trySet(name, value);
  }
  /**
   * Host: change a lobby setting. Leaving the 12-foot table while more than one friend is in is refused (only the
   * 12-foot table takes more than one friend), with a short line saying why.
   */
  function trySet(name, value) {
    const next = cleanSettings({ ...settings, [name]: value });
    lobbyWarn = '';
    if (name === 'size' && next.size !== BIG && st && st.friends > 1) {
      lobbyWarn = 'The table stays 12-foot: only it takes more than two players.';
      if (screen === 'lobby') drawLobby();
      return false;
    }
    settings = next;
    if (net) { net.setRoom({ max: maxFriends(settings.size) }); net.send(make.lobby(settings)); }
    if (screen === 'lobby') drawLobby();
    return true;
  }
  function startMatch() {
    if (role !== 'host' || !st || !st.link || table || opening) return;
    // the players are the people in the lobby now: seats of friends who are not connected are given up
    const players = net.lock();
    if (players < 2) return;
    const opts = { size: settings.size, seed: (Date.now() % 4294967296) >>> 0, mode: 'match', foulRule: settings.foulRule, noHitFoul: settings.noHitFoul === true, nudge: settings.nudge === true, ballsBack: settings.ballsBack === true };
    if (settings.size === BIG && players > 2) opts.players = players;
    if (settings.ballSize !== 'normal') opts.ballSize = settings.ballSize;   // item 62: only when not normal, like the game state
    net.send(make.start(1, opts, settings));
    openTable({ game: 1, opts, resume: null });
  }
  /** Who sits where in the lobby: the host's own list, or the roster the host sent. */
  function lobbySeats() {
    if (role === 'host') return st && st.seats ? st.seats : ['in', '', '', ''];
    const r = roster.seats.slice();
    r[0] = st && st.link ? 'in' : 'lost';
    if (seat >= 1) r[seat] = st && st.link ? 'in' : 'lost';
    return r;
  }
  /**
   * What each seat shows (item 69). `line` keeps the old lobby's words for the seat ("Host: you", "Player 2: in", ...).
   * @returns {Array<{name:string, aside?:string, sub?:string, state?:string, kind?:string, tag?:string, open?:boolean, me?:boolean, line:string}|null>}
   */
  function seatRecords(host, big, seats, up) {
    const W = WORDS;
    if (!big) {
      // the 7, 8 and 9-foot tables: the host and one friend (or a computer player in the friend's seat, item 26)
      const r0 = host ? { name: W.host, aside: W.you, me: true, line: 'Host: you' }
        : { name: W.host, state: up ? W.connected : W.notConnected, kind: up ? 'ok' : 'lost', line: 'Host: ' + (up ? 'connected' : 'not connected') };
      let r1;
      if (seats[1] === 'cpu') r1 = { name: cpuName(seats, 1), sub: W.cpuSub, line: cpuName(seats, 1) };
      else if (!host) r1 = { name: W.friend, aside: W.you, me: true, line: 'Friend: you' };
      else if (up) r1 = { name: W.friend, state: W.connected, kind: 'ok', line: 'Friend: connected' };
      else r1 = { name: W.open, sub: W.waitFriend, open: true, line: 'Friend: waiting' };
      return [r0, r1, null, null];
    }
    return [0, 1, 2, 3].map(p => {
      const s = seats[p] || '', mine = p === seat, n = nameOf(p);
      if (s === 'cpu') return { name: cpuName(seats, p), sub: W.cpuSub, line: cpuName(seats, p) };
      const line = n + (mine ? ' (you)' : '') + ': ' + (p === 0 ? 'host' : s === 'in' ? 'in' : s === 'lost' ? 'reconnecting' : s === 'left' ? 'left' : 'open seat');
      if (p === 0) return mine ? { name: n, aside: W.you, me: true, tag: W.hostTag, line }
        : { name: n, aside: W.hostAside, state: s === 'in' ? W.connected : W.reconnecting, kind: s === 'in' ? 'ok' : 'lost', line };
      if (s === 'in') return mine ? { name: n, aside: W.you, sub: W.friendSub, me: true, line } : { name: n, sub: W.friendSub, state: W.connected, kind: 'ok', line };
      if (s === 'lost') return { name: n, aside: mine ? W.you : '', sub: W.friendSub, state: W.reconnecting, kind: 'lost', me: mine, line };
      if (s === 'left') return { name: n, sub: W.friendSub, state: W.left, kind: 'left', line };
      return { name: W.open, sub: W.waitAny, open: true, line };
    });
  }
  function drawLobby() {
    const host = role === 'host', code = st && st.code ? st.code : '';
    drawLobbyCode(code);
    const up = !!(st && st.link);
    const big = settings.size === BIG;
    const seats = lobbySeats();
    const recs = seatRecords(host, big, seats, up);
    slots.forEach((el, p) => {
      if (!el) return;
      el.hidden = !recs[p];
      if (recs[p]) drawSeat(el, recs[p]);
    });
    // item 26: the host's plates on the seats: "+ Computer" on the first open seat the table has room for, "Remove" on
    // each computer player
    const room = big ? 3 : 1;
    let firstOpen = -1;
    for (let p = 1; p <= room; p++) if (!seats[p]) { firstOpen = p; break; }
    seatBtns.forEach((b, p) => {
      if (!b) return;
      const cpu = seats[p] === 'cpu';
      b.hidden = !host || p === 0 || p > room || !(cpu || p === firstOpen);
      drawSeatBtn(b, cpu);
    });
    slots.forEach((el, p) => { if (el) el.classList.toggle('cpu', seats[p] === 'cpu'); });
    if (ui.seatCount) ui.seatCount.textContent = WORDS.taken(seats.slice(0, room + 1).filter(isIn).length, room + 1);
    if (ui.lobbyHint) ui.lobbyHint.textContent = host ? (big ? WORDS.hintHostBig : WORDS.hintHost) : WORDS.hintGuest;
    if (ui.copyBtn) { ui.copyBtn.hidden = !host; ui.copyBtn.disabled = !code; }
    ui.playersBox.classList.toggle('four', big);
    ui.lobby.classList.toggle('big', big);
    ui.lobby.classList.toggle('ro', !host);
    cards.draw(settings, !host);
    // the line by "Host settings": who chooses them, or why a change was refused
    if (host && lobbyWarn) { if (ui.lobbyNote.textContent !== lobbyWarn) ui.lobbyNote.textContent = lobbyWarn; }
    else {
      const [a, b] = host ? (big ? WORDS.seeHostBig : WORDS.seeHost) : WORDS.seeGuest;
      if (ui.lobbyNote.textContent !== a + ' ' + b) { const bb = document.createElement('b'); bb.textContent = b; ui.lobbyNote.replaceChildren(a + ' ', bb); }
    }
    ui.lobbyNote.classList.toggle('warn', !!(host && lobbyWarn));
    ui.startBtn.hidden = !host;
    ui.startBtn.disabled = !(host && up);
    ui.lobbyStatus.textContent = lobbyLine();
  }
  function lobbyLine() {
    if (!st) return role === 'host' ? 'Getting a join code...' : '';
    const code = st.code;
    const big = settings.size === BIG;
    if (role === 'host') {
      if (st.phase === 'opening') return st.reason === 'codeBusy' ? busyLine() : 'Getting a join code...';
      if (big) {
        const n = (st.seats || []).filter(isIn).length;
        if (n >= 2) return n + ' players are in' + (n < 4 ? ' (room for ' + (4 - n) + ' more)' : '') + '. Press Start when ready.';
        if (!st.server && st.phase === 'open') return 'Lost the join-code service. Reconnecting...';
        return 'Waiting for friends (up to three). Tell them the code: ' + code;
      }
      if (st.seats && st.seats[1] === 'cpu') return 'The computer player is in. Press Start when you are ready.';   // item 26
      if (st.link) return 'Your friend is here. Press Start when you are ready.';
      if (st.reason === 'friendLost') return 'Your friend lost the connection. Waiting for them to come back with code ' + code + '.';
      if (st.reason === 'friendLeft') return 'Your friend left. Waiting for someone to join with code ' + code + '.';
      if (!st.server && st.phase === 'open') return 'Lost the join-code service. Reconnecting...';
      return 'Waiting for your friend. Tell them the code: ' + code;
    }
    if (st.link) return big && seat >= 1 ? 'Connected as ' + nameOf(seat) + '. Waiting for the host to start the game.' : 'Connected. Waiting for the host to start the game.';
    if (st.reason === 'hostLeft') return 'The host closed this game.';
    if (st.reason === 'hostLost') return 'Lost the connection to the host. Reconnecting...';
    return 'Looking for game ' + code + '...';
  }
  function busyLine() {
    return 'Getting code ' + st.code + ' back from the join-code service... (' + Math.round((st.busyMs || 0) / 1000) + ' s). ' +
      (settings.size === BIG ? 'Your friends\' games keep trying.' : 'Your friend\'s game keeps trying.');
  }
  /** The line the table shows while the other player is not connected ('' while they are). The 7, 8 and 9-foot tables. */
  function tableLine() {
    // the 12-foot table: its own lines, except a 2 player game there, whose only friend is gone (the same lines as below)
    if (settings.size === BIG && !(role === 'host' && st && !st.link && st.friends <= 1)) return bigTableLine();
    if (!st || st.link) return '';
    const code = st.code;
    if (role === 'host') {
      if (st.reason === 'codeBusy') return busyLine();
      if (st.reason === 'friendLeft') return 'Your friend left the game. They can come back with code ' + code;
      if (st.reason === 'friendLost') return 'Your friend lost the connection. Waiting for them to come back with code ' + code;
      if (st.phase === 'opening') return 'Opening code ' + code + '...';
      if (!st.server) return 'Reconnecting...';
      return 'Waiting for your friend to come back with code ' + code;
    }
    if (st.reason === 'hostLeft') return 'The host left the game. Press Title to go back';
    return 'Lost the connection to the host. Reconnecting...';
  }
  /** The 12-foot table: this PC's own connection, then who dropped, and whom the table waits for. '' when all are in. */
  function bigTableLine() {
    if (!st) return '';
    const code = st.code;
    if (role === 'guest' && !st.link) {
      if (st.reason === 'hostLeft') return 'The host left the game. Press Title to go back';
      return 'Lost the connection to the host. Reconnecting...';
    }
    if (role === 'host' && !st.link) {
      if (st.reason === 'codeBusy') return busyLine();
      if (st.phase === 'opening') return 'Opening code ' + code + '...';
      if (!st.server) return 'Reconnecting...';
      return 'Nobody else is connected. Waiting for the others to come back with code ' + code;
    }
    const seats = role === 'host' ? (st.seats || []) : roster.seats;
    const parts = [];
    if (roster.waitFor >= 0 && roster.waitFor !== seat) {
      const sec = Math.max(0, Math.ceil((roster.waitUntil - Date.now()) / 1000));
      parts.push(nameOf(roster.waitFor) + (seats[roster.waitFor] === 'left' ? ' left the game' : ' lost the connection') + '. Waiting ' + sec + ' s for them to come back, then their turns are skipped');
    }
    const lost = [], left = [], skipped = [];
    for (let p = 1; p < 4; p++) {
      if (p === seat || p === roster.waitFor) continue;
      if (roster.skipping[p] && (seats[p] === 'lost' || seats[p] === 'left')) skipped.push(p);
      else if (seats[p] === 'lost') lost.push(p);
      else if (seats[p] === 'left') left.push(p);
    }
    if (lost.length) parts.push(names(lost) + ' lost the connection (code ' + code + ' brings them back)');
    if (left.length) parts.push(names(left) + ' left the game');
    if (skipped.length) parts.push(names(skipped) + (skipped.length > 1 ? ' are' : ' is') + ' away: turns skipped until back');
    return parts.join(' · ');
  }

  // ---------------------------------------------------------------- computer players in seats (item 26)

  /** Host: the seats that hold computer players now. */
  function cpuSeats() {
    const out = [];
    if (st && st.seats) for (let p = 1; p < 4; p++) if (st.seats[p] === 'cpu') out.push(p);
    return out;
  }
  /** Host, in the lobby: the plate on seat p: put a computer player in (the first open seat) or take it out. */
  function seatButton(p) {
    if (role !== 'host' || screen !== 'lobby' || !net || table || opening) return false;
    lobbyWarn = '';
    const ok = st && st.seats && st.seats[p] === 'cpu' ? net.removeBot(p) : net.addBot() >= 0;
    if (screen === 'lobby') drawLobby();
    return ok;
  }

  // ---------------------------------------------------------------- the table

  /** @param {{game:number, opts:Object, resume:Object|null}} g */
  async function openTable(g) {
    opening = true; early = [];
    screen = 'table';
    const upAtOpen = role === 'host' && st && st.seats ? st.seats.slice() : [];
    const side = role === 'host' ? 0 : seat;
    const link = {
      side, code: st ? st.code : '', settings: { ...settings }, game: g.game, opts: g.opts, resume: g.resume, timing,
      send: m => (net ? net.send(m) : false),
      /** host: to one friend */
      sendTo: (p, m) => (net ? net.sendTo(p, m) : false),
      /** host: to every friend but one */
      sendExcept: (p, m) => (net ? net.sendExcept(p, m) : false),
      /** friend: the host is connected; host: at least one friend is connected */
      up: () => !!(net && st && st.link),
      /** player p is connected now (the host always is, from its own PC) */
      seatUp: p => (p === 0 ? (role === 'host' || !!(st && st.link)) : role === 'host' ? !!(st && st.seats && isIn(st.seats[p])) : isIn(roster.seats[p])),
      /** item 26: player p is a computer player (the host's PC plays for it) */
      isCpu: p => p > 0 && (role === 'host' ? !!(st && st.seats && st.seats[p] === 'cpu') : roster.seats[p] === 'cpu'),
      /** player p left on purpose (said bye) */
      seatLeft: p => (role === 'host' ? !!(st && st.seats && st.seats[p] === 'left') : roster.seats[p] === 'left'),
      /** host: the table waits for player p for ms more (p -1: for nobody); skipping: whose turns are skipped */
      setWait: (p, ms, skipping) => {
        roster.waitFor = p; roster.waitUntil = p >= 0 ? Date.now() + ms : 0;
        if (skipping) roster.skipping = skipping.slice(0, 4).concat([false, false, false, false]).slice(0, 4);
        sendRoster(false);
      },
      /** host, at a rematch: leave out players who are away; returns map[old] = new player (or -1) */
      rematchSeats: () => (net ? net.rematchSeats() : [0, 1, 2, 3]),
      statusText: tableLine,
      leave: () => leave(),
      save: snap => { if (role === 'host' && snap && st && st.code) o.saveMatch({ ...snap, code: st.code, side: 0, savedAt: Date.now(), cpu: cpuSeats() }); else if (role === 'host' && !snap) o.saveMatch(null); },
    };
    try {
      table = await o.openTable(link);
    } catch (e) {
      opening = false; table = null;
      console.error(e);
      return;
    }
    opening = false;
    const waiting = early; early = [];
    for (const [m, from] of waiting) table.onMessage(m, from);
    // friends who came in while the table was opening (or all of them, for a resumed match) get everything to carry on
    if (role === 'host' && st && st.seats) {
      for (let p = 1; p < 4; p++) if (st.seats[p] === 'in' && (g.resume || upAtOpen[p] !== 'in')) net.sendTo(p, make.resume(table.snapshot()));
      sendRoster(true);
    }
    if (role !== 'host' && seat >= 0) table.setSeat(seat);
  }

  // a host that closes the page keeps its match (it is saved at every rest; this saves the moment too)
  window.addEventListener('pagehide', () => {
    if (role === 'host' && table && table.running() && !leftOnPurpose) {
      const snap = table.snapshot();
      if (snap.state.phase !== 'over') o.saveMatch({ ...snap, code: st.code, side: 0, savedAt: Date.now(), cpu: cpuSeats() });
    }
    if (net) net.close(true);
  });

  return {
    showTitlePanel,
    /** When the table closes by itself (Title on the end panel): forget it. */
    tableClosed() { table = null; screen = 'title'; },
    // test only (window.GAME.debug.online)
    debug: {
      host: () => hostGame(),
      join: code => joinGame(code),
      resume: () => resumeSaved(),
      leave: () => { leave(); o.showTitle(); },
      start: () => startMatch(),
      set(name, value) {
        if (role !== 'host' || !(name in SETTING_CHOICES)) return false;
        return trySet(name, value) ? { ...settings } : false;
      },
      status: () => ({ role, screen, seat, settings: { ...settings }, net: st ? { ...st } : null, table: !!table,
        lobbyLine: screen === 'lobby' ? ui.lobbyStatus.textContent : '', lobbyNote: screen === 'lobby' ? ui.lobbyNote.textContent : '',
        // item 69: each seat's words in one line (its accessible name, written by drawSeat from what the seat shows)
        lobbySlots: screen === 'lobby' ? slots.filter(el => el && !el.hidden).map(el => el.getAttribute('aria-label') || '') : [],
        note: ui.note.textContent, tableLine: tableLine(),
        roster: { seats: roster.seats.slice(), skipping: roster.skipping.slice(), waitFor: roster.waitFor },
        startEnabled: !ui.startBtn.disabled && !ui.startBtn.hidden, resumeOffered: !ui.resumeBtn.hidden && !ui.titlePanel.hidden ? resumeName().textContent : '' }),
      saved: () => o.savedMatch(),
      /** Item 26, host in the lobby: a computer player into the first open seat; take out the one in seat p. */
      addCpu: () => { const p = st && st.seats ? st.seats.findIndex((x, i) => i > 0 && !x) : -1; return p > 0 ? seatButton(p) : false; },
      removeCpu: p => seatButton(p),
      /** Item 26: the lobby's seat plates as shown now (their text, or '' when hidden). */
      seatButtons: () => seatBtns.map(b => (b && !b.hidden ? b.textContent : '')),
      /** The connection breaks on this side (host: one friend's, by seat, or all). */
      drop: p => { if (net) net.debug.drop(p); },
      /** The connection silently stops carrying anything (only the keepalive notices). */
      deafen: () => { if (net) net.debug.deafen(); },
      /** Friend: lose the connection and stay away (true) until let back (false). */
      stayAway: on => { if (net) net.debug.stayAway(on); },
    },
  };
}
