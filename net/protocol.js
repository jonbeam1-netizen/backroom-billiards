// Every message the two PCs send each other, in this one file (build rule 10).
// Messages are plain objects with a `type` and are sent as JSON through PeerJS.
// The host is player 0. The friends are players 1, 2 and 3 (seats), in the order they joined: up to three on every
// table (item 42 stage 3 on the 12-foot table; item 75 on every size).
// The host's PC is the hub: every friend talks only to the host, the host puts every action in one order and
// sends it on to all the others.
//
// Who sends what:
//   connection (net/net.js):  hello, welcome, refuse, ping, bye, seat
//   lobby (online.js):        lobby, start, resume, roster
//   the table (practice.js):  act, aim, check, needState, state, rematch (and start again for a rematch),
//                             nudgeAsk, nudge (the nudge, item 41)

/** Raised when a message changes shape; both sides must have the same one (the play-test number is checked too). */
export const PROTOCOL = 13;  // 2: the lobby settings and the createGame opts carry noHitFoul; 3: no 'call' action (the 8 needs no called pocket);
                             // 4: the nudge (item 41): the settings and createGame opts carry nudge, new messages nudgeAsk and nudge;
                             // 5: balls shot off the table go back on (item 46): the settings and createGame opts carry ballsBack;
                             // 6: up to four players on the 12-foot table (item 42 stage 3): welcome carries the seat, new
                             //    messages seat and roster, rematch carries by, act/aim/nudge for players 0 to 3, the 'skip' action,
                             //    table size '12', refuse reasons 'fullBig' and 'running', resume.rematch is {list}
                             // 7: smaller balls (item 62): the settings carry ballSize; createGame opts carry it when it is not normal
                             // 8: computer players (item 26): a roster seat may be 'cpu'; the host sends act and aim for
                             //    those players (by = their seat), and they never send anything themselves
                             // 9: bigger balls (item 66): the settings' ballSize may also be 'big' or 'huge'
                             // 10: 3 and 4 players on every table (item 75): the lobby takes up to three friends on
                             //     every size, start opts carry players 3 or 4 on any size, and a rack that would not
                             //     fit moves up the table (the start state of such games is new)
                             // 11: one nudge per player per shot (item 86): the rules' nudge record is new (state.nudge.used
                             //     instead of the wait between nudges), so the state and its hash differ; no message changed shape
                             // 12: Bar Rules and Tournament Rules (item 84): the settings and createGame opts carry rules
                             //     ('bar' or 'tournament') instead of foulRule and noHitFoul; the state's settings carry
                             //     rules (and its hash); Tournament Rules force the nudge off
                             // 13: a ball lying on a rail when everything stops is out (item 98; the cue ball stays in Bar
                             //     Rules): the same shot can end differently, so the two PCs must have the same rules

/** Join codes: 4 characters, no look-alikes (no I, L, O, 0, 1). */
export const CODE_LENGTH = 4;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** The PeerJS id of the host is this prefix plus the code in lower case. */
export const PEER_PREFIX = 'backroom-billiards-';

/** A new random join code. Math.random is fine here: this is not game rules. */
export function makeCode() {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return s;
}
/**
 * What the player typed, made into a code: upper case, only allowed characters, at most 4.
 * @param {string} text
 * @returns {string}
 */
export function cleanCode(text) {
  let s = '';
  for (const ch of String(text || '').toUpperCase()) if (CODE_ALPHABET.includes(ch) && s.length < CODE_LENGTH) s += ch;
  return s;
}
/** @param {string} code */
export function isCode(code) { return typeof code === 'string' && code.length === CODE_LENGTH && cleanCode(code) === code; }
/** @param {string} code @returns {string} */
export function peerIdFor(code) { return PEER_PREFIX + code.toLowerCase(); }

/**
 * The host's choices in the lobby.
 * @typedef {Object} MatchSettings
 * @property {'short'|'full'|'none'} aimHelp
 * @property {'bar'|'tournament'} rules           item 84: Bar Rules (only sinking the cue ball or shooting it off the
 *                                                table is a foul; cue ball anywhere after it) or Tournament Rules (every
 *                                                foul; cue ball behind the line after it; no nudge). Default: bar.
 *                                                It replaced the two settings foulRule and noHitFoul.
 * @property {'7'|'8'|'9'|'12'} size              table size in feet; every size takes 2 to 4 players (item 75)
 * @property {boolean} allowTop                   the view from above may be used (placing the cue ball always uses it)
 * @property {boolean} nudge                      the nudge joke (W A S D while the balls roll) works in this match (default: off;
 *                                                item 84: always off with Tournament Rules)
 * @property {boolean} ballsBack                  balls shot off the table go back on the foot spot (default: on; item 46)
 * @property {'normal'|'small'|'tiny'|'big'|'huge'} ballSize   the size of the balls, just for fun (default: normal; item 62; big and huge item 66)
 */
export const SETTING_CHOICES = {
  aimHelp: ['short', 'full', 'none'],
  rules: ['bar', 'tournament'],
  size: ['9', '8', '7', '12'],
  allowTop: [true, false],
  nudge: [false, true],
  ballsBack: [true, false],
  ballSize: ['normal', 'small', 'tiny', 'big', 'huge'],
};
/** @returns {MatchSettings} */
export function defaultSettings() { return { aimHelp: 'short', rules: 'bar', size: '9', allowTop: true, nudge: false, ballsBack: true, ballSize: 'normal' }; }
/**
 * Settings from a message or a save, with anything odd replaced by the default. Item 84: the nudge is always off with
 * Tournament Rules; foulRule and noHitFoul (the two settings before item 84) are dropped.
 * @param {any} s
 * @returns {MatchSettings}
 */
export function cleanSettings(s) {
  const d = defaultSettings(), o = s && typeof s === 'object' ? s : {};
  const rules = SETTING_CHOICES.rules.includes(o.rules) ? o.rules : d.rules;
  return {
    aimHelp: SETTING_CHOICES.aimHelp.includes(o.aimHelp) ? o.aimHelp : d.aimHelp,
    rules,
    size: SETTING_CHOICES.size.includes(String(o.size)) ? String(o.size) : d.size,
    allowTop: typeof o.allowTop === 'boolean' ? o.allowTop : d.allowTop,
    nudge: rules === 'tournament' ? false : typeof o.nudge === 'boolean' ? o.nudge : d.nudge,   // missing in a match kept from before: off
    ballsBack: typeof o.ballsBack === 'boolean' ? o.ballsBack : d.ballsBack,
    ballSize: SETTING_CHOICES.ballSize.includes(o.ballSize) ? o.ballSize : d.ballSize,   // missing in a match kept from before: normal
  };
}
/**
 * The settings of a match the host kept (saved), cleaned. A match kept from before item 46 has no ballsBack: it was
 * played with balls staying off the table, so it carries on that way (off), not with today's default.
 * Item 84: a match kept from before the rule sets has foulRule and noHitFoul instead of `rules`. The game itself carries
 * on by its own saved state (the old two settings are in it); for the lobby and a rematch it gets the nearest rule set:
 * Tournament Rules when its cue ball went behind the line after a foul and the nudge was off, Bar Rules otherwise.
 * @param {any} s
 * @returns {MatchSettings}
 */
export function keptMatchSettings(s) {
  const o = s && typeof s === 'object' ? s : {};
  let k = typeof o.ballsBack === 'boolean' ? o : { ...o, ballsBack: false };
  if (!SETTING_CHOICES.rules.includes(k.rules)) k = { ...k, rules: k.foulRule === 'behindLine' && k.nudge !== true ? 'tournament' : 'bar' };
  return cleanSettings(k);
}

// ---------------------------------------------------------------- the messages
// Field kinds: 'number', 'string', 'boolean', 'object' (a plain object), 'array', 'object?' (object or null).
const FIELDS = {
  // -- connection (net/net.js)
  /** friend -> host, first thing on a new connection: who I am and which version I run. It may also carry `seat`
   *  (a number, not checked here so that an older copy is still told "different versions"): the seat this friend had in
   *  this game, so a host that reopened the game puts them back in it */
  hello: { protocol: 'number', version: 'string', guestId: 'string' },
  /** host -> friend: you are in, as player `seat` (1, 2 or 3) */
  welcome: { protocol: 'number', version: 'string', seat: 'number' },
  /** host -> friend: you are not let in. reason 'fullBig' (four players already, any table since item 75), 'running'
   *  (the game has started and no seat is free) or 'version' (different play-test number or protocol); 'full' (two
   *  players already) is only sent by a host whose room takes one friend, which no table does since item 75 */
  refuse: { reason: 'string', version: 'string' },
  /** both ways, every keepalive: still here */
  ping: {},
  /** both ways: I am leaving on purpose (do not wait for me) */
  bye: {},
  /** host -> friend: you are player `seat` now (the seats close up when someone leaves the lobby, at Start, and at a
   *  rematch that leaves out a player who is away) */
  seat: { seat: 'number' },

  // -- lobby (online.js)
  /** host -> friend: the lobby settings, sent on every change */
  lobby: { settings: 'object' },
  /** host -> friend: a game starts (from the lobby, or a rematch). opts go straight into createGame */
  start: { game: 'number', opts: 'object', settings: 'object' },
  /** host -> friend after a reconnect: everything needed to carry on. queue: actions known but not yet applied */
  resume: { game: 'number', opts: 'object', settings: 'object', state: 'object', seq: 'number', queue: 'array', rematch: 'object' },
  /** host -> friends, on every change: who is in, by player (0 the host, 1 to 3 the friends): '' (no one), 'in',
   *  'lost' (lost the connection), 'left' (left on purpose) or 'cpu' (a computer player, item 26: the host's PC plays
   *  for it, it never drops and is always ready for a rematch). skipping: that player's turns are skipped until they are
   *  back. waitFor: the player the table waits for now (-1: nobody), waitMs: how long the wait still lasts */
  roster: { seats: 'array', skipping: 'array', waitFor: 'number', waitMs: 'number' },

  // -- the table (practice.js, online mode)
  /** both ways: a player's action (place, shoot, or skip: the host passes over a player who is away; a computer
   *  player's place and shoot come from the host with by = its seat, item 26). seq counts
   *  actions from 1 in each game; by = the player (0 host, 1 to 3 the friends). A friend sends its own to the host, the
   *  host sends its own and every friend's on to everyone else. pull (0 to 1) is only for drawing the cue's stroke */
  act: { game: 'number', seq: 'number', by: 'number', action: 'object', pull: 'number' },
  /** shooter -> everyone (through the host), about 12 times a second: the cue as it is now, for drawing. ghost is the cue ball in hand or null */
  aim: { game: 'number', seq: 'number', yaw: 'number', pull: 'number', offX: 'number', offY: 'number', elevDeg: 'number', ghost: 'object?' },
  /** host -> friend: the state's fingerprint once action `seq` has come to rest */
  check: { game: 'number', seq: 'number', tick: 'number', hash: 'string' },
  /** friend -> host: my fingerprint was different, send me your state */
  needState: { game: 'number' },
  /** host -> friend: my whole state after action `seq`, plus the actions still waiting; take it over */
  state: { game: 'number', seq: 'number', state: 'object', queue: 'array' },
  /** both ways: player `by` pressed Rematch (want true); the host sends each one on to everyone else */
  rematch: { game: 'number', want: 'boolean', by: 'number' },
  /** friend -> host: I pressed W A S D (the nudge, item 41) during the roll of action `seq`; dirX, dirZ is the table
   *  direction my view made of the key (one of the four). The host decides */
  nudgeAsk: { game: 'number', seq: 'number', dirX: 'number', dirZ: 'number' },
  /** host -> friend: a nudge by player `by`, the way dirX, dirZ, was applied on the host at `tick`, during the roll of
   *  action `seq`. The friend applies it at that same tick (playing the roll again from the strike if it is already past it) */
  nudge: { game: 'number', seq: 'number', tick: 'number', by: 'number', dirX: 'number', dirZ: 'number' },
};
/** The message type names, for code that wants to spell them once. */
export const MSG = Object.freeze(Object.fromEntries(Object.keys(FIELDS).map(k => [k, k])));

/**
 * Whether a received value is a message we know, with every field of the right kind.
 * @param {any} m
 * @returns {boolean}
 */
export function validate(m) {
  if (!m || typeof m !== 'object' || typeof m.type !== 'string' || !Object.prototype.hasOwnProperty.call(FIELDS, m.type)) return false;
  const f = FIELDS[m.type];
  for (const key in f) {
    const want = f[key], v = m[key];
    if (want === 'object?') { if (v !== null && (typeof v !== 'object' || Array.isArray(v))) return false; }
    else if (want === 'object') { if (!v || typeof v !== 'object' || Array.isArray(v)) return false; }
    else if (want === 'array') { if (!Array.isArray(v)) return false; }
    else if (want === 'number') { if (typeof v !== 'number' || !isFinite(v)) return false; }
    else if (typeof v !== want) return false;
  }
  return true;
}

/** Makers: one per message, so the fields are always complete. */
export const make = {
  /** seat: the seat this friend had in this game (-1: none yet) */
  hello: (version, guestId, seat) => ({ type: 'hello', protocol: PROTOCOL, version, guestId, seat: typeof seat === 'number' ? seat : -1 }),
  welcome: (version, seat) => ({ type: 'welcome', protocol: PROTOCOL, version, seat }),
  seat: seat => ({ type: 'seat', seat }),
  /** @param {{seats:string[], skipping:boolean[], waitFor:number, waitMs:number}} r */
  roster: r => ({ type: 'roster', seats: r.seats, skipping: r.skipping, waitFor: r.waitFor, waitMs: r.waitMs }),
  refuse: (reason, version) => ({ type: 'refuse', reason, version }),
  ping: () => ({ type: 'ping' }),
  bye: () => ({ type: 'bye' }),
  lobby: settings => ({ type: 'lobby', settings }),
  start: (game, opts, settings) => ({ type: 'start', game, opts, settings }),
  /** @param {{game:number, opts:Object, settings:Object, state:Object, seq:number, queue:Object[], rematch:{list:boolean[]}}} s   rematch.list: who pressed Rematch, by player */
  resume: s => ({ type: 'resume', game: s.game, opts: s.opts, settings: s.settings, state: s.state, seq: s.seq, queue: s.queue, rematch: s.rematch }),
  act: (game, seq, by, action, pull) => ({ type: 'act', game, seq, by, action, pull }),
  aim: (game, seq, a) => ({ type: 'aim', game, seq, yaw: a.yaw, pull: a.pull, offX: a.offX, offY: a.offY, elevDeg: a.elevDeg, ghost: a.ghost }),
  check: (game, seq, tick, hash) => ({ type: 'check', game, seq, tick, hash }),
  needState: game => ({ type: 'needState', game }),
  state: (game, seq, state, queue) => ({ type: 'state', game, seq, state, queue }),
  rematch: (game, want, by) => ({ type: 'rematch', game, want, by }),
  nudgeAsk: (game, seq, dirX, dirZ) => ({ type: 'nudgeAsk', game, seq, dirX, dirZ }),
  nudge: (game, seq, tick, by, dirX, dirZ) => ({ type: 'nudge', game, seq, tick, by, dirX, dirZ }),
};
