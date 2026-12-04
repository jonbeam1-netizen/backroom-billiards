// The match settings as cards (HANDOFF item 69, stage 1): the online lobby and the "Play the computer" panel show the
// same settings (item 84: seven; one Rules card replaced two, and the Nudge card shows only with Bar Rules), each its own card with a small icon, the name, and every choice visible under it; the chosen
// one is an ivory tile. One click on a choice sets it. The friend's lobby shows the same cards read-only.
//
// Every word on the cards lives in CARDS below, so it is easy to find and change (Jon has not confirmed them yet).
// The icons are symbols in the one SVG sprite in index.html (#uiIcons), named by `icon`.
import { SETTING_CHOICES } from './net/protocol.js';
import { bindPageButton } from './input/input.js';

/**
 * @typedef {Object} CardWords
 * @property {string} id        the end of the element id: 'set' + id in the lobby, 'cpu' + id on the computer panel
 * @property {string} icon      the symbol id in index.html
 * @property {string} name      the card's name
 * @property {string[]} [keys]  keys shown after the name (the nudge)
 * @property {Array<[any, string]>} choices   [setting value, the word on its tile], in the order shown
 * @property {Object<string, string>} [about]  a one-line description of each choice (by its value), shown under the
 *           tiles for the chosen one (the Rules card, item 84)
 */

/** @type {Object<string, CardWords>} */
export const CARDS = {
  size: { id: 'Size', icon: 'i-table', name: 'Table', choices: [['7', '7-foot'], ['8', '8-foot'], ['9', '9-foot'], ['12', '12-foot']] },
  ballSize: { id: 'Balls', icon: 'i-balls', name: 'Ball Size', choices: [['tiny', 'tiny'], ['small', 'small'], ['normal', 'normal'], ['big', 'big'], ['huge', 'huge']] },
  aimHelp: { id: 'Aim', icon: 'i-aim', name: 'Aim help', choices: [['none', 'none'], ['short', 'short'], ['full', 'full']] },
  // item 84: one card for the two rule sets; it replaced the cards "After a foul, cue ball goes" and "Cue ball hits nothing"
  rules: { id: 'Rules', icon: 'i-foul', name: 'Rules', choices: [['bar', 'Bar Rules'], ['tournament', 'Tournament Rules']],
    about: {
      bar: 'Only sinking the cue ball is a foul. Cue ball anywhere after it.',
      tournament: 'Every foul counts. Cue ball behind the line after it.',
    } },
  allowTop: { id: 'Top', icon: 'i-eye', name: 'Play from above', choices: [[true, 'allowed'], [false, 'OFF']] },
  nudge: { id: 'Nudge', icon: 'i-nudge', name: 'Nudge the table', keys: ['W', 'A', 'S', 'D'], choices: [[false, 'OFF'], [true, 'ON']] },   // Jon, 2026-12-03: ON / OFF in capitals
  ballsBack: { id: 'Back', icon: 'i-off', name: 'Balls shot off the table', choices: [[true, 'go back on'], [false, 'stay off']] },
};
/** The groups of cards, top to bottom: one wide group, then two columns. */
export const GROUPS = [
  { head: '', cards: ['size', 'ballSize'], wide: true },   // no heading (Jon, 2026-12-02: was 'Table and balls')
  { head: 'Rules', cards: ['rules', 'aimHelp'] },
  { head: 'Extras', cards: ['allowTop', 'nudge', 'ballsBack'] },
];
/**
 * Item 84: whether a card is offered with these settings. The Nudge card only with Bar Rules (Tournament Rules have
 * no nudge).
 * @param {string} name @param {Object} settings
 * @returns {boolean}
 */
export function cardShown(name, settings) {
  if (name === 'nudge') return settings.rules !== 'tournament';
  return true;
}
// (Item 75: the Table card no longer says how many players a table takes: every table takes 2 to 4.)

/**
 * A small icon from the sprite in index.html.
 * @param {string} id
 * @param {string} [cls]
 * @returns {SVGSVGElement}
 */
export function icon(id, cls) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(ns, 'svg'));
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + id);
  svg.appendChild(use);
  return svg;
}

/**
 * @param {string} tag
 * @param {string} [cls]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function make(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * Builds the eight cards into `root` and binds their tiles.
 * @param {HTMLElement} root            an empty element
 * @param {string} prefix               'set' (the lobby) or 'cpu' (the computer panel): the fieldsets get the ids prefix + CARDS[name].id
 * @param {(name:string, value:any) => void} onPick   a tile was clicked
 * @returns {{boxes:Object<string, HTMLFieldSetElement>, draw:(settings:Object, readOnly:boolean) => void, plate:(name:string) => any, shown:(name:string) => boolean}}
 */
export function buildSettingCards(root, prefix, onPick) {
  /** @type {Object<string, HTMLFieldSetElement>} */
  const boxes = {};
  /** @type {Object<string, HTMLElement>} the card around each box, and the description line of a card that has one */
  const cardEls = {}, aboutEls = {};
  const card = name => {
    const w = CARDS[name];
    const el = make('div', 'card');
    const top = el.appendChild(make('div', 'ctop'));
    top.appendChild(make('span', 'cic')).appendChild(icon(w.icon));
    const nm = top.appendChild(make('span', 'cname', w.name));
    if (w.keys) for (const k of w.keys) nm.appendChild(make('kbd', '', k));
    const box = /** @type {HTMLFieldSetElement} */ (el.appendChild(make('fieldset', 'seg')));
    box.id = prefix + w.id;
    box.setAttribute('aria-label', w.name);
    w.choices.forEach(([value, word], i) => {
      const b = /** @type {HTMLButtonElement} */ (box.appendChild(make('button', '', word)));
      b.type = 'button'; b.dataset.v = String(value); b.dataset.i = String(i);
      b.setAttribute('aria-pressed', 'false');
      bindPageButton(b, () => onPick(name, value));
    });
    if (w.about) aboutEls[name] = el.appendChild(make('div', 'cnote cabout'));   // item 84: the chosen rule set in one line
    boxes[name] = box;
    cardEls[name] = el;
    return el;
  };
  const cols = make('div', 'ccols');
  for (const g of GROUPS) {
    const group = make('div', 'cgroup');
    if (g.head) { const head = group.appendChild(make('div', 'ghead')); head.appendChild(make('i')); head.appendChild(document.createTextNode(g.head)); }
    const list = group.appendChild(make('div', g.wide ? 'cgrid' : 'cstack'));
    for (const name of g.cards) list.appendChild(card(name));
    if (g.wide) root.appendChild(group); else cols.appendChild(group);
  }
  root.appendChild(cols);

  return {
    boxes,
    /**
     * Shows the settings: the chosen tile of each card pressed; read-only for the friend. Item 84: a card that is not
     * offered with these settings (the Nudge card under Tournament Rules) is hidden; the Rules card says the chosen
     * rule set in one line.
     */
    draw(settings, readOnly) {
      for (const name of Object.keys(boxes)) {
        const box = boxes[name];
        for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === String(settings[name])));
        box.disabled = !!readOnly;
        const show = cardShown(name, settings);
        if (cardEls[name].hidden === show) cardEls[name].hidden = !show;
        const about = aboutEls[name];
        if (about) { const t = CARDS[name].about[String(settings[name])] || ''; if (about.textContent !== t) about.textContent = t; }
      }
    },
    /** Item 84: whether the card is shown now (not hidden). */
    shown(name) { return !!cardEls[name] && !cardEls[name].hidden; },
    /** The value the card shows chosen now (read from its pressed tile; undefined when none is). */
    plate(name) {
      const box = boxes[name], on = box && box.querySelector('button[aria-pressed="true"]');
      if (!on) return undefined;
      const list = SETTING_CHOICES[name] || CARDS[name].choices.map(c => c[0]);
      return list.find(v => String(v) === on.dataset.v);
    },
  };
}
