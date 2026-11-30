// "Play the computer" (HANDOFF item 26): a panel like the online lobby, without a join code. You pick the same match
// settings as the host does in the lobby and how many computer players (1 to 3, on every table since item 75); Start
// opens the table at this PC (practice.js, a local match with computer players). No network is used. The choices are
// kept while the page is open (not saved).
// Item 69: the settings are cards with every choice visible (menuCards.js); the number of computer players is a card
// too (item 75: no choice is locked on any table any more).
import { SETTING_CHOICES, defaultSettings, cleanSettings } from './net/protocol.js';
import { LABEL } from './online.js';
import { bindPageButton } from './input/input.js';
import { buildSettingCards } from './menuCards.js';

/** The panel's own words, easy to find and change (Jon has not confirmed them yet). */
const WORDS = {
  status: 'Click a choice to change it. Start when you are ready.',
  count: n => 'you and ' + n + (n > 1 ? ' computers' : ' computer'),
  you: 'You', youSub: 'at this PC',
  cpu: (i, n) => (n > 1 ? 'Computer ' + i : 'Computer'), cpuSub: 'plays on this PC',
  seat: i => 'Seat ' + i, empty: 'empty',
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
  let computers = 1;           // 1 to 3 on every table (item 75)
  const cards = buildSettingCards(ui.cards, 'cpu', (name, value) => {
    settings = cleanSettings({ ...settings, [name]: value });
    draw();
  });
  const countTiles = [...ui.countBox.querySelectorAll('button')];
  for (const b of countTiles) bindPageButton(b, () => { computers = Number(b.dataset.v); draw(); });
  bindPageButton(ui.startBtn, () => start());
  bindPageButton(ui.backBtn, () => { hide(); o.onBack(); });

  /** How many computer players the game will have now. */
  const count = () => computers;
  /** One seat on the left: who sits there (or that nobody does). */
  function drawSeat(el, name, sub, kind) {
    el.querySelector('.sname').textContent = name;
    el.querySelector('.ssub').textContent = sub;
    el.classList.toggle('open', kind !== 'in');
    el.classList.toggle('locked', false);
    const medal = el.querySelector('.medal');
    if (medal.textContent !== String(ui.seats.indexOf(el) + 1)) medal.textContent = String(ui.seats.indexOf(el) + 1);
  }
  function draw() {
    const n = count();
    cards.draw(settings, false);
    ui.seats.forEach((el, i) => {
      if (!el || i === 0) return;
      if (i <= n) drawSeat(el, WORDS.cpu(i, n), i === 1 && n === 1 ? WORDS.cpuSub : '', 'in');
      else drawSeat(el, WORDS.seat(i + 1), WORDS.empty, 'open');
    });
    for (const b of countTiles) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.v) === n));
      b.disabled = false; b.classList.remove('locked');
      b.title = '';
    }
    // (item 75: nothing is locked any more, so the card's note "2 or 3 only on the 12-foot table" is gone)
    ui.countText.textContent = WORDS.count(n);
    ui.playersBox.classList.toggle('four', n > 1);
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
       * chosen tile (item 69: the cards replaced the old plates; the words are the old plates' words), then the number
       * of computer players (item 75: on every table).
       */
      shown: () => ({ open: !ui.panel.hidden, settings: { ...settings }, computers: count(),
        seats: ui.seats.filter(el => el && !el.hidden && !el.classList.contains('open')).map(el => el.querySelector('.sname').textContent),
        // item 84: the Rules card replaced the two foul cards; the Nudge card's plate is '' while it is hidden (Tournament Rules)
        plates: ['aimHelp', 'rules', 'size', 'allowTop', 'nudge', 'ballsBack', 'ballSize'].map(n => { const v = cards.plate(n); return v === undefined || !cards.shown(n) ? '' : LABEL[n](v); })
          .concat(['Computer players: ' + (Number((countTiles.find(b => b.getAttribute('aria-pressed') === 'true') || { dataset: { v: 0 } }).dataset.v))]),
        cardsShown: Object.keys(cards.boxes).filter(n => cards.shown(n)),   // item 84
        lockedSeats: ui.seats.filter(el => el && el.classList.contains('locked')).length,
        lockedCounts: countTiles.filter(b => b.disabled).length }),
    },
  };
}
