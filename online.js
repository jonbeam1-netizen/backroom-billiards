// Online play around the table: hosting and joining by code, the lobby, starting the match, and keeping it
// going through dropped connections and a closed host game. The table itself (practice.js, mode 'online')
// plays the match; net/net.js is the connection; net/protocol.js lists every message.
//
// Up to four players (item 42 stage 3; item 75: on every table, up to three friends can join). The host's PC is the
// hub: each friend talks only to the host, and the host sends on what the others need. The host also keeps the list
// of who is in (the roster) and sends it to everyone, so each PC can say who dropped.
import { createNet } from './net/net.js';
import { make, cleanCode, isCode, cleanSettings, keptMatchSettings, defaultSettings, SETTING_CHOICES } from './net/protocol.js';
import { bindPageButton, bindCodeField } from './input/input.js';
import { buildSettingCards, icon } from './menuCards.js';

/**
 * The table size whose matches play by the big table's rules also with 2 players (item 42, rules/setup.js BIG_SIZE):
 * at the table it keeps the lines of up to four players. Since item 75 every size takes up to four players.
 */
const BIG = '12';
/** Item 75: the friends the lobby lets in, on every table. */
const MAX_FRIENDS = 3;

/**
 * A setting and its value in words, as the old lobby plates said it (item 69: the cards show the same by their
 * chosen tile). Kept for window.GAME.debug (the "Play the computer" panel's `plates`).
 */
export const LABEL = {
  aimHelp: v => 'Aim help: ' + v,
  rules: v => 'Rules: ' + (v === 'tournament' ? 'Tournament Rules' : 'Bar Rules'),   // item 84 (replaced foulRule and noHitFoul)
  size: v => 'Table: ' + v + '-foot',   // item 75: every table takes 2 to 4 players, so it no longer says so
  allowTop: v => 'Play from above: ' + (v ? 'allowed' : 'OFF'),
  nudge: v => 'Nudge (W A S D): ' + (v ? 'ON' : 'OFF'),   // Jon, 2026-12-03: ON / OFF in capitals
  ballsBack: v => 'Balls shot off the table: ' + (v ? 'go back on' : 'stay off'),
  ballSize: v => 'Ball Size: ' + v,   // item 62: normal, small or tiny; item 66: big or huge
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
  // item 75: every table has the four seats (the words of the 12-foot lobby before)
  hintHost: '',   // 2026-12-02 (Jon, item 15): no line under the code for the host
  hintGuest: 'The join code of this game.',
  seeHost: ['', ''],   // 2026-12-02 (Jon, item 15): no line by "Host settings" for the host (warnings still show)
  seeGuest: ['The host chooses these.', 'You see them as they change.'],
  taken: (n, of) => n + ' of ' + of + ' taken',
  open: 'Open seat', waitAny: 'waiting for a friend',
  cpuSub: 'computer player', friendSub: 'Friend',
  connected: 'Connected', reconnecting: 'Reconnecting', left: 'Left', hostTag: 'Host',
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
  // item 16: click a box to change its letter (input/input.js bindCodeField)
  let codeSlots = ['', '', '', ''], codeCur = 0;
  const codeField = bindCodeField(ui.codeBox, () => (ui.codeTray ? [...ui.codeTray.querySelectorAll('.slot')] : []), {
    length: 4, clean: cleanCode,
    onChange: (slots, cur) => { codeSlots = slots; codeCur = cur; ui.joinGoBtn.disabled = !isCode(ui.codeBox.value); drawCode(); },
    onEnter: () => { if (isCode(ui.codeBox.value)) joinGame(ui.codeBox.value); },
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
    const tiles = ui.codeTray.querySelectorAll('.slot');
    tiles.forEach((t, i) => {
      const ch = codeSlots[i] || '';
      if (t.firstChild && t.firstChild.nodeType === 3) t.firstChild.remove();
      if (ch) t.insertBefore(document.createTextNode(ch), t.firstChild);
      t.classList.toggle('empty', !ch);
      t.classList.toggle('here', i === codeCur);   // item 16: the selected box (the next to type into, or the one clicked)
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
    try { (await getNet()).host(); net.setRoom({ max: maxFriends() }); } catch (e) { failed('unreachable'); }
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
    net.setRoom({ max: maxFriends(), players });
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
    if (wasGuest) { o.showTitle(); showJoin(text); codeField.set(code); }
    else { screen = 'title'; o.showTitle(); showTitlePanel(text); }
    // a different version is the one reason a friend can fix at once: the line stands out (HANDOFF item 57)
    ui.note.classList.toggle('warn', reason === 'version');
  }
  /**
   * The line when this copy and the host's are different versions: which number each has, and what to do.
   * @param {string} other  the other copy's play-test number ('' when it did not say)
   */
  function versionLine(other) {
    const theirs = !other ? 'another version' : other === o.version ? 'a different copy of version ' + other : 'version ' + other;
    return 'Different versions, so the game did not let you in. You have version ' + o.version + ', the host has ' + theirs +
      '. Reload this page with Ctrl+F5 (both of you need the same version), then join again.';
  }
  /** How many friends the lobby lets in: three on every table size (item 75; before, only the 12-foot table took more than one). */
  function maxFriends() { return MAX_FRIENDS; }
  /**
   * The table shows the lines of up to four players (who dropped, whose turns are skipped): on the 12-foot table (also
   * with 2 players, as before item 75) and in a match that opened with 3 or 4 players on any table. Set when the table opens.
   */
  let matchBig = false;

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
   * Host: change a lobby setting. Item 75: every table takes up to four players, so the table size can change whoever
   * is in (before, leaving the 12-foot table with more than one friend in was refused); nobody is sent away.
   */
  function trySet(name, value) {
    const next = cleanSettings({ ...settings, [name]: value });
    lobbyWarn = '';
    settings = next;
    if (net) { net.setRoom({ max: maxFriends() }); net.send(make.lobby(settings)); }
    if (screen === 'lobby') drawLobby();
    return true;
  }
  function startMatch() {
    if (role !== 'host' || !st || !st.link || table || opening) return;
    // the players are the people in the lobby now: seats of friends who are not connected are given up
    const players = net.lock();
    if (players < 2) return;
    // item 84: the rule set; Tournament Rules have no nudge (cleanSettings already keeps it off, createGame does too)
    const opts = { size: settings.size, seed: (Date.now() % 4294967296) >>> 0, mode: 'match', rules: settings.rules, nudge: settings.nudge === true && settings.rules !== 'tournament', ballsBack: settings.ballsBack === true };
    if (players > 2) opts.players = players;   // item 75: 3 or 4 players on any table
    // item 164 (Jon, 2026-12-04: "a human should always break first unless a bot won"): with computer players in the game,
    // the first game is broken by one of the people, picked here at random (the friends get it in the start options, so
    // every PC agrees); a rematch is broken by the winner, a computer too (maybeRematch in practice.js)
    const seats = st && st.seats ? st.seats : [];
    if (seats.slice(1, players).some(x => x === 'cpu')) {
      const people = [0];
      for (let p = 1; p < players; p++) if (seats[p] !== 'cpu') people.push(p);
      opts.breaker = people[Math.floor(Math.random() * people.length)];
    }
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
   * What each seat shows (item 69). `line` keeps the old lobby's words for the seat ("Player 1 (you): host", "Player 2:
   * in", ...). Item 75: the four seats on every table (the 7, 8 and 9-foot tables had the host and one friend).
   * @returns {Array<{name:string, aside?:string, sub?:string, state?:string, kind?:string, tag?:string, open?:boolean, me?:boolean, line:string}>}
   */
  function seatRecords(seats) {
    const W = WORDS;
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
    const seats = lobbySeats();
    const recs = seatRecords(seats);
    slots.forEach((el, p) => {
      if (!el) return;
      el.hidden = !recs[p];
      if (recs[p]) drawSeat(el, recs[p]);
    });
    // item 26: the host's plates on the seats: "+ Computer" on the first open seat the table has room for, "Remove" on
    // each computer player (item 75: room for three on every table)
    const room = MAX_FRIENDS;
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
    if (ui.lobbyHint) { ui.lobbyHint.textContent = host ? WORDS.hintHost : WORDS.hintGuest; ui.lobbyHint.hidden = !ui.lobbyHint.textContent; }
    if (ui.copyBtn) { ui.copyBtn.hidden = !host; ui.copyBtn.disabled = !code; }
    ui.playersBox.classList.toggle('four', true);
    ui.lobby.classList.toggle('big', true);
    ui.lobby.classList.toggle('ro', !host);
    cards.draw(settings, !host);
    // the line by "Host settings": who chooses them, or why a change was refused
    if (host && lobbyWarn) { if (ui.lobbyNote.textContent !== lobbyWarn) ui.lobbyNote.textContent = lobbyWarn; }
    else {
      const [a, b] = host ? WORDS.seeHost : WORDS.seeGuest;
      if (!a && !b) { if (ui.lobbyNote.textContent) ui.lobbyNote.textContent = ''; }
      else if (ui.lobbyNote.textContent !== a + ' ' + b) { const bb = document.createElement('b'); bb.textContent = b; ui.lobbyNote.replaceChildren(a + ' ', bb); }
    }
    ui.lobbyNote.classList.toggle('warn', !!(host && lobbyWarn));
    ui.startBtn.hidden = !host;
    ui.startBtn.disabled = !(host && up);
    ui.lobbyStatus.textContent = lobbyLine();
    ui.lobbyStatus.parentElement.style.visibility = ui.lobbyStatus.textContent ? '' : 'hidden';   // no lamp with no words (item 15)
  }
  function lobbyLine() {
    if (!st) return role === 'host' ? 'Getting a join code...' : '';
    const code = st.code;
    if (role === 'host') {
      if (st.phase === 'opening') return st.reason === 'codeBusy' ? busyLine() : 'Getting a join code...';
      // item 75: the lines of the four seats on every table (they were the 12-foot table's)
      const n = (st.seats || []).filter(isIn).length;
      if (n >= 2) return n + ' players are in' + (n < 4 ? ' (room for ' + (4 - n) + ' more)' : '') + '. Press Start when ready.';
      if (!st.server && st.phase === 'open') return 'Lost the join-code service. Reconnecting...';
      return '';   // 2026-12-02 (Jon, item 15): was "Waiting for friends (up to three). Tell them the code: " + the code
    }
    if (st.link) return seat >= 1 ? 'Connected as ' + nameOf(seat) + '. Waiting for the host to start the game.' : 'Connected. Waiting for the host to start the game.';
    if (st.reason === 'hostLeft') return 'The host closed this game.';
    if (st.reason === 'hostLost') return 'Lost the connection to the host. Reconnecting...';
    return 'Looking for game ' + code + '...';
  }
  function busyLine() {
    return 'Getting code ' + st.code + ' back from the join-code service... (' + Math.round((st.busyMs || 0) / 1000) + ' s). ' +
      (manyFriends() ? 'Your friends\' games keep trying.' : 'Your friend\'s game keeps trying.');
  }
  /** More than one friend: at the table, a match of up to four players (matchBig); in the lobby, more than one friend in. */
  function manyFriends() { return table || opening ? matchBig : !!(st && st.friends > 1); }
  /** The line the table shows while the other player is not connected ('' while they are). A 2 player match on the 7, 8 and 9-foot tables. */
  function tableLine() {
    // the 12-foot table, and (item 75) a match of 3 or 4 players on any table: their own lines, except a 2 player game on
    // the 12-foot table whose only friend is gone (the same lines as below)
    if (matchBig && !(role === 'host' && st && !st.link && st.friends <= 1)) return bigTableLine();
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
  /** Up to four players: this PC's own connection, then who dropped, and whom the table waits for. '' when all are in. */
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
    // the same test as the table's own (practice.js bigOnline): the 12-foot table, or a game of 3 or 4 players
    matchBig = String(g.opts && g.opts.size) === BIG || !!(g.opts && (g.opts.players === 3 || g.opts.players === 4));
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
        // item 84: the cards shown now (the Nudge card hides under Tournament Rules) and the rule set the Rules card shows
        cardsShown: Object.keys(settingBoxes).filter(n => cards.shown(n)),
        rulesShown: cards.plate('rules') === undefined ? '' : LABEL.rules(cards.plate('rules')),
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
