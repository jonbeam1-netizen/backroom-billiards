// The settings screen: a felt panel over the title or the table. It shows this player's choices and passes every
// change on to main.js at once (main.js applies it and saves it). Nothing here is sent to the other player.
// All mouse and keyboard handling goes through input/input.js.
import { bindPageButton, bindSlider, bindPageKey, bindHover } from './input/input.js';
import { AIM_SPEED_MIN, AIM_SPEED_MAX } from './save.js';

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
 * @property {boolean} forcedMute   ?mute=1: sound is off for this run whatever the switch says
 * @property {number} aimSpeed
 * @property {boolean} fineAim
 * @property {string} quality       in use now (the address may have set it for this run)
 * @property {string} felt
 * @property {string} miniSize     the small view from above while the balls roll (item 45)
 * @property {boolean} lookFromAddress   quality or felt was set by the address for this run
 * @property {boolean} [practiceOpen]   item 62: the practice table is open (its part of the panel shows)
 * @property {string} [practiceBalls]   item 62: the practice table's ball size: 'normal', 'small', 'tiny', 'big' or 'huge' (item 66)
 * @property {string} [practiceTable]   item 65: the practice table's size: '7', '8', '9' or '12'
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
  bindPageButton(ui.soundBtn, () => { o.set('muted', !o.get().muted); draw(); });
  bindPageButton(ui.fineBtn, () => { o.set('fineAim', !o.get().fineAim); draw(); });
  for (const b of ui.qualityChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('quality', b.dataset.v); draw(); });
  for (const b of ui.feltChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('felt', b.dataset.v); draw(); });
  for (const b of ui.miniChoice.querySelectorAll('button')) bindPageButton(b, () => { o.set('miniSize', b.dataset.v); draw(); });
  // items 52 and 55: the balls' look and colours (this player's own)
  /** The choice groups that work the same way: [element, setting name, what the panel shows]. */
  const groups = [[ui.solidsChoice, 'solids'], [ui.stripesChoice, 'stripes'], [ui.coloursChoice, 'ballColours']].filter(g => g[0]);
  for (const [box, name] of groups) for (const b of box.querySelectorAll('button')) bindPageButton(b, () => { o.set(name, b.dataset.v); draw(); });
  // the balls of a color set, shown by the row while the cursor (or the keyboard focus) is on its plate
  const prev = ui.coloursPreview, prevImg = prev ? /** @type {HTMLImageElement} */ (prev.querySelector('img')) : null;
  /** Puts the preview strip just above the Ball colors row (below it when there is no room above), centred on the row. */
  function placePreview() {
    if (!prev || prev.hidden) return;
    const r = ui.coloursChoice.getBoundingClientRect(), w = prev.offsetWidth, h = prev.offsetHeight;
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
  bindPageButton(ui.doneBtn, () => close());
  bindPageKey('Escape', () => { if (!open) return false; close(); });

  /** Shows the current choices on the panel. */
  function draw() {
    const s = o.get();
    if (document.activeElement !== vol) vol.value = String(Math.round(s.volume * 100));
    ui.volVal.textContent = Math.round(s.volume * 100) + '%';
    ui.soundBtn.textContent = s.forcedMute ? 'Off' : (s.muted ? 'Off' : 'On');
    ui.soundBtn.setAttribute('aria-pressed', String(!s.muted && !s.forcedMute));
    /** @type {HTMLButtonElement} */ (ui.soundBtn).disabled = s.forcedMute;
    ui.soundNote.hidden = !s.forcedMute;
    if (document.activeElement !== aimS) aimS.value = String(aimSpeedToSlider(s.aimSpeed));
    ui.aimVal.textContent = s.aimSpeed.toFixed(2) + 'x';
    ui.fineBtn.textContent = s.fineAim ? 'On' : 'Off';
    ui.fineBtn.setAttribute('aria-pressed', String(s.fineAim));
    for (const b of ui.qualityChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.quality));
    for (const b of ui.feltChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.felt));
    for (const b of ui.miniChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.miniSize));
    ui.lookNote.hidden = !s.lookFromAddress;
    if (ui.practicePart) for (const el of ui.practicePart) if (el) el.hidden = !s.practiceOpen;
    if (ui.ballsChoice) for (const b of ui.ballsChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.practiceBalls));
    if (ui.tableChoice) for (const b of ui.tableChoice.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s.practiceTable));
    for (const [box, name] of groups) for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === s[name]));
    showScroll();
  }
  /** The rows scroll inside the panel when the window is too low for them all: a soft edge under them says so. */
  function showScroll() {
    if (ui.grid) ui.grid.classList.toggle('scrolls', ui.grid.scrollHeight > ui.grid.clientHeight + 1 && ui.grid.scrollTop + ui.grid.clientHeight < ui.grid.scrollHeight - 1);
  }
  if (ui.grid) { ui.grid.addEventListener('scroll', showScroll); window.addEventListener('resize', showScroll); }
  /** The value pressed in a choice group, for window.GAME.debug. @param {HTMLElement} box */
  const pressed = box => (box ? [...box.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(',') : '');
  function show() {
    if (open) { draw(); return; }
    open = true;
    draw();
    ui.layer.hidden = false;
    showScroll();   // (only now does the panel have a height)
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
      open, volume: ui.volVal.textContent, volumeSlider: Number(vol.value), sound: ui.soundBtn.textContent, soundDisabled: /** @type {HTMLButtonElement} */ (ui.soundBtn).disabled,
      soundNote: !ui.soundNote.hidden, aim: ui.aimVal.textContent, aimSlider: Number(aimS.value), fineAim: ui.fineBtn.textContent,
      quality: [...ui.qualityChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(','),
      felt: [...ui.feltChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(','),
      miniSize: [...ui.miniChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(','),
      lookNote: !ui.lookNote.hidden,
      practicePart: !!(ui.ballsChoice && !ui.ballsChoice.hidden),
      practiceBalls: ui.ballsChoice ? [...ui.ballsChoice.querySelectorAll('button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.v).join(',') : '',
      practiceTable: pressed(ui.tableChoice), solids: pressed(ui.solidsChoice), stripes: pressed(ui.stripesChoice), ballColours: pressed(ui.coloursChoice),
    }),
  };
}
