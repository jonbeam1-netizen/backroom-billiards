// The settings screen: a felt panel over the title or the table. It shows this player's choices and passes every
// change on to main.js at once (main.js applies it and saves it). Nothing here is sent to the other player.
// All mouse and keyboard handling goes through input/input.js.
import { bindPageButton, bindSlider, bindPageKey, bindHover } from './input/input.js';
import { AIM_SPEED_MIN, AIM_SPEED_MAX, POWER_PULL_MIN, POWER_PULL_MAX } from './save.js';
import { icon } from './menuCards.js';
import { drawLookPreview, lookSwatches } from './view/lookPreview.js';

// The aim sensitivity slider runs 0 to 100 on a curve (each step is the same share faster), so 1x sits near the
// middle and the slow end is as easy to set as the fast end.
const SPAN = AIM_SPEED_MAX / AIM_SPEED_MIN;
/** Slider position 0 to 100 -> sensitivity, rounded to 0.05. @param {number} t */
export function sliderToAimSpeed(t) {
  const v = AIM_SPEED_MIN * Math.pow(SPAN, Math.max(0, Math.min(100, t)) / 100);
  return Math.max(AIM_SPEED_MIN, Math.min(AIM_SPEED_MAX, Math.round(v * 20) / 20));
}
/** Sensitivity -> slider position 0 to 100. @param {number} v */
export function aimSpeedToSlider(v) {
  return Math.round(Math.log(Math.max(AIM_SPEED_MIN, Math.min(AIM_SPEED_MAX, v)) / AIM_SPEED_MIN) / Math.log(SPAN) * 100);
}

/**
 * @typedef {Object} ShownChoices   what the panel shows
 * @property {number} volume        0 to 1
 * @property {boolean} muted        the player's own sound switch
 * @property {boolean} [music]      item 111: the menu music on or off
 * @property {boolean} forcedMute   ?mute=1: sound is off for this run whatever the switch says
 * @property {number} aimSpeed
 * @property {boolean} fineAim
 * @property {number} [powerPull]   item 102: mouse travel for a full-power pull, pixels
 * @property {string} quality       in use now (the address may have set it for this run)
 * @property {string} felt
 * @property {string} [table]         item 166: the table look
 * @property {string} [cue]           item 166: this player's cue stick
 * @property {boolean} lookFromAddress   quality, felt, table look or cue stick was set by the address for this run
 * @property {boolean} [practiceOpen]   item 62: the practice table is open (its part of the panel shows)
 * @property {string} [practiceBalls]   item 62: the practice table's ball size: 'normal', 'small', 'tiny', 'big' or 'huge' (item 66)
 * @property {string} [practiceTable]   item 65: the practice table's size: '7', '8', '9' or '12'
 * @property {number} [practiceRack]    item 75: the balls on the practice table: 15 or 29
 * @property {string} [solids]          item 52: 'classic' or 'spots'
 * @property {string} [stripes]         item 52: 'classic' or 'checker'
 * @property {string} [ballColours]     item 55: 'normal', 'protan', 'deutan' or 'tritan'
 */

/**
 * @param {Object} o
 * @param {Object<string, HTMLElement>} o.ui            the panel's elements (see index.html)
 * @param {() => ShownChoices} o.get
 * @param {(name:string, value:any) => void} o.set     a choice was changed on the panel
 * @param {(open:boolean) => void} o.onOpenChange      the panel opened or closed
 */
export function createSettingsScreen(o) {
  const ui = o.ui;
  let open = false;

  const vol = /** @type {HTMLInputElement} */ (ui.volSlider);
  const aimS = /** @type {HTMLInputElement} */ (ui.aimSlider);
  bindSlider(vol, v => { o.set('volume', Math.max(0, Math.min(100, v)) / 100); draw(); });
  bindSlider(aimS, t => { o.set('aimSpeed', sliderToAimSpeed(t)); draw(); });
  // item 102: Power pull, the mouse travel for a full-power shot, in pixels (the slider holds the pixels itself)
  const powS = /** @type {HTMLInputElement|null} */ (ui.powerSlider || null);
  if (powS) bindSlider(powS, v => { o.set('powerPull', Math.max(POWER_PULL_MIN, Math.min(POWER_PULL_MAX, Math.round(v / 5) * 5))); draw(); });
  // item 69: Sound and Fine aim are two-choice switches ("on" / "off"); a click on a choice sets it
  for (const b of ui.soundChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('muted', b.dataset.v === 'off'); draw(); });
  for (const b of ui.fineChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('fineAim', b.dataset.v === 'on'); draw(); });
  // item 111: the menu music
  if (ui.musicChoice) for (const b of ui.musicChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('music', b.dataset.v === 'on'); draw(); });
  // the 1x mark under the aim slider, where 1x sits on it (the knob's half width at each end is not part of the track)
  if (ui.aimTick) ui.aimTick.style.left = 'calc(.8rem + (100% - 1.6rem) * ' + (aimSpeedToSlider(1) / 100) + ')';

  // item 69: the sections are tabs down the left; the practice table's tab works only while the practice table is open
  /** @type {string} the open section */
  let tab = 'sound';
  const tabs = ui.tabs ? [...ui.tabs.querySelectorAll('.tab')] : [];
  const panes = ui.panes || [];
  for (const t of tabs) bindPageButton(t, () => { if (!t.classList.contains('away')) { tab = t.dataset.tab; draw(); } });
  /** The words on a choice now pressed in a group. @param {HTMLElement} box */
  const word = box => { const b = box && box.querySelector('button[aria-pressed="true"]'); return b ? b.textContent.trim() : ''; };
  // the chosen choice's value ('on' or 'off'): the buttons show ON and OFF in capitals (Jon, 2026-12-03: "ON OFF")
  const value = box => { const b = box && box.querySelector('button[aria-pressed="true"]'); return b ? b.dataset.v : ''; };
  /** The tabs and the open section, and the line under each tab's name saying what is chosen in it. */
  function drawTabs(s) {
    if (!tabs.length) return;
    if (tab === 'practice' && !s.practiceOpen) tab = 'sound';
    const sums = {
      // item 168: picture quality and sound share one tab: "high · 80% · sound ON · music ON"
      sound: word(ui.qualityChoice) + ' · ' + Math.round(s.volume * 100) + '% · sound ' + word(ui.soundChoice) + (ui.musicChoice ? ' · music ' + word(ui.musicChoice) : ''),
      aiming: s.aimSpeed.toFixed(2) + 'x · fine aim ' + word(ui.fineChoice) + (s.powerPull ? ' · pull ' + s.powerPull + ' px' : ''),
      // item 166: "Blue Hour · Pinstripe", the felt only when it is not the table's own ("Classic table · Red felt · Classic cue")
      looks: ui.tableLookChoice ? (s.table === 'classic' ? 'Classic table' : word(ui.tableLookChoice)) + (s.felt && s.felt !== 'matching' ? ' · ' + word(ui.feltChoice) + ' felt' : '')
        + ' · ' + (s.cue === 'classic' ? 'Classic cue' : word(ui.cueChoice)) : '',
      // item 79: "normal colors · classic · old" (the wear only when it is not the default, light)
      balls: word(ui.coloursChoice) + ' colors · ' + (s.solids === 'classic' && s.stripes === 'classic' ? 'classic' : word(ui.solidsChoice) + ', ' + word(ui.stripesChoice))
        + (ui.wearChoice && s.ballWear && s.ballWear !== 'strong' ? ' · ' + word(ui.wearChoice) : ''),
      // item 75: "9-foot · normal balls · 15" (the last: the balls on the table)
      practice: s.practiceOpen ? word(ui.tableChoice) + ' · ' + word(ui.ballsChoice) + ' balls' + (ui.rackChoice && word(ui.rackChoice) ? ' · ' + word(ui.rackChoice) : '') : '',
    };
    for (const t of tabs) {
      const name = t.dataset.tab, on = name === tab, away = name === 'practice' && !s.practiceOpen;
      t.setAttribute('aria-selected', String(on));
      t.classList.toggle('away', away);
      if (away) t.setAttribute('aria-disabled', 'true'); else t.removeAttribute('aria-disabled');
      const sum = t.querySelector('.tsum');
      if (away) { if (!sum.querySelector('svg')) sum.replaceChildren(icon('i-lock'), 'only while you practice'); }
      else if (sum.textContent !== sums[name]) sum.textContent = sums[name];
    }
    for (const p of panes) p.classList.toggle('on', p.dataset.pane === tab);
  }
  /** The gold part of a slider's track, up to its knob. @param {HTMLInputElement} r */
  const fill = r => r.style.setProperty('--p', ((Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min)) * 100) + '%');
  for (const b of ui.qualityChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('quality', b.dataset.v); draw(); });
  for (const b of ui.feltChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('felt', b.dataset.v); draw(); });
  // item 166: the table look and the cue stick (this player's own, never sent)
  if (ui.tableLookChoice) for (const b of ui.tableLookChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('tableLook', b.dataset.v); draw(); });
  if (ui.cueChoice) for (const b of ui.cueChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('cueStick', b.dataset.v); draw(); });
  /** @type {Object|null} the looks' data (swatch colours), once loaded */
  let looksData = null;
  const hex6 = h => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
  const css = c => 'rgb(' + c.map(v => Math.round(Math.max(0, Math.min(255, v)))).join(',') + ')';
  /** The cloth colour of a felt name ([r, g, b]), from the data. */
  const clothRgb = name => { const f = looksData && looksData.felts && looksData.felts.list && looksData.felts.list[name]; return f && f.hex ? hex6(parseInt(f.hex.slice(1), 16)) : null; };
  /** Sets a round felt swatch's two colours from a cloth colour (lighter at its lamp-lit top, deeper below). */
  const feltSwatch = (el, rgb) => { if (!el || !rgb) return; el.style.setProperty('--c1', css(rgb.map(v => v * 1.9 + 18))); el.style.setProperty('--c2', css(rgb.map(v => v * 0.8))); };
  if (ui.tableLookChoice) lookSwatches().then(d => {
    looksData = d;
    const T = d && d.looks && d.looks.list, C = d && d.cues && d.cues.list;
    if (T) for (const b of ui.tableLookChoice.querySelectorAll('button')) {
      const t = T[b.dataset.v], sw = b.querySelector('.lsw'); if (!t || !sw) continue;
      const cloth = clothRgb(t.cloth) || [23, 100, 60];
      sw.style.setProperty('--cloth1', css(cloth.map(v => v * 1.9 + 18))); sw.style.setProperty('--cloth2', css(cloth.map(v => v * 0.8)));
      if (t.swatch && t.swatch.wood) sw.style.setProperty('--wood', css(t.swatch.wood));
      if (t.swatch && t.swatch.metal) sw.style.setProperty('--metal', css(t.swatch.metal));
    }
    if (C && ui.cueChoice) for (const b of ui.cueChoice.querySelectorAll('button')) {
      const c = C[b.dataset.v], sw = b.querySelector('.lsw'); if (!c || !c.swatch || !sw) continue;
      for (const k of ['forearm', 'ring', 'wrap', 'sleeve']) if (c.swatch[k]) sw.style.setProperty('--' + k, c.swatch[k]);
    }
    if (open) draw();
  }).catch(e => console.error('looks:', e));
  // the preview at the top of the tab: drawn when the tab shows and again when a choice or the window's size changes
  const prevCanvas = /** @type {HTMLCanvasElement|null} */ (ui.lookPreview || null);
  let prevKey = '', prevBusy = false, prevAgain = false, prevDrawn = 0;
  function drawPreview(s) {
    if (!prevCanvas || !open || tab !== 'looks') return;
    const r = prevCanvas.getBoundingClientRect(), key = s.table + '|' + s.felt + '|' + s.cue + '|' + Math.round(r.width) + 'x' + Math.round(r.height);
    if (key === prevKey) return;
    if (prevBusy) { prevAgain = true; return; }
    prevBusy = true; prevKey = key;
    drawLookPreview(prevCanvas, { table: s.table || 'classic', felt: s.felt || 'matching', cue: s.cue || 'classic' })
      .then(() => { prevDrawn++; }, e => console.error('look preview:', e))
      .finally(() => { prevBusy = false; if (prevAgain) { prevAgain = false; drawPreview(o.get()); } });
  }
  if (prevCanvas && typeof ResizeObserver === 'function') new ResizeObserver(() => { if (open && tab === 'looks') drawPreview(o.get()); }).observe(prevCanvas);
  // items 52 and 55: the balls' look and colours (this player's own)
  /** The choice groups that work the same way: [element, setting name, what the panel shows]. */
  const groups = [[ui.solidsChoice, 'solids'], [ui.stripesChoice, 'stripes'], [ui.coloursChoice, 'ballColours'], [ui.wearChoice, 'ballWear']].filter(g => g[0]);
  for (const [box, name] of groups) for (const b of box.querySelectorAll('button')) bindPageButton(b, () => { o.set(name, b.dataset.v); draw(); });
  // the balls of a color set, shown by the row while the cursor (or the keyboard focus) is on its plate
  const prev = ui.coloursPreview, prevImg = prev ? /** @type {HTMLImageElement} */ (prev.querySelector('img')) : null;
  /**
   * Puts the preview strip just above the Ball colors card (below it when there is no room above), centred on it.
   * (Item 69: above the whole card, so it does not cover the card's own name.)
   */
  function placePreview() {
    if (!prev || prev.hidden) return;
    const r = (ui.coloursChoice.closest('.card') || ui.coloursChoice).getBoundingClientRect(), w = prev.offsetWidth, h = prev.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const top = r.top - h - 8 >= 8 ? r.top - h - 8 : Math.min(window.innerHeight - h - 8, r.bottom + 8);
    prev.style.left = Math.round(left) + 'px'; prev.style.top = Math.round(top) + 'px';
  }
  function showPreview(v) {
    if (!prev || !prevImg || !open) return;
    prevImg.onload = placePreview;
    prevImg.src = new URL('./view/img/ball-colours-' + v + '.png', import.meta.url).href;
    prev.hidden = false; placePreview();
  }
  function hidePreview() { if (prev) prev.hidden = true; }
  if (prev && ui.coloursChoice) for (const b of ui.coloursChoice.querySelectorAll('button')) bindHover(b, () => showPreview(b.dataset.v), hidePreview);
  // item 62: the practice table's ball size (shown only while the practice table is open); item 65: its table size
  if (ui.ballsChoice) for (const b of ui.ballsChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('practiceBalls', b.dataset.v); draw(); });
  if (ui.tableChoice) for (const b of ui.tableChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('practiceTable', b.dataset.v); draw(); });
  // item 75: how many balls the practice table racks (15, or the 4 player game's 29)
  if (ui.rackChoice) for (const b of ui.rackChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('practiceRack', Number(b.dataset.v)); draw(); });
  bindPageButton(ui.doneBtn, () => close());
  bindPageKey('Escape', () => { if (!open) return false; close(); });

  /** Shows the current choices on the panel. */
  function draw() {
    const s = o.get();
    if (document.activeElement !== vol) vol.value = String(Math.round(s.volume * 100));
    ui.volVal.textContent = Math.round(s.volume * 100) + '%';
    // the sound switch shows off while the address mutes, whatever the player's own switch says, and cannot be used then
    const soundOn = !s.muted && !s.forcedMute;
    for (const b of ui.soundChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.v === 'on') === soundOn));
    /** @type {HTMLFieldSetElement} */ (ui.soundChoice).disabled = s.forcedMute;
    ui.soundNote.hidden = !s.forcedMute;
    if (ui.musicChoice) for (const b of ui.musicChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.v === 'on') === (s.music !== false)));
    if (document.activeElement !== aimS) aimS.value = String(aimSpeedToSlider(s.aimSpeed));
    ui.aimVal.textContent = s.aimSpeed.toFixed(2) + 'x';
    for (const b of ui.fineChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.v === 'on') === !!s.fineAim));
    if (powS && s.powerPull) { if (document.activeElement !== powS) powS.value = String(s.powerPull); if (ui.powerVal) ui.powerVal.textContent = s.powerPull + ' px'; }
    fill(vol); fill(aimS); if (powS) fill(powS);
    for (const b of ui.qualityChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.quality));
    for (const b of ui.feltChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.felt));
    if (ui.tableLookChoice) for (const b of ui.tableLookChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.table));
    if (ui.cueChoice) for (const b of ui.cueChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.cue));
    // Matching shows the chosen table look's own cloth
    if (looksData && looksData.looks && looksData.looks.list) {
      const t = looksData.looks.list[s.table] || looksData.looks.list.classic;
      feltSwatch(ui.feltChoice.querySelector('.sw.matching'), clothRgb((t && t.cloth) || 'green'));
    }
    ui.lookNote.hidden = !s.lookFromAddress;
    if (ui.practicePart) for (const el of ui.practicePart) if (el) el.hidden = !s.practiceOpen;
    if (ui.ballsChoice) for (const b of ui.ballsChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.practiceBalls));
    if (ui.tableChoice) for (const b of ui.tableChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.practiceTable));
    if (ui.rackChoice) for (const b of ui.rackChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === String(s.practiceRack)));
    for (const [box, name] of groups) for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s[name]));
    drawTabs(s);
    drawPreview(s);
  }
  /** The value pressed in a choice group, for window.GAME.debug. @param {HTMLElement} box */
  const pressed = box => (box ? [...box.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(',') : '');
  function show() {
    if (open) { draw(); return; }
    open = true;
    draw();
    ui.layer.hidden = false;
    document.body.classList.add('settings-open');
    o.onOpenChange(true);
  }
  function close() {
    if (!open) return;
    open = false;
    if (document.activeElement && ui.layer.contains(document.activeElement)) /** @type {HTMLElement} */ (document.activeElement).blur();
    hidePreview();
    ui.layer.hidden = true;
    document.body.classList.remove('settings-open');
    o.onOpenChange(false);
  }

  return {
    open: show, close, draw,
    isOpen: () => open,
    /** For window.GAME.debug: what the panel shows now. */
    shown: () => ({
      // item 69: sound and fineAim are the chosen choice of each switch ('on' or 'off')
      open, volume: ui.volVal.textContent, volumeSlider: Number(vol.value), sound: value(ui.soundChoice), soundDisabled: /** @type {HTMLFieldSetElement} */ (ui.soundChoice).disabled,
      soundNote: !ui.soundNote.hidden, aim: ui.aimVal.textContent, aimSlider: Number(aimS.value), power: ui.powerVal ? ui.powerVal.textContent : '', powerSlider: powS ? Number(powS.value) : -1, fineAim: value(ui.fineChoice), tab,
      quality: [...ui.qualityChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(','),
      felt: [...ui.feltChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(','),
      tableLook: pressed(ui.tableLookChoice), cueStick: pressed(ui.cueChoice), previewsDrawn: prevDrawn,   // item 166
      lookNote: !ui.lookNote.hidden,
      practicePart: !!(ui.ballsChoice && !ui.ballsChoice.hidden),
      practiceBalls: ui.ballsChoice ? [...ui.ballsChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(',') : '',
      practiceTable: pressed(ui.tableChoice), practiceRack: pressed(ui.rackChoice), solids: pressed(ui.solidsChoice), stripes: pressed(ui.stripesChoice), ballColours: pressed(ui.coloursChoice),
      ballWear: pressed(ui.wearChoice),   // item 79
      sums: Object.fromEntries(tabs.map(t => [t.dataset.tab, t.querySelector('.tsum').textContent])),
    }),
  };
}
