// The one save entry (build rule 12): one plain object holding the settings,
// plus the host's online match while one is going (so a closed or crashed game can carry on).
import { SAVE_VERSION } from './version.js';

const KEY = 'backroomBilliards.v' + SAVE_VERSION;

/**
 * The host's online match, saved every time the balls come to rest. Cleared when the match ends or the
 * host leaves on purpose.
 * @typedef {Object} SavedMatch
 * @property {string} code       the join code
 * @property {number} side       0: this PC was the host
 * @property {number} game       which game of the match (goes up with each rematch)
 * @property {Object} opts       the createGame options of this game
 * @property {Object} settings   the lobby settings
 * @property {Object} state      the game state (plain data)
 * @property {number} seq        actions applied so far in this game
 * @property {Object[]} queue    actions known but not yet applied
 * @property {{host:boolean, guest:boolean}} rematch
 * @property {number} savedAt    Date.now() when saved
 */

/** The choices the settings screen offers (anything else in the save falls back to the default). */
export const QUALITY_CHOICES = ['low', 'medium', 'high'];
// item 166: 'matching' (the table look's own cloth, the default), today's five, and the cloths of the table looks
// (their colours are in data/table-styles.json "felts")
export const FELT_CHOICES = ['matching', 'green', 'blue', 'red', 'purple', 'black', 'club-green', 'burgundy', 'slate-blue', 'tobacco', 'charcoal'];
/** Item 166: the table looks and the cue sticks (this player only, never sent; data/table-styles.json "looks", data/cue-sticks.json). */
export const TABLE_LOOK_CHOICES = ['classic', 'club-green', 'burgundy-ebony', 'blue-hour', 'tobacco', 'black-tie'];
export const CUE_STICK_CHOICES = ['classic', 'teal-flame', 'pinstripe', 'oxblood', 'parquet', 'brass-snakeskin', 'green-room'];
/** Item 52: how balls 1 to 7 and 9 to 15 look in games with two kinds of ball (this player only, never sent). */
export const SOLIDS_CHOICES = ['classic', 'spots'];
export const STRIPES_CHOICES = ['classic', 'checker'];
/** Item 55: the ball colours: normal, or a set for red-weak (protan), green-weak (deutan) or blue-weak (tritan) sight. */
export const BALL_COLOUR_CHOICES = ['normal', 'protan', 'deutan', 'tritan'];
/** Item 79: how used the balls look (this player only, never sent): light (the default), old, or beat up. */
export const BALL_WEAR_CHOICES = ['strong', 'old', 'beat-up'];
/** Item 75: how many balls the practice table racks: 15, or 29 (the 4 player rack). */
export const PRACTICE_RACK_CHOICES = [15, 29];
export const AIM_SPEED_MIN = 0.25, AIM_SPEED_MAX = 3;
/** Item 102 (Jon, 2026-11-30): the mouse travel for a full-power pull, pixels ("default of 180px min:160 max:210"). */
export const POWER_PULL_MIN = 160, POWER_PULL_MAX = 210, POWER_PULL_DEFAULT = 180;

/**
 * @typedef {Object} Settings
 * @property {number} volume  0 to 1
 * @property {boolean} muted
 * @property {boolean} music   item 111: the menu music on the title screen on or off
 * @property {number} aimSpeed   aim sensitivity, a multiplier on the turning rates in data/controls.json (0.25 to 3)
 * @property {boolean} fineAim   fine aim always on (without holding Shift)
 * @property {number} powerPull   item 102: mouse travel for a full-power pull, pixels (160 to 210)
 * @property {'low'|'medium'|'high'} quality   picture quality
 * @property {string} felt       felt colour (this player only, never sent): one of FELT_CHOICES; 'matching' is the table look's own cloth
 * @property {string} tableLook  item 166: the table look (this player only, never sent): one of TABLE_LOOK_CHOICES
 * @property {string} cueStick   item 166: this player's cue stick (drawn on their own shots; never sent): one of CUE_STICK_CHOICES
 * @property {'classic'|'spots'} solids        item 52: the solids' look in games with two kinds of ball (this player only)
 * @property {'classic'|'checker'} stripes     item 52: the stripes' look in games with two kinds of ball (this player only)
 * @property {'normal'|'protan'|'deutan'|'tritan'} ballColours   item 55: the ball colours (this player only)
 * @property {'strong'|'old'|'beat-up'} ballWear   item 79: how used the balls look (this player only; shown as light, old, beat up)
 * @property {15|29} practiceRack   item 75: the balls on the practice table (the settings screen's "Balls on the table")
 * @property {SavedMatch|null} online
 */

/** @returns {Settings} */
export function defaultSettings() {
  return { volume: 0.8, muted: false, music: true, aimSpeed: 1, fineAim: false, powerPull: POWER_PULL_DEFAULT, quality: 'high', felt: 'matching', tableLook: 'classic', cueStick: 'classic',
    solids: 'classic', stripes: 'classic', ballColours: 'normal', ballWear: 'strong', practiceRack: 15, online: null };
}

/** @param {any} m @returns {boolean} */
function looksLikeMatch(m) {
  return !!m && typeof m === 'object' && typeof m.code === 'string' && m.code.length === 4 && m.side === 0
    && typeof m.game === 'number' && !!m.opts && typeof m.opts === 'object' && !!m.settings && typeof m.settings === 'object'
    && !!m.state && typeof m.state === 'object' && Array.isArray(m.state.balls) && typeof m.seq === 'number';
}

/**
 * Reads the saved settings. Anything missing or broken falls back to the defaults.
 * @returns {Settings}
 */
export function loadSettings() {
  const s = defaultSettings();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (typeof raw.volume === 'number' && raw.volume >= 0 && raw.volume <= 1) s.volume = raw.volume;
      if (typeof raw.muted === 'boolean') s.muted = raw.muted;
      if (typeof raw.music === 'boolean') s.music = raw.music;
      if (typeof raw.aimSpeed === 'number' && raw.aimSpeed >= AIM_SPEED_MIN && raw.aimSpeed <= AIM_SPEED_MAX) s.aimSpeed = raw.aimSpeed;
      if (typeof raw.fineAim === 'boolean') s.fineAim = raw.fineAim;
      if (typeof raw.powerPull === 'number' && raw.powerPull >= POWER_PULL_MIN && raw.powerPull <= POWER_PULL_MAX) s.powerPull = Math.round(raw.powerPull);
      if (QUALITY_CHOICES.includes(raw.quality)) s.quality = raw.quality;
      if (FELT_CHOICES.includes(raw.felt)) s.felt = raw.felt;
      // item 166: a save from before the table looks kept 'green' as its felt colour: that was the default, the Classic
      // table's own cloth, so it becomes 'matching' (the same green on the Classic table, and a new table look then
      // brings its own cloth). Any other saved colour stays the player's choice.
      if (raw.tableLook === undefined && raw.felt === 'green') s.felt = 'matching';
      if (TABLE_LOOK_CHOICES.includes(raw.tableLook)) s.tableLook = raw.tableLook;
      if (CUE_STICK_CHOICES.includes(raw.cueStick)) s.cueStick = raw.cueStick;
      // (miniSize, the small view of item 45, was taken out on 2026-12-04: an old saved value is simply not read)
      if (SOLIDS_CHOICES.includes(raw.solids)) s.solids = raw.solids;
      if (STRIPES_CHOICES.includes(raw.stripes)) s.stripes = raw.stripes;
      if (BALL_COLOUR_CHOICES.includes(raw.ballColours)) s.ballColours = raw.ballColours;
      if (BALL_WEAR_CHOICES.includes(raw.ballWear)) s.ballWear = raw.ballWear;
      // practiceRack is never read back (Jon, 2026-11-29: the practice table's choices start fresh on every load)
      if (looksLikeMatch(raw.online)) {
        s.online = raw.online;
        if (!Array.isArray(s.online.queue)) s.online.queue = [];
        if (!s.online.rematch || typeof s.online.rematch !== 'object') s.online.rematch = { host: false, guest: false };
      }
    }
  } catch (e) { /* private window or blocked storage: play with the defaults */ }
  return s;
}

/** @param {Settings} settings */
export function saveSettings(settings) {
  // the practice table's ball count lasts only while the page is open, like its table size and ball size: not saved
  const { practiceRack, ...kept } = settings;
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch (e) { /* not saved, the game still runs */ }
}

/**
 * Saves this player's choices (sound, aim, picture) and leaves the kept online match as it is in the save now:
 * another copy of the game on this PC may have saved or cleared it since this one loaded.
 * `settings.online` is brought up to date with the save.
 * @param {Settings} settings
 */
export function saveChoices(settings) {
  settings.online = loadSettings().online;
  saveSettings(settings);
}

/** The name of the save entry in localStorage (for the test pages). */
export const SAVE_KEY = KEY;
