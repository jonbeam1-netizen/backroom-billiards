// "Play the computer" (HANDOFF item 26): a panel like the online lobby, without a join code. You pick the same match
// settings as the host does in the lobby and, on the 12-foot table, how many computer players (1 to 3); Start opens the
// table at this PC (practice.js, a local match with computer players). No network is used. The choices are kept while
// the page is open (not saved).
import { SETTING_CHOICES, defaultSettings, cleanSettings } from './net/protocol.js';
import { LABEL } from './online.js';
import { bindPageButton } from './input/input.js';

/** The table size that takes up to three computer players. */
const BIG = '12';

/**
 * @param {Object} o
 * @param {Object<string, HTMLElement>} o.ui   the panel's elements (see main.js)
 * @param {(choice:{settings:Object, computers:number}) => void} o.onStart
 * @param {() => void} o.onBack
 */
export function createComputerPanel(o) {
  const ui = o.ui;
  let settings = defaultSettings();
  let computers = 1;           // on the 12-foot table: 1 to 3
  const buttons = { aimHelp: ui.setAim, foulRule: ui.setFoul, size: ui.setSize, allowTop: ui.setTop, noHitFoul: ui.setNoHit, nudge: ui.setNudge, ballsBack: ui.setBack, ballSize: ui.setBalls };
  for (const name of Object.keys(buttons)) bindPageButton(buttons[name], () => cycle(name));
  bindPageButton(ui.countBtn, () => { computers = computers % 3 + 1; draw(); });
  bindPageButton(ui.startBtn, () => start());
  bindPageButton(ui.backBtn, () => { hide(); o.onBack(); });

  function cycle(name) {
    const list = SETTING_CHOICES[name], i = list.indexOf(settings[name]);
    settings = cleanSettings({ ...settings, [name]: list[(i + 1) % list.length] });
    draw();
  }
  /** How many computer players the game will have now (always 1 on the 7, 8 and 9-foot tables). */
  const count = () => (settings.size === BIG ? computers : 1);
  function draw() {
    for (const name of Object.keys(buttons)) buttons[name].textContent = LABEL[name](settings[name]);
    const big = settings.size === BIG, n = count();
    ui.countBtn.hidden = !big;
    ui.countBtn.textContent = 'Computer players: ' + n;
    ui.seats.forEach((el, i) => {
      if (!el || i === 0) return;
      el.hidden = i > n;
      el.textContent = n > 1 ? 'Computer ' + i : 'Computer';
    });
    ui.playersBox.classList.toggle('four', big && n > 1);
    ui.panel.classList.toggle('big', big);
    ui.note.textContent = 'Click a setting to change it.';
  }
  function show() {
    ui.titlePanel.hidden = true;
    ui.panel.hidden = false;
    draw();
  }
  function hide() { ui.panel.hidden = true; }
  function start() {
    if (ui.panel.hidden) return;
    o.onStart({ settings: { ...settings }, computers: count() });
  }
  return {
    show, hide,
    // test only (window.GAME.debug.computer)
    debug: {
      open: () => show(),
      set(name, value) {
        if (name === 'computers') { computers = Math.max(1, Math.min(3, value | 0)); draw(); return count(); }
        if (!(name in SETTING_CHOICES)) return false;
        settings = cleanSettings({ ...settings, [name]: value }); draw(); return { ...settings };
      },
      start: () => start(),
      shown: () => ({ open: !ui.panel.hidden, settings: { ...settings }, computers: count(), seats: ui.seats.filter(el => el && !el.hidden).map(el => el.textContent),
        plates: Object.keys(buttons).map(n => buttons[n].textContent).concat(ui.countBtn.hidden ? [] : [ui.countBtn.textContent]) }),
    },
  };
}
