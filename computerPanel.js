// "Play the computer" (HANDOFF item 26): a panel like the online lobby, without a join code. You pick the same match
// settings as the host does in the lobby and, on the 12-foot table, how many computer players (1 to 3); Start opens the
// table at this PC (practice.js, a local match with computer players). No network is used. The choices are kept while
// the page is open (not saved).
// Item 69: the settings are cards with every choice visible (menuCards.js); the number of computer players is a card
// too, with 2 and 3 locked off the 12-foot table.
import { SETTING_CHOICES, defaultSettings, cleanSettings } from './net/protocol.js';
import { LABEL } from './online.js';
import { bindPageButton } from './input/input.js';
import { buildSettingCards, icon } from './menuCards.js';

/** The table size that takes up to three computer players. */
const BIG = '12';

/** The panel's own words, easy to find and change (Jon has not confirmed them yet). */
const WORDS = {
  status: 'Click a choice to change it. Start when you are ready.',
  count: n => 'you and ' + n + (n > 1 ? ' computers' : ' computer'),
  you: 'You', youSub: 'at this PC',
  cpu: (i, n) => (n > 1 ? 'Computer ' + i : 'Computer'), cpuSub: 'plays on this PC',
  seat: i => 'Seat ' + i, empty: 'empty', locked: '12-foot table only',
  countLocked: '2 or 3 only on the 12-foot table', countOpen: '1 to 3 on the 12-foot table',
};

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
  const cards = buildSettingCards(ui.cards, 'cpu', (name, value) => {
    settings = cleanSettings({ ...settings, [name]: value });
    draw();
  });
  const countTiles = [...ui.countBox.querySelectorAll('button')];
  for (const b of countTiles) bindPageButton(b, () => { if (settings.size === BIG) { computers = Number(b.dataset.v); draw(); } });
  bindPageButton(ui.startBtn, () => start());
  bindPageButton(ui.backBtn, () => { hide(); o.onBack(); });

  /** How many computer players the game will have now (always 1 on the 7, 8 and 9-foot tables). */
  const count = () => (settings.size === BIG ? computers : 1);
  /** One seat on the left: who sits there (or why nobody does). */
  function drawSeat(el, name, sub, kind) {
    el.querySelector('.sname').textContent = name;
    el.querySelector('.ssub').textContent = sub;
    el.classList.toggle('open', kind !== 'in');
    el.classList.toggle('locked', kind === 'locked');
    const medal = el.querySelector('.medal');
    if (kind === 'locked') { if (!medal.querySelector('svg')) medal.replaceChildren(icon('i-lock')); }
    else if (medal.textContent !== String(ui.seats.indexOf(el) + 1)) medal.textContent = String(ui.seats.indexOf(el) + 1);
  }
  function draw() {
    const big = settings.size === BIG, n = count();
    cards.draw(settings, false);
    ui.seats.forEach((el, i) => {
      if (!el || i === 0) return;
      if (i <= n) drawSeat(el, WORDS.cpu(i, n), i === 1 && n === 1 ? WORDS.cpuSub : '', 'in');
      else if (big) drawSeat(el, WORDS.seat(i + 1), WORDS.empty, 'open');
      else drawSeat(el, WORDS.seat(i + 1), WORDS.locked, 'locked');
    });
    for (const b of countTiles) {
      const v = Number(b.dataset.v), off = !big && v > 1;
      b.setAttribute('aria-pressed', String(v === n));
      b.disabled = off; b.classList.toggle('locked', off);
      b.title = off ? WORDS.locked : '';
    }
    ui.countNote.querySelector('span').textContent = big ? WORDS.countOpen : WORDS.countLocked;
    ui.countText.textContent = WORDS.count(n);
    ui.playersBox.classList.toggle('four', big && n > 1);
    ui.panel.classList.toggle('big', big);
    ui.note.textContent = WORDS.status;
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
      /**
       * What the panel shows: the seats of the players (by name), and each setting in words as read from the card's
       * chosen tile (item 69: the cards replaced the old plates; the words are the old plates' words).
       */
      shown: () => ({ open: !ui.panel.hidden, settings: { ...settings }, computers: count(),
        seats: ui.seats.filter(el => el && !el.hidden && !el.classList.contains('open')).map(el => el.querySelector('.sname').textContent),
        plates: ['aimHelp', 'foulRule', 'size', 'allowTop', 'noHitFoul', 'nudge', 'ballsBack', 'ballSize'].map(n => { const v = cards.plate(n); return v === undefined ? '' : LABEL[n](v); })
          .concat(settings.size === BIG ? ['Computer players: ' + (Number((countTiles.find(b => b.getAttribute('aria-pressed') === 'true') || { dataset: { v: 0 } }).dataset.v))] : []) }),
    },
  };
}
