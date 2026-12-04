// Start-up: settings, sound switch, title screen, and the ways to the table (practice, the local match, online).
import { GAME_NAME, PLAYTEST, PLAYTEST_DATE } from './version.js';
import { loadSettings, saveSettings, saveChoices, QUALITY_CHOICES, FELT_CHOICES, TABLE_LOOK_CHOICES, CUE_STICK_CHOICES, SOLIDS_CHOICES, STRIPES_CHOICES, BALL_COLOUR_CHOICES, BALL_WEAR_CHOICES, PRACTICE_RACK_CHOICES } from './save.js';
import { initAudio, setMuted, setVolume, isMuted, isForcedMute, audioState, loadSounds, menuMusic } from './audio/audio.js';
import { startTitleScene } from './view/titleScene.js';
import { startTitleDemo } from './titleDemo.js';
import { preloadTableStyle } from './view/tableStyle.js';
import { createInput, bindPageButton } from './input/input.js';
import { createOnline } from './online.js';
import { createSettingsScreen } from './settingsScreen.js';
import { createComputerPanel } from './computerPanel.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const settings = loadSettings();
// Test switches in the address win over the saved settings for this run only, and are never saved:
// ?mute=1 (silent), ?quality=low|medium|high, ?felt=green|blue|... (save.js FELT_CHOICES), item 166: ?tablelook=classic|club-green|...
// and ?cuestick=classic|teal-flame|... A choice made on the settings screen replaces them.
const forced = {
  quality: QUALITY_CHOICES.includes(query.get('quality')) ? query.get('quality') : null,
  felt: FELT_CHOICES.includes(query.get('felt')) ? query.get('felt') : null,
  tableLook: TABLE_LOOK_CHOICES.includes(query.get('tablelook')) ? query.get('tablelook') : null,
  cueStick: CUE_STICK_CHOICES.includes(query.get('cuestick')) ? query.get('cuestick') : null,
  // items 52 and 55, test switches the same way: ?solids=classic|spots ?stripes=classic|checker ?ballcolours=normal|protan|deutan|tritan
  solids: SOLIDS_CHOICES.includes(query.get('solids')) ? query.get('solids') : null,
  stripes: STRIPES_CHOICES.includes(query.get('stripes')) ? query.get('stripes') : null,
  ballColours: BALL_COLOUR_CHOICES.includes(query.get('ballcolours')) ? query.get('ballcolours') : null,
};
/** The ball look choices in use now (items 52 and 55), by name. */
const ballChoices = () => ({ solids: forced.solids || settings.solids, stripes: forced.stripes || settings.stripes, ballColours: forced.ballColours || settings.ballColours,
  ballWear: settings.ballWear });   // item 79 (the test switch ?wear= is read by the view itself and wins over this)
/**
 * Items 52 and 55: this player's look for the balls, as the view takes it: the two looks, and the seven colours of
 * the chosen colour set from data/ball-colours.json (null: the normal colours, also while that file is not loaded).
 * @returns {import('./view/textures.js').BallLook}
 */
function ballLook() {
  const c = ballChoices(), set = c.ballColours !== 'normal' && ballSets && ballSets[c.ballColours];
  return { solids: c.solids, stripes: c.stripes, colours: Array.isArray(set) && set.length === 7 ? set : null, wear: c.ballWear };
}
/** data/ball-colours.json, once loaded (item 55). */
let ballSets = null;
/** The picture settings in use now. */
const look = () => ({ quality: forced.quality || settings.quality, felt: forced.felt || settings.felt, table: forced.tableLook || settings.tableLook,
  cue: forced.cueStick || settings.cueStick, balls: ballLook() });

initAudio({ volume: settings.volume, muted: settings.muted, forcedMute: query.get('mute') === '1' });

// the version number and date: on the title (two lines), and in the foot of the lobby, the computer panel and the settings
$('stamp').textContent = 'Version ' + PLAYTEST + '\n' + PLAYTEST_DATE;
for (const el of document.querySelectorAll('.verline')) el.textContent = 'Version ' + PLAYTEST + ' · ' + PLAYTEST_DATE;

const muteBtn = $('muteBtn');
/** The title's sound plate: "Sound: on" or "Sound: off", and a second small line when the address mutes. */
function showMute() {
  const forcedOff = isForcedMute(), off = forcedOff || isMuted();
  $('muteWord').textContent = off ? 'OFF' : 'ON';   // Jon, 2026-12-03: capitals
  $('muteWhy').hidden = !forcedOff;
  muteBtn.classList.toggle('off', off);
  muteBtn.setAttribute('aria-pressed', String(!off));
  muteBtn.disabled = forcedOff;
}
bindPageButton(muteBtn, () => { changeSetting('muted', !settings.muted); settingsScreen.draw(); });
showMute();
// Item 111: the title's music plate, "Menu Music: on" or "Menu Music: off" (Jon, 2026-12-03: capital M)
const musicBtn = $('musicBtn');
function showMusic() {
  $('musicWord').textContent = settings.music ? 'ON' : 'OFF';   // Jon, 2026-12-03: capitals
  musicBtn.classList.toggle('off', !settings.music);
  musicBtn.setAttribute('aria-pressed', String(settings.music));
}
bindPageButton(musicBtn, () => { changeSetting('music', !settings.music); settingsScreen.draw(); });
showMusic();

/** @type {ReturnType<typeof startTitleScene>|null} */
let titleScene = null;
/** @type {ReturnType<typeof createOnline>|null} */
let online = null;
/** The table while it is open (practice, the local match or online). */
let liveTable = null;
/**
 * Item 62: the practice table's ball size, chosen on the settings screen while the practice table is open. Kept while
 * this page is open (the next practice table starts with it), not saved.
 */
const BALL_CHOICES = ['normal', 'small', 'tiny', 'big', 'huge'];   // item 66: big and huge
let practiceBalls = 'normal';
/** Item 65: the practice table's size, chosen the same way (kept while this page is open, not saved). '' : the default. */
const TABLE_CHOICES = ['7', '8', '9', '12'];
let practiceTable = '';

/**
 * Item 166: a new table look or cue stick is painted just after the panel has shown the choice (painting one takes a
 * moment), so the click answers at once; quick clicks paint only the last choice.
 */
const looksSoon = { table: /** @type {string|null} */ (null), cue: /** @type {string|null} */ (null), waiting: false };
function paintLooksSoon() {
  if (looksSoon.waiting) return;
  looksSoon.waiting = true;
  const paint = () => {
    looksSoon.waiting = false;
    const t = looksSoon.table, c = looksSoon.cue;
    looksSoon.table = looksSoon.cue = null;
    if (t) { if (titleScene) titleScene.setTableLook(t); if (liveTable) liveTable.setTableLook(t); }
    if (c && liveTable) liveTable.setCueLook(c);
  };
  // after the next picture; a hidden tab has no pictures, so a timer stands in
  if (document.hidden) setTimeout(paint, 0); else requestAnimationFrame(() => setTimeout(paint, 0));
}
/**
 * A choice changed (on the settings screen, the title's sound button or the F key): apply it at once and save it.
 * Saving keeps the kept online match as it is in the save now (saveChoices), so another copy of the game on this
 * PC cannot lose it.
 * @param {string} name
 * @param {any} value
 */
function changeSetting(name, value) {
  if (name === 'volume') { settings.volume = Math.max(0, Math.min(1, Number(value) || 0)); setVolume(settings.volume); }
  else if (name === 'muted') { settings.muted = !!value; setMuted(settings.muted); showMute(); }
  else if (name === 'music') { settings.music = !!value; showMusic(); if (!settings.music) menuMusic(false, undefined, true); else if (atTitle) titleMusic(); }   // item 111
  else if (name === 'aimSpeed') { settings.aimSpeed = value; if (input) input.setAimSpeed(value); }
  else if (name === 'powerPull') { settings.powerPull = value; if (input) input.setPowerPull(value); }   // item 102
  else if (name === 'fineAim') { settings.fineAim = !!value; if (input) input.setFineAim(settings.fineAim); showFineNote(); }
  else if (name === 'quality' && QUALITY_CHOICES.includes(value)) {
    settings.quality = value; forced.quality = null;
    if (titleScene) titleScene.setQuality(value);
    if (liveTable) liveTable.setQuality(value);
  } else if (name === 'felt' && FELT_CHOICES.includes(value)) {
    settings.felt = value; forced.felt = null;
    if (titleScene) titleScene.setFelt(value);
    if (liveTable) liveTable.setFelt(value);
  } else if (name === 'tableLook' && TABLE_LOOK_CHOICES.includes(value)) {
    // item 166: this player's table look, at once (never sent)
    settings.tableLook = value; forced.tableLook = null;
    looksSoon.table = value; paintLooksSoon();
  } else if (name === 'cueStick' && CUE_STICK_CHOICES.includes(value)) {
    // item 166: this player's cue stick, drawn on their own shots (the title's computer players keep today's)
    settings.cueStick = value; forced.cueStick = null;
    looksSoon.cue = value; paintLooksSoon();
  } else if ((name === 'solids' && SOLIDS_CHOICES.includes(value)) || (name === 'stripes' && STRIPES_CHOICES.includes(value))
    || (name === 'ballColours' && BALL_COLOUR_CHOICES.includes(value)) || (name === 'ballWear' && BALL_WEAR_CHOICES.includes(value))) {
    // items 52, 55 and 79: this player's own look for the balls, at once (never sent)
    settings[name] = value; if (name in forced) forced[name] = null;
    if (liveTable) liveTable.setBallLook(ballLook());
    if (titleScene) titleScene.setBallLook(ballLook());
  } else if (name === 'practiceBalls' && BALL_CHOICES.includes(value)) {
    // item 62: the practice table only, racked again at once at the new size; not a saved setting
    if (liveTable && liveTable.isPractice() && liveTable.running()) { practiceBalls = value; liveTable.setBallSize(value); }
    return;
  } else if (name === 'practiceTable' && TABLE_CHOICES.includes(value)) {
    // item 65: the same for the practice table's size
    if (liveTable && liveTable.isPractice() && liveTable.running() && liveTable.setTableSize(value)) practiceTable = value;
    return;
  } else if (name === 'practiceRack' && PRACTICE_RACK_CHOICES.includes(Number(value))) {
    // item 75: the balls on the practice table (15, or the 4 player game's 29), racked again at once. Like the practice
    // table's size and ball size it lasts while the page is open and is not saved (Jon, 2026-11-29).
    const n = Number(value);
    if (liveTable && liveTable.isPractice() && liveTable.running() && liveTable.setRackCount(n)) settings.practiceRack = n;
    return;
  } else return;
  saveChoices(settings);
}
/** The small "Fine aim on" line at the table. */
function showFineNote() { $('fineNote').hidden = !settings.fineAim; }
showFineNote();

const settingsScreen = createSettingsScreen({
  ui: {
    layer: $('settingsLayer'), volSlider: $('volSlider'), volVal: $('volVal'), soundChoice: $('soundChoice'), soundNote: $('soundNote'), musicChoice: $('musicChoice'),
    aimSlider: $('aimSlider'), aimVal: $('aimVal'), aimTick: $('aimTick'), powerSlider: $('powerSlider'), powerVal: $('powerVal'), fineChoice: $('fineChoice'), qualityChoice: $('qualityChoice'), feltChoice: $('feltChoice'),
    tableLookChoice: $('tableLookChoice'), cueChoice: $('cueChoice'), lookPreview: $('lookPreview'),   // item 166
    lookNote: $('lookNote'), doneBtn: $('settingsDone'),
    solidsChoice: $('solidsChoice'), stripesChoice: $('stripesChoice'), coloursChoice: $('coloursChoice'), wearChoice: $('wearChoice'), coloursPreview: $('coloursPreview'),   // items 52 and 55, and the color preview
    practicePart: [$('tableCard'), $('tableChoice'), $('ballsCard'), $('ballsChoice'), $('rackCard'), $('rackChoice')], ballsChoice: $('ballsChoice'),
    tableChoice: $('tableChoice'),   // item 65
    rackChoice: $('rackChoice'),     // item 75
    tabs: $('settingsTabs'), panes: [...document.querySelectorAll('#settingsPanel .spane')],   // item 69: the sections as tabs
  },
  get: () => ({ volume: settings.volume, muted: settings.muted, music: settings.music, forcedMute: isForcedMute(), aimSpeed: settings.aimSpeed, fineAim: settings.fineAim, powerPull: settings.powerPull,
    ...look(), ...ballChoices(), lookFromAddress: !!(forced.quality || forced.felt || forced.tableLook || forced.cueStick),
    // item 62: the "Practice table" part shows only while the practice table is open
    practiceOpen: !!(liveTable && liveTable.isPractice() && liveTable.running()), practiceBalls: liveTable && liveTable.isPractice() ? liveTable.ballSize() : practiceBalls,
    practiceTable: liveTable && liveTable.isPractice() ? liveTable.tableSize() : practiceTable,
    practiceRack: liveTable && liveTable.isPractice() ? liveTable.rackCount() : settings.practiceRack }),
  set: changeSetting,
  // while the panel is open over the table, the table takes no clicks or keys (an online match goes on regardless)
  onOpenChange: open => { if (input) input.setPaused(open); },
});
bindPageButton($('settingsBtn'), () => settingsScreen.open());
bindPageButton($('hudSettingsBtn'), () => settingsScreen.open());

// Full screen (item 39): on one screen the cursor cannot slide off the game while setting power.
const fullBtn = $('fullBtn');
// item 69: the words sit in the button's label, beside its icon
const fullLabel = fullBtn.querySelector('.lab') || fullBtn;
const showFull = () => { fullLabel.textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; };
if (!document.documentElement.requestFullscreen) fullBtn.hidden = true;
bindPageButton(fullBtn, () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else { const p = document.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => {}); }
});
document.addEventListener('fullscreenchange', showFull);
showFull();

// Debug helpers hang off this one object and nowhere else.
window.GAME = {
  name: GAME_NAME,
  playtest: PLAYTEST,
  date: PLAYTEST_DATE,
  debug: {
    audio: audioState,
    /** The saved settings (what this copy of the game would save; ?quality= and ?felt= are not in here). */
    settings: () => ({ ...settings }),
    /** The picture settings in use now, and which of them the address set for this run. */
    look: () => ({ ...look(), forced: { ...forced } }),
    scene: () => (titleScene ? titleScene.info() : null),
    /** The title's game of two computers (titleDemo.js): its moment, the game, shots, games, timings. null with ?demo=0 or at a table. */
    title: () => (titleScene && titleScene.demo ? titleScene.demo() : null),
    /** Item 115: the loading picture (boot.js): drawn in a 'worker' or on the 'page', and how evenly its pictures came. */
    boot: () => JSON.parse(document.documentElement.dataset.bootStats || 'null'),
    /** The settings screen: open, close, and what it shows. */
    settingsScreen: { open: () => settingsScreen.open(), close: () => settingsScreen.close(), isOpen: () => settingsScreen.isOpen(), shown: () => settingsScreen.shown() },
    /** The turning rates the input layer uses now (null until the table has been opened once). */
    aimRates: () => (input ? input.aimRates() : null),
    /** Item 53: the click state at the cue: 'idle', 'power', 'aiming', or the input mode when not at the cue (null before the table). */
    cueState: () => (input ? input.cueState() : null),
  },
};

/** Item 111: the menu music's numbers (data/audio.json music), fetched once for the title screen. */
let musicCfg = null;
let atTitle = false;   // false from the moment a table starts opening, so a late fetch cannot start the music there
function titleMusic() {
  atTitle = true;
  if (!musicCfg) musicCfg = fetch(new URL('./data/audio.json', import.meta.url)).then(r => r.json()).then(a => a.music);
  musicCfg.then(m => { if (m && atTitle && settings.music) menuMusic(true, m); }).catch(e => console.error('music', e));
}

function showTitle() {
  liveTable = null;
  titleMusic();   // item 111: fades in (from the first click on a fresh page) and loops
  if (settingsScreen.isOpen()) settingsScreen.draw();   // the practice table's part goes away
  $('title').hidden = false; $('stamp').hidden = false; $('hud').hidden = true;
  $('game').hidden = true; $('scene').hidden = false;
  computerPanel.hide();   // item 26: the "Play the computer" panel closes too
  if (online) online.showTitlePanel();
  if (titleScene) return;
  // Jon, 2026-12-02: two computers play a game behind the title (titleDemo.js). Test switches: ?demo=0 the still
  // picture as before, ?demospeed=N everything N times faster, ?demoseed=N the same games every time.
  const canvas = /** @type {HTMLCanvasElement} */ ($('scene'));
  try {
    titleScene = query.get('demo') === '0' ? startTitleScene(canvas, look())
      : startTitleDemo(canvas, { ...look(), speed: Number(query.get('demospeed')) || 1, seed: Number(query.get('demoseed')) >>> 0,
        freeze: query.get('demofreeze') || '' });   // test only: time stops at that moment (titleDemo.js freezeNow)
  }
  catch (e) { $('note').textContent = 'The 3D picture could not start on this PC: ' + (e && e.message || e); }
}

/** The numbers the game runs on. Loaded once. */
let dataPromise = null;
function loadData() {
  if (!dataPromise) {
    const get = name => fetch(new URL('./data/' + name + '.json', import.meta.url)).then(r => { if (!r.ok) throw new Error(name + '.json: ' + r.status); return r.json(); });
    // data/ball-colours.json (item 55): the colour-blind ball colours; without it the balls keep their normal colours
    const sets = get('ball-colours').catch(e => { console.error(e); return null; });
    // item 78: the table's style and its pictures load before the table is first drawn (today's table if they cannot)
    dataPromise = Promise.all([get('table'), get('physics'), get('controls'), get('audio'), get('net'), get('tracks'), get('bot'), sets, preloadTableStyle()])
      .then(([table, physics, controls, audio, net, tracks, bot, colourSets]) => { ballSets = colourSets; return { table, physics, controls, audio, net, tracks, bot }; });
  }
  return dataPromise;
}

const gameCanvas = /** @type {HTMLCanvasElement} */ ($('game'));
let input = null;

/**
 * Opens the table: the practice table, an 8-ball match at this PC, or an online match.
 * @param {'practice'|'match'|'online'} [mode]
 * @param {Object} [link]   online only: what online.js gives the table
 * @param {{settings:Object, computers:number}} [vsCpu]   item 26, "Play the computer": the panel's choices (mode 'match')
 * @returns {Promise<Object>} the table
 */
function openPractice(mode, link, vsCpu) {
  // Item 132 (Jon, 2026-12-03: "why is there this tan texture on the felt?"): a second click on Practice (or Start, or
  // the online table opening) while the first table was still loading built a second table on the same canvas; the
  // two drawings mixed up the graphics card's pictures and the felt came out tan. While one table opens, another call
  // gets that same table, and so does a call while a table is open (it closes through showTitle first).
  if (liveTable && !opening) return Promise.resolve(liveTable);
  if (!opening) opening = openTableNow(mode, link, vsCpu).finally(() => { opening = null; });
  return opening;
}
/** @type {Promise<Object>|null} the table being opened (item 132) */
let opening = null;

/**
 * openPractice's work, once at a time.
 * @param {'practice'|'match'|'online'} [mode]
 * @param {Object} [link]
 * @param {{settings:Object, computers:number}} [vsCpu]
 * @returns {Promise<Object>} the table
 */
async function openTableNow(mode, link, vsCpu) {
  mode = mode === 'match' || mode === 'online' ? mode : 'practice';
  $('note').textContent = '';
  try {
    const [{ table, physics, controls, audio, tracks, bot }, practice] = await Promise.all([loadData(), import('./practice.js')]);
    loadSounds(audio);   // starts loading the recordings; a muted test run skips this
    atTitle = false; menuMusic(false);    // item 111: the menu music fades to silence
    if (titleScene) { titleScene.stop(); titleScene = null; }
    $('title').hidden = true; $('stamp').hidden = true; $('scene').hidden = true;
    $('game').hidden = false; $('hud').hidden = false;
    if (!input) {
      input = createInput(gameCanvas, controls);
      input.bindButton($('viewBtn'), 'switchView');
      input.bindButton($('aimHelpBtn'), 'aimHelp');
      input.bindButton($('nudgeBtn'), 'nudgeSetting');
      input.bindButton($('rackBtn'), 'rack');
      input.bindButton($('exitBtn'), 'exit');
      input.bindButton($('overTitleBtn'), 'exit');
      input.bindButton($('rematchBtn'), 'rematch');
      input.bindSpinPad($('spinPad'));
      input.bindSpinBox($('spinBox'));   // item 54: the cursor on the picture opens it
      input.bindElevation(/** @type {HTMLInputElement} */ ($('elevSlider')));
      input.bindSpinReset($('spinReset'));   // back to the centre of the ball and the lowest cue angle
      input.setAimSpeed(settings.aimSpeed);
      input.setPowerPull(settings.powerPull);   // item 102
      input.setFineAim(settings.fineAim);
      input.onFineAim(on => { changeSetting('fineAim', on); settingsScreen.draw(); });   // the F key at the table
    }
    input.setPaused(settingsScreen.isOpen());
    const opened = practice.startPractice({
      canvas: gameCanvas, data: { table, physics }, controls, tracks, input, look: look(),
      ballSize: mode === 'practice' ? practiceBalls : 'normal',   // item 62: the practice table's ball size (online: the lobby setting; ?balls= for tests)
      tableSize: mode === 'practice' ? practiceTable : '',        // item 65: the practice table's size ('' : the default; ?size= for tests)
      practiceRack: mode === 'practice' ? settings.practiceRack : 15,   // item 75: 15 or 29 balls on the practice table (kept while the page is open)
      mode, online: link, bot, vsCpu: mode === 'match' && vsCpu ? vsCpu : undefined,
      // the local match: ?rules=bar|tournament (item 84), ?nudge=1, ?offtable=stay (online: the lobby settings; "Play the
      // computer": its panel). Without ?rules= the old test addresses ?foul=line and ?nohit=foul still work (the rules then
      // play by those two old settings, as before item 84).
      rules: vsCpu ? vsCpu.settings.rules : ['bar', 'tournament'].includes(query.get('rules')) ? query.get('rules') : '',
      foulRule: query.get('foul') === 'line' ? 'behindLine' : 'anywhere',
      noHitFoul: query.get('nohit') === 'foul',   // the cue ball hitting nothing is a foul
      nudge: vsCpu ? vsCpu.settings.nudge === true : query.get('nudge') === '1',           // the nudge (practice: its button)
      ballsBack: vsCpu ? vsCpu.settings.ballsBack !== false : query.get('offtable') !== 'stay',   // balls shot off the table go back on (item 46)
      // item 42 stage 1, a hidden test mode: ?match=1&players=2|3|4&size=12 is the big table for 2 to 4 players at this PC
      // (3 or 4 players use the 12-foot table unless ?size= names another, item 75); ?practice=1&players=3|4 racks the
      // bigger kite to practise on
      players: ['3', '4'].includes(query.get('players')) ? Number(query.get('players')) : 2,
      hud: { matchBar: $('matchBar'), matchMsg: $('matchMsg'), nudgeNote: $('nudgeNote'), overPanel: $('overPanel'), overText: $('overText'), overWhy: $('overWhy'),
        overWait: $('overWait'), rematchBtn: $('rematchBtn'),
        who: [$('who0'), $('who1'), $('who2'), $('who3')], grp: [$('grp0'), $('grp1'), $('grp2'), $('grp3')], sunk: [$('sunk0'), $('sunk1'), $('sunk2'), $('sunk3')], rackBtn: $('rackBtn'),
        hint: $('hint'), power: $('power'), powerFill: $('powerFill'), aimHelpBtn: $('aimHelpBtn'), viewBtn: $('viewBtn'), nudgeBtn: $('nudgeBtn'),
        spinBox: $('spinBox'), spinPad: $('spinPad'), spinDot: $('spinDot'), elevText: $('elevText'), elevSlider: /** @type {HTMLInputElement} */ ($('elevSlider')) },
      onExit: () => { if (online) online.tableClosed(); showTitle(); },
    });
    liveTable = opened;
    if (settingsScreen.isOpen()) settingsScreen.draw();
    return opened;
  } catch (e) {
    console.error(e);
    showTitle();
    $('note').textContent = 'The table could not start: ' + (e && e.message || e);
    throw e;
  }
}
bindPageButton($('practiceBtn'), () => { openPractice('practice').catch(() => {}); });
// Item 26: "Play the computer": its panel (like the lobby, without a join code), then a match at this PC
const computerPanel = createComputerPanel({
  ui: { panel: $('cpuPanel'), titlePanel: $('titlePanel'), playersBox: $('cpuPlayers'), seats: [$('cpuSeat0'), $('cpuSeat1'), $('cpuSeat2'), $('cpuSeat3')],
    cards: $('cpuCards'),   // item 69: the setting cards are built in here (ids cpuSize, cpuAim, ...)
    countBox: $('cpuCount'), countText: $('cpuCountText'), note: $('cpuNote'), startBtn: $('cpuStartBtn'), backBtn: $('cpuBackBtn') },
  onStart: choice => { openPractice('match', undefined, choice).catch(() => {}); },
  onBack: () => showTitle(),
});
bindPageButton($('cpuBtn'), () => { $('note').textContent = ''; computerPanel.show(); });
window.GAME.debug.computer = computerPanel.debug;
// The title button "Play 8-ball: two players, this PC" was taken out on Jon's word (2026-11-29). The mode itself
// stays for the checks and for test runs: ?match=1 (and ?match=1&players=4, on the 12-foot table unless ?size= says).

// Online play. ?fakeVersion= is test-only: it pretends this copy is another play-test version. ?tab= is test-only too.
online = createOnline({
  version: query.get('fakeVersion') || PLAYTEST,
  loadTiming: () => loadData().then(d => d.net),
  ui: {
    titlePanel: $('titlePanel'), titleButtons: $('titleButtons'), note: $('note'),
    hostBtn: $('hostBtn'), joinBtn: $('joinBtn'), resumeBtn: $('resumeBtn'),
    joinBox: $('joinBox'), codeBox: $('codeBox'), codeTray: $('codeTray'), joinGoBtn: $('joinGoBtn'), joinBackBtn: $('joinBackBtn'),
    lobby: $('lobby'), lobbyCode: $('lobbyCode'), lobbyHost: $('lobbyHost'), lobbyFriend: $('lobbyFriend'), lobbyP3: $('lobbyP3'), lobbyP4: $('lobbyP4'), playersBox: $('playersBox'),
    cards: $('lobbyCards'),   // item 69: the setting cards are built in here (ids setSize, setAim, ...)
    copyBtn: $('copyBtn'), lobbyHint: $('lobbyHint'), seatCount: $('seatCount'),
    lobbyNote: $('lobbyNote'), lobbyStatus: $('lobbyStatus'), startBtn: $('startBtn'), leaveBtn: $('leaveBtn'),
  },
  openTable: link => openPractice('online', link),
  showTitle,
  saveMatch: m => { settings.online = m; saveSettings(settings); },
  savedMatch: () => loadSettings().online,
  tabKey: query.get('tab') || '',   // test only: several copies of the game in one browser tab (iframes) each keep their own player id
});
window.GAME.debug.online = online.debug;

showTitle();
// note 3: the loading screen (index.html #boot) stays until the title's 3D picture has drawn, or a table has opened
// (shown at least 1 s so it never just flickers; at most 20 s), then fades: the 8-ball and "Loading" go, the black lifts
(function bootFade() {
  const boot = $('boot'), t0 = performance.now();
  if (!boot) return;
  const ready = () => (titleScene && titleScene.info().frames > 1) || liveTable || $('note').textContent;
  const wait = () => {
    const t = performance.now() - t0;
    if (t < 20000 && (t < 1000 || !ready())) { requestAnimationFrame(wait); return; }
    boot.classList.add('out');
    setTimeout(() => { boot.classList.add('lift'); setTimeout(() => boot.remove(), 1500); }, 500);
  };
  requestAnimationFrame(wait);
})();
if (query.get('practice') === '1') openPractice('practice').catch(() => {});   // straight to the table, for test runs
else if (query.get('match') === '1') openPractice('match').catch(() => {});
if (query.get('settings') === '1') settingsScreen.open();   // test only: open the settings screen at start
