// The one door to the other PCs (build rule 10): host a code, join a code, send, receive, status, close.
// Underneath is PeerJS (lib/peerjs.min.js, loaded the first time online play is used): its free public
// service introduces the PCs, then they talk directly. No game logic lives here.
//
// Who talks to whom: every friend connects only to the host. The host's PC is the hub: it hears every friend and
// sends to all of them. On the 7, 8 and 9-foot tables the host lets one friend in (player 1); on the 12-foot table up
// to three (players 1, 2 and 3, item 42 stage 3). Online.js says which with setRoom().
//
// What this file looks after on its own:
// - keepalive: a 'ping' every keepaliveMs on every connection; nothing heard for timeoutMs means that connection is lost
// - the seats: a friend gets the lowest free seat in the lobby; a friend who leaves the lobby frees their seat and the
//   friends after them move up one (a 'seat' message tells them); a friend who loses the connection keeps their seat
// - once the game runs (lock()), nobody new gets in: only a returning player, into their own seat (known by the id
//   of their copy of the game, or by the seat their tab says it had), or a newcomer into a seat whose player is away; anyone else
//   is told the game is full or already running; a different version is refused
// - a new code that is already taken is swapped for another; a resumed code that the service still holds is
//   tried again until it is free
// - a friend keeps trying to reach the host again after any loss, until the host says bye
// - both sides get back in touch with the PeerJS service after losing it
// - computer players (item 26): the host can put a computer player in a free seat of the lobby (and take it out). Such a
//   seat has no connection: it counts as in, it never drops, nobody new can take it, and it closes up with the others.
//   The host's PC plays for it (practice.js); the seat list says 'cpu' for it.
import { PROTOCOL, make, validate, makeCode, peerIdFor } from './protocol.js';

/**
 * Loads PeerJS (a classic script that sets window.Peer) from lib, once.
 * @returns {Promise<any>}
 */
let peerLoad = null;
export function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerLoad) {
    peerLoad = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = new URL('../lib/peerjs.min.js', import.meta.url).href;
      s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS did not start')));
      s.onerror = () => { peerLoad = null; reject(new Error('lib/peerjs.min.js could not be loaded')); };
      document.head.appendChild(s);
    });
  }
  return peerLoad;
}

/** The most friends the host can take: three on the 12-foot table. */
export const MAX_FRIENDS = 3;

/**
 * This copy's player id (new on every page load) and the seat this tab had in a game (code and seat, kept in the
 * tab's own session storage), so that a friend who reloads the page asks for their own seat back. A second window
 * (or another PC) has its own. Not settings, not the save entry.
 * @param {string} key
 * @returns {{guestId:string, code:string, seat:number, save:() => void}}
 */
function tabIdentity(key) {
  const name = 'backroom-billiards-seat' + (key ? '-' + key : '');
  let v = null;
  try { v = JSON.parse(sessionStorage.getItem(name) || 'null'); } catch (e) { v = null; }
  const id = {
    guestId: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    code: v && typeof v.code === 'string' ? v.code : '',
    seat: v && typeof v.seat === 'number' ? v.seat : -1,
    save() { try { sessionStorage.setItem(name, JSON.stringify({ code: id.code, seat: id.seat })); } catch (e) { /* no storage: fine */ } },
  };
  return id;
}

/**
 * @typedef {Object} NetStatus
 * @property {'none'|'host'|'guest'} role
 * @property {string} code          the join code (upper case), '' until known
 * @property {'idle'|'opening'|'open'|'failed'|'closed'} phase
 *           opening: getting the code (host) or finding the game (friend); open: the code is ours (host) or we were let in once (friend)
 * @property {boolean} link         friend: connected to the host right now. Host: at least one friend is connected right now
 * @property {boolean} server       in touch with the PeerJS service
 * @property {boolean} everLinked   another player was connected at least once
 * @property {string} reason        failed: 'unreachable' | 'notFound' | 'full' | 'fullBig' | 'running' | 'version' | 'cannotConnect' | 'taken' | 'noPeerJs'
 *                                  link down: 'friendLost' | 'friendLeft' | 'hostLost' | 'hostLeft'; host resuming: 'codeBusy'
 * @property {string} otherVersion  the other side's version (after hello/welcome/refuse)
 * @property {number} busyMs        host: how long the code has been found still held (0 when not)
 * @property {number} lastBusyMs    host: how long the code was held the last time it came free (for the report)
 * @property {number} seat          this PC's player: 0 the host, 1 to 3 a friend (-1 not yet let in)
 * @property {string[]} seats       host: per player 0 to 3: '' (no one), 'in', 'lost', 'left' or 'cpu' (a computer player, item 26;
 *                                  player 0, the host, is 'in')
 * @property {number} friends       host: how many seats friends and computer players hold (connected or not)
 */

/**
 * @param {Object} o
 * @param {string} o.version                  this game's version (the play-test number)
 * @param {Object} o.timing                   data/net.json
 * @param {(msg:Object, from:number) => void} o.onMessage  a checked game message; from: the player who sent it (host: 1 to 3; friend: 0)
 * @param {(s:NetStatus) => void} o.onStatus  called on every status change
 * @param {string} [o.tabKey]                 test only: keeps several copies in one browser tab apart (each its own id)
 */
export function createNet(o) {
  const T = o.timing;
  /** @type {NetStatus} */
  const st = { role: 'none', code: '', phase: 'idle', link: false, server: false, everLinked: false, reason: '', otherVersion: '', busyMs: 0, lastBusyMs: 0, seat: -1, seats: ['', '', '', ''], friends: 0 };
  const ident = tabIdentity(o.tabKey || '');
  const guestId = ident.guestId;
  let peer = null;           // the PeerJS object
  // friend
  let conn = null;           // the live connection to the host
  let attempt = null;        // a connection being tried
  let lastHeard = 0;
  let joinFails = 0;
  let retryTimer = 0;
  // host
  /** @type {({conn:any, guestId:string, lastHeard:number, link:boolean, reason:string, bot?:boolean}|null)[]} */
  let seats = [null, null, null, null];   // index 1 to 3: the friends' seats (index 0 is the host itself); bot: a computer player
  let maxFriends = 1;        // how many friends the lobby lets in (setRoom)
  let locked = false;        // the game runs: only returning players get in
  let gameSeats = 0;         // while locked: the friends' seats in the game (1 to gameSeats)
  let wantCode = '';         // the code to (re)open; '' picks a new one
  let busySince = 0;
  // both
  let closing = false;
  const deaf = new Set();    // test only: connections that silently stop working
  let heldAway = false;      // test only: a friend that lost the connection does not try to come back yet
  const timers = new Set();
  const now = () => Date.now();

  function later(ms, fn) { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; }
  function emit() { o.onStatus({ ...st, seats: st.seats.slice() }); }
  /** @param {Partial<NetStatus>} p */
  function set(p) { Object.assign(st, p); emit(); }
  function fail(reason, extra) {
    set({ phase: 'failed', reason, link: false, ...(extra || {}) });
    shutDown();
  }
  function shutDown() {
    for (const t of timers) clearTimeout(t);
    timers.clear(); retryTimer = 0;
    const p = peer; peer = null; conn = null; attempt = null;
    for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i]) seats[i].conn = null;
    if (p) try { p.destroy(); } catch (e) { /* already gone */ }
  }
  const keep = setInterval(beat, T.keepaliveMs);

  /** Keepalive: say we are here, and notice when the other side has gone quiet. */
  function beat() {
    if (closing) return;
    if (st.role === 'host') {
      for (let i = 1; i <= MAX_FRIENDS; i++) {
        const s = seats[i];
        if (!s || !s.link || !s.conn) continue;
        if (now() - s.lastHeard > T.timeoutMs) { seatGone(i, 'friendLost'); continue; }
        rawSend(s.conn, make.ping());
      }
      return;
    }
    if (!conn || !st.link) return;
    if (now() - lastHeard > T.timeoutMs) { linkLost(); return; }
    rawSend(conn, make.ping());
  }
  function rawSend(c, msg) {
    if (!c || deaf.has(c)) return false;
    try { c.send(msg); return true; } catch (e) { return false; }
  }
  /** Friend: the connection to the host is gone (timeout, or it closed). */
  function linkLost() {
    const c = conn; conn = null;
    if (c) try { c.close(); } catch (e) { /* fine */ }
    set({ link: false, reason: 'hostLost' }); retryConnect();
  }
  function peerOpts() { return { debug: 0 }; }

  // ------------------------------------------------------------------ host: the seats

  /** The host's status fields that come from the seats. */
  function seatStatus(reason) {
    const list = ['in', '', '', ''];
    let link = false, friends = 0;
    for (let i = 1; i <= MAX_FRIENDS; i++) {
      const s = seats[i];
      if (!s) continue;
      friends++;
      list[i] = s.bot ? 'cpu' : s.link ? 'in' : s.reason === 'friendLeft' ? 'left' : 'lost';
      if (s.link) link = true;
    }
    const p = { seats: list, friends, link };
    if (reason !== undefined) p.reason = reason;
    else if (link && (st.reason === 'friendLost' || st.reason === 'friendLeft')) p.reason = '';
    set(p);
  }
  /** A seat's friend is heard from often enough to count as there. */
  function alive(s) { return !!s && (s.bot === true || (s.link && now() - s.lastHeard < T.friendAliveMs)); }
  /** A computer player's seat (item 26): no connection, always in. */
  function botSeat() { return { conn: null, guestId: 'cpu:' + Math.random().toString(36).slice(2, 10), lastHeard: 0, link: true, reason: '', bot: true }; }
  /**
   * Host: which seat a friend saying hello gets, or -1 (not let in).
   * @param {string} gid  their tab's id
   * @param {number} claim  the seat they say they had (-1: none)
   */
  function pickSeat(gid, claim) {
    const range = locked ? gameSeats : maxFriends;
    for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i] && seats[i].guestId === gid) return i <= range ? i : -1;   // their own seat
    if (claim >= 1 && claim <= range && (locked || seats[claim]) && !alive(seats[claim])) return claim;         // the seat they had (they reloaded, or the host reopened the game)
    if (!locked) for (let i = 1; i <= range; i++) if (!seats[i]) return i;                                     // a free seat in the lobby
    for (let i = 1; i <= range; i++) if (locked && !seats[i]) return i;                                       // a seat nobody has come back to yet
    for (let i = 1; i <= range; i++) if (seats[i] && !alive(seats[i])) return i;                              // a seat whose player is away
    return -1;
  }
  /** Host: the friend in seat i is gone: lost (the connection broke) or left (said bye). */
  function seatGone(i, reason) {
    const s = seats[i];
    if (!s) return;
    const c = s.conn; s.conn = null;
    if (c) try { c.close(); } catch (e) { /* fine */ }
    s.link = false; s.reason = reason;
    if (!locked && reason === 'friendLeft') { seats[i] = null; closeUp(s2 => !!s2); }
    const anyLink = seats.some(x => x && x.link);
    seatStatus(anyLink ? undefined : reason);
  }
  /**
   * Host: keep the seats for which `keep` is true and close them up in order (seats 1, 2, 3 with no gaps). A friend
   * whose seat number changes is told. Returns where each old seat went: map[old] = new seat, or -1 (left out).
   * @param {(s:Object) => boolean} keep
   * @returns {number[]}
   */
  function closeUp(keep) {
    const map = [0, -1, -1, -1], out = [null, null, null, null];
    let n = 0;
    for (let i = 1; i <= MAX_FRIENDS; i++) {
      const s = seats[i];
      if (!s || !keep(s)) { if (s && s.conn) { const c = s.conn; s.conn = null; try { c.close(); } catch (e) { /* fine */ } } continue; }
      out[++n] = s; map[i] = n;
      if (n !== i && s.conn) rawSend(s.conn, make.seat(n));
    }
    seats = out;
    return map;
  }

  // ------------------------------------------------------------------ host

  async function host(code) {
    reset('host');
    wantCode = code || '';
    let Peer;
    try { Peer = await loadPeerJs(); } catch (e) { fail('noPeerJs'); return; }
    if (closing) return;
    openHost(Peer, 0);
  }
  function openHost(Peer, tries) {
    const code = wantCode || makeCode();
    let p;
    try { p = new Peer(peerIdFor(code), peerOpts()); } catch (e) { fail('unreachable'); return; }
    peer = p;
    set({ phase: st.phase === 'open' ? 'open' : 'opening', code: wantCode ? code : st.code });
    p.on('open', () => {
      if (p !== peer) return;
      if (busySince) { st.lastBusyMs = now() - busySince; busySince = 0; }
      wantCode = code;
      set({ phase: 'open', code, server: true, busyMs: 0, reason: st.reason === 'codeBusy' ? '' : st.reason });
    });
    p.on('connection', c => { if (p === peer && !closing) incoming(c); });
    p.on('disconnected', () => {
      if (p !== peer || closing) return;
      set({ server: false });
      later(T.serverRetryMs, () => { if (p === peer && !p.destroyed && p.disconnected) try { p.reconnect(); } catch (e) { /* the error handler tries again */ } });
    });
    p.on('error', err => {
      if (p !== peer || closing) return;
      const type = err && err.type;
      if (type === 'unavailable-id') {
        try { p.destroy(); } catch (e) { /* fine */ }
        if (!wantCode) {
          // a brand-new random code that someone already uses: pick another
          if (tries + 1 < T.newCodeTries) openHost(Peer, tries + 1); else fail('taken');
          return;
        }
        // our own code (resuming, or coming back after losing the service) is still held: wait and try again
        if (!busySince) busySince = now();
        set({ reason: st.link ? st.reason : 'codeBusy', busyMs: now() - busySince, server: false });
        if (now() - busySince > T.codeBusyGiveUpMs) { fail('taken'); return; }
        later(T.codeBusyRetryMs, () => { if (!closing && peer === p) openHost(Peer, tries); });
        return;
      }
      if (st.phase === 'opening' && !wantCode) { fail('unreachable'); return; }
      // trouble with the service after we had the code (or while resuming): keep trying in the background
      set({ server: false });
      later(T.serverRetryMs, () => {
        if (closing || peer !== p) return;
        if (p.destroyed) openHost(Peer, tries);
        else if (p.disconnected) try { p.reconnect(); } catch (e) { openHost(Peer, tries); }
      });
    });
  }
  const seatOf = c => { for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i] && seats[i].conn === c) return i; return -1; };
  /** Host: a new connection. It must say hello; then it gets a seat, or is told why not. */
  function incoming(c) {
    let accepted = false;
    const t = later(T.helloTimeoutMs, () => { if (!accepted) try { c.close(); } catch (e) { /* fine */ } });
    const refuse = reason => { try { c.send(make.refuse(reason, o.version)); } catch (e) { /* fine */ } later(600, () => { try { c.close(); } catch (e) { /* fine */ } }); };
    c.on('data', d => {
      if (closing || !validate(d)) return;
      if (!accepted) {
        if (d.type !== 'hello') return;
        clearTimeout(t); timers.delete(t);
        if (d.version !== o.version || d.protocol !== PROTOCOL) { refuse('version'); return; }
        const i = pickSeat(d.guestId, typeof d.seat === 'number' ? d.seat : -1);
        if (i < 0) { refuse(maxFriends <= 1 ? 'full' : locked ? 'running' : 'fullBig'); return; }
        const old = seats[i];
        if (old && old.conn && old.conn !== c) { const oc = old.conn; old.conn = null; try { oc.close(); } catch (e) { /* fine */ } }
        seats[i] = { conn: c, guestId: d.guestId, lastHeard: now(), link: true, reason: '' };
        accepted = true;
        try { c.send(make.welcome(o.version, i)); } catch (e) { /* the close handler sees it */ }
        st.everLinked = true; st.otherVersion = d.version;
        seatStatus('');
        return;
      }
      const i = seatOf(c);
      if (i < 0 || deaf.has(c)) return;
      seats[i].lastHeard = now();
      if (d.type === 'ping') return;
      if (d.type === 'bye') { seatGone(i, 'friendLeft'); return; }
      o.onMessage(d, i);
    });
    c.on('close', () => { const i = seatOf(c); if (i >= 0 && !closing) seatGone(i, 'friendLost'); });
    c.on('error', () => { /* the close handler or the keepalive sees it */ });
  }

  // ------------------------------------------------------------------ friend

  async function join(code) {
    reset('guest');
    st.code = code;
    if (ident.code !== code) { ident.code = code; ident.seat = -1; ident.save(); }
    let Peer;
    try { Peer = await loadPeerJs(); } catch (e) { fail('noPeerJs'); return; }
    if (closing) return;
    startGuestPeer(Peer);
  }
  function startGuestPeer(Peer) {
    let p;
    try { p = new Peer(peerOpts()); } catch (e) { fail('unreachable'); return; }
    peer = p;
    if (st.phase !== 'open') set({ phase: 'opening' });
    p.on('open', () => { if (p !== peer || closing) return; set({ server: true }); if (!conn) connectToHost(); });
    p.on('disconnected', () => {
      if (p !== peer || closing) return;
      set({ server: false });
      later(T.serverRetryMs, () => { if (p === peer && !p.destroyed && p.disconnected) try { p.reconnect(); } catch (e) { /* the error handler tries again */ } });
    });
    p.on('error', err => {
      if (p !== peer || closing) return;
      const type = err && err.type;
      if (type === 'peer-unavailable') {
        // the service does not know the host's code (right now)
        attempt = null;
        if (!st.everLinked) fail('notFound'); else retryConnect();
        return;
      }
      if (!st.everLinked && st.phase === 'opening' && !st.server) { fail('unreachable'); return; }
      if (type === 'negotiation-failed' || type === 'webrtc') { attempt = null; noteJoinFail(); return; }
      set({ server: false });
      later(T.serverRetryMs, () => {
        if (closing || peer !== p) return;
        if (p.destroyed) startGuestPeer(Peer);
        else if (p.disconnected) try { p.reconnect(); } catch (e) { startGuestPeer(Peer); }
        else if (!conn) connectToHost();
      });
    });
  }
  /** Friend: one try to reach the host and be let in. */
  function connectToHost() {
    if (closing || !peer || conn || attempt || st.phase === 'failed' || st.reason === 'hostLeft') return;
    let c;
    try { c = peer.connect(peerIdFor(st.code), { reliable: true, serialization: 'json' }); } catch (e) { noteJoinFail(); return; }
    if (!c) { noteJoinFail(); return; }
    attempt = c;
    let welcomed = false;
    later(T.connectTimeoutMs, () => {
      if (attempt !== c || welcomed) return;
      attempt = null; try { c.close(); } catch (e) { /* fine */ }
      noteJoinFail();
    });
    c.on('open', () => { if (attempt === c) try { c.send(make.hello(o.version, guestId, ident.code === st.code ? ident.seat : -1)); } catch (e) { /* the timeout tries again */ } });
    c.on('data', d => {
      if (closing || !validate(d)) return;
      if (!welcomed) {
        if (attempt !== c) return;
        if (d.type === 'refuse') { attempt = null; fail(['version', 'full', 'fullBig', 'running'].includes(d.reason) ? d.reason : 'full', { otherVersion: d.version }); return; }
        if (d.type !== 'welcome') return;
        if (d.version !== o.version || d.protocol !== PROTOCOL) { attempt = null; fail('version', { otherVersion: d.version }); return; }
        welcomed = true; attempt = null; conn = c; lastHeard = now(); joinFails = 0;
        ident.seat = d.seat; ident.save();
        set({ phase: 'open', link: true, everLinked: true, reason: '', otherVersion: d.version, seat: d.seat });
        return;
      }
      if (c !== conn || deaf.has(c)) return;
      lastHeard = now();
      if (d.type === 'ping') return;
      if (d.type === 'bye') { conn = null; try { c.close(); } catch (e) { /* fine */ } set({ link: false, reason: 'hostLeft' }); return; }
      if (d.type === 'seat') { ident.seat = d.seat; ident.save(); set({ seat: d.seat }); return; }
      o.onMessage(d, 0);
    });
    c.on('close', () => {
      if (closing) return;
      if (c === conn) { conn = null; set({ link: false, reason: st.reason === 'hostLeft' ? 'hostLeft' : 'hostLost' }); retryConnect(); }
      else if (c === attempt) { attempt = null; noteJoinFail(); }
    });
    c.on('error', () => { /* the close handler or the timeout sees it */ });
  }
  function noteJoinFail() {
    if (!st.everLinked && ++joinFails >= T.joinTries) { fail('cannotConnect'); return; }
    retryConnect();
  }
  function retryConnect() {
    if (closing || st.role !== 'guest' || st.phase === 'failed' || st.reason === 'hostLeft' || retryTimer) return;
    retryTimer = later(T.reconnectDelayMs, () => {
      retryTimer = 0;
      if (closing || conn) return;
      if (heldAway) { retryConnect(); return; }   // test only: this friend stays away for now
      if (!peer || peer.destroyed) { loadPeerJs().then(P => { if (!closing && !conn) startGuestPeer(P); }); return; }
      if (peer.disconnected) { try { peer.reconnect(); } catch (e) { /* tried again below */ } retryConnect(); return; }
      attempt = null;
      connectToHost();
    });
  }

  // ------------------------------------------------------------------ both

  function reset(role) {
    closing = false; shutDown();
    seats = [null, null, null, null]; maxFriends = 1; locked = false; gameSeats = 0;
    busySince = 0; joinFails = 0; deaf.clear(); heldAway = false;
    Object.assign(st, { role, code: '', phase: 'opening', link: false, server: false, everLinked: false, reason: '', otherVersion: '', busyMs: 0,
      seat: role === 'host' ? 0 : -1, seats: role === 'host' ? ['in', '', '', ''] : ['', '', '', ''], friends: 0 });
    emit();
  }

  return {
    /** Host a game. With a code: open that code again (resuming a saved match), waiting while the service still holds it. @param {string} [code] */
    host,
    /** Join the game with this code. @param {string} code */
    join,
    /** Send a message: the friend to the host; the host to every connected friend. False when nobody got it. @param {Object} msg */
    send(msg) {
      if (st.role === 'host') {
        let any = false;
        for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i] && seats[i].link && rawSend(seats[i].conn, msg)) any = true;
        return any;
      }
      return st.link ? rawSend(conn, msg) : false;
    },
    /** Host: send to one friend (player 1 to 3). @param {number} seat @param {Object} msg */
    sendTo(seat, msg) { const s = st.role === 'host' ? seats[seat] : null; return !!(s && s.link) && rawSend(s.conn, msg); },
    /** Host: send to every connected friend but one (passing a friend's message on). @param {number} seat @param {Object} msg */
    sendExcept(seat, msg) {
      let any = false;
      if (st.role === 'host') for (let i = 1; i <= MAX_FRIENDS; i++) if (i !== seat && seats[i] && seats[i].link && rawSend(seats[i].conn, msg)) any = true;
      return any;
    },
    /** @returns {NetStatus} */
    status: () => ({ ...st, seats: st.seats.slice() }),
    /**
     * Host: how many friends the lobby lets in (1 on the 7, 8 and 9-foot tables, 3 on the 12-foot table). With `players`
     * (a match taken up again after the host's game was closed): the game runs with that many players, and only they
     * get back in.
     * @param {{max:number, players?:number}} r
     */
    setRoom(r) {
      maxFriends = Math.max(1, Math.min(MAX_FRIENDS, r.max | 0));
      if (typeof r.players === 'number') { locked = true; gameSeats = Math.max(1, Math.min(MAX_FRIENDS, r.players - 1)); }
    },
    /**
     * Host, in the lobby (item 26): a computer player takes the first free seat. Returns its seat, or -1 (no free seat,
     * or the game has started).
     * @returns {number}
     */
    addBot() {
      if (st.role !== 'host' || locked) return -1;
      for (let i = 1; i <= maxFriends; i++) if (!seats[i]) { seats[i] = botSeat(); seatStatus(); return i; }
      return -1;
    },
    /**
     * Host, in the lobby (item 26): the computer player in seat i goes; the seats after it close up. False when seat i
     * is not a computer player's, or the game has started.
     * @param {number} i
     * @returns {boolean}
     */
    removeBot(i) {
      if (st.role !== 'host' || locked || !seats[i] || seats[i].bot !== true) return false;
      seats[i] = null;
      closeUp(s => !!s);
      seatStatus();
      return true;
    },
    /**
     * Host, taking up a kept match again (item 26): the computer players go back into their seats.
     * @param {number[]} list  the seats (1 to 3)
     */
    setBots(list) {
      if (st.role !== 'host' || !Array.isArray(list)) return;
      for (const i of list) if (i >= 1 && i <= MAX_FRIENDS && !seats[i]) seats[i] = botSeat();
      seatStatus();
    },
    /**
     * Host, at Start: the seats of friends who are not connected now are given up, the others close up (seats 1, 2,
     * ...), and from now on only the players of this game get back in. Returns how many players the game has.
     * @returns {number}
     */
    lock() {
      closeUp(s => s.link);
      locked = true;
      gameSeats = seats.filter(Boolean).length;
      seatStatus();
      return 1 + gameSeats;
    },
    /**
     * Host, at a rematch: players who are away are left out of the next game, the others close up. Returns where
     * each player went: map[old] = new player number, or -1 (left out); the host stays 0.
     * @returns {number[]}
     */
    rematchSeats() {
      const map = closeUp(s => s.link);
      gameSeats = seats.filter(Boolean).length;
      seatStatus();
      return map;
    },
    /**
     * Leave on purpose: tell the other side(s), then let go of everything.
     * @param {boolean} [quiet] true: no 'bye' (the page is closing; the host's match is kept to resume)
     */
    close(quiet) {
      if (st.role === 'none') return;
      if (!quiet) {
        if (st.role === 'host') { for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i] && seats[i].conn) rawSend(seats[i].conn, make.bye()); }
        else if (conn) rawSend(conn, make.bye());
      }
      closing = true;
      const p = peer; peer = null; conn = null; attempt = null;
      for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i]) seats[i].conn = null;
      for (const t of timers) clearTimeout(t);
      timers.clear(); retryTimer = 0;
      if (p) setTimeout(() => { try { p.destroy(); } catch (e) { /* fine */ } }, quiet ? 0 : 300);
      Object.assign(st, { role: 'none', phase: 'closed', link: false, server: false, reason: '' });
      emit();
    },
    /** Stop for good (the page is going away). */
    dispose() { clearInterval(keep); },
    // test only
    debug: {
      /** The connection breaks now, as if the cable was pulled on this side (the other side sees it close). Host: one friend's (seat), or all. */
      drop(seat) {
        if (st.role === 'host') { for (let i = 1; i <= MAX_FRIENDS; i++) if ((seat === undefined || seat === i) && seats[i] && seats[i].link) seatGone(i, 'friendLost'); }
        else if (conn) linkLost();
      },
      /** The connection(s) stop carrying anything in either direction, without closing: only the keepalive notices. */
      deafen() {
        if (st.role === 'host') { for (let i = 1; i <= MAX_FRIENDS; i++) if (seats[i] && seats[i].conn) deaf.add(seats[i].conn); }
        else if (conn) deaf.add(conn);
      },
      guestId: () => guestId,
      /** Friend: true loses the connection now and stays away (no tries to come back) until called with false. */
      stayAway(on) {
        heldAway = !!on;
        if (heldAway && conn) linkLost();
        else if (!heldAway && !conn) retryConnect();
      },
    },
  };
}
