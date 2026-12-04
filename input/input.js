// The one input layer (build rule 9). It turns the mouse and keyboard into actions:
// aim, pull back, shoot, set spin, raise the cue, switch view, move and put down the cue ball in hand,
// and named buttons. No other file looks at keys or the mouse. Touch is added here later, giving the
// same actions.
//
// How the mouse works (Jon's choices, 2026-11-23, and item 53 of 2026-11-28):
// - Behind the ball ('aim' mode) there are three states. The start is idle: the cue sits still, moving
//   the mouse does nothing to it, the cursor is free, the power is nothing. A left click on the table
//   turns the power state on: the aim is fixed and moving the mouse back along the cue draws the cue
//   back (more power), forward eases it off; no button is held. A second left click on the table shoots
//   at that power (a pull below minPullToShoot does nothing and the power stays on).
// - Item 139 (Jon, 2026-12-03: "click hold to move (locks cursor) and let go to stop aiming (unlocks cursor) leave
//   power as it is"): holding the right button on the table aims (behind the ball the mouse is locked for it); letting
//   go of it stops aiming and frees the cursor. A left click while holding also stops aiming (it never shoots and never
//   starts the power). Before item 139 a right click switched aiming on and a second one switched it off.
//   Item 76: from power a right click lets go: back to idle, the power at nothing, the cursor free
//   (before, it went to aiming).
// - After every shot, after the cue ball is put down, and when you come to the table, you are idle.
// - From above ('point' mode) there is no idle state unless controls.power.idleFromAbove is true: the
//   power state is the start there, as before item 53, and a click from aiming goes back to it.
// - Item 56: the power state locks the mouse (the cursor is hidden and cannot leave the window), behind the ball
//   and from above, where the browser allows it; the pull is the mouse movement as before. The left click that
//   turns the power on asks for the lock. A right click from power goes to aiming (behind the ball the lock stays;
//   from above it is let go, as the cue points at the cursor there). The shooting click lets it go (item 131, Jon,
//   2026-12-03: "dont lock the mouse"; before, the look around took it over); anything else lets it go within
//   power.lockHandOverSec. Esc
//   (the browser lets the lock go, or the key itself without a lock) goes back to idle with the power at nothing.
//   Where the browser refuses the lock, power works with the free cursor exactly as before.
// - A click on a page button, the cue ball picture or its slider never reaches the table: only clicks on
//   the table itself start the power or shoot.
// - Behind the ball ('aim' mode) the mouse turns the aim. In a normal browser the game captures the
//   mouse for that. Where the browser refuses (the Claude app's preview pane), the free cursor works
//   like a stick: still in the middle of the screen, turning faster the further left or right it is.
// - From above ('point' mode) the cue points at the cursor.
// - 'watch' mode (online, while the other player shoots): the mouse does nothing on the table; named keys
//   (V for the view) and page buttons still work.
// - Page buttons and text fields outside the table (title, lobby) are bound here too: bindPageButton, bindTextField.
//   The settings screen uses bindPageButton, bindSlider and bindPageKey (Esc closes it).
// - Settings: aim sensitivity multiplies every turning rate (setAimSpeed); fine aim can be kept on without Shift
//   (setFineAim, or the F key at the table). While the settings are open over the table, setPaused(true) makes
//   the table take nothing.
// - Peek (item 34): at the table a press of the spacebar starts the peek and the next press ends it (item 128, Jon,
//   2026-12-03: "make the space bar to peak over a toggle"; before, it held only while the key was held); while it is
//   on the frame says `peek` (the view lifts the camera a little). dropPeek() ends it (the table calls it when a shot
//   starts or the turn passes). At the table the spacebar never reaches the page: it cannot click a button that has focus or scroll.
//   Skip (item 49): while the table has said setSkip(true) (online, the other player's shots wait to be played), a
//   press of the spacebar gives `skip` in `pressed` instead of the peek.
// - Look around (item 33): while setLook(true) (the balls roll and the view is behind the ball), moving the mouse
//   gives `lookDelta`, a turn of the view only; it never changes the aim, the power or the shot. The mouse is not
//   captured for it (item 131, Jon, 2026-12-03: "dont lock the mouse"; from item 56 to 129 it was): the free cursor
//   works like the aiming stick, but only after it has been moved, so the view never turns by itself. Moving the mouse toward you (down the screen) tilts the view down a little (item 43); the
//   free cursor below the middle does the same, as a stick.
// - The cue ball picture (item 54): the frame says `spinHover` while the cursor is on it and `spinUsed` while the hit
//   point or the cue angle is being changed (W A S D held, the wheel, a click or drag on it, its slider). The table
//   opens the small picture on those (practice.js); this layer only reports them.
// - Nudge (item 41): W A S D set the hit point while aiming ('aim' or 'point' mode), as before. In any other mode
//   (the balls roll: 'off', or 'watch' online) a fresh press gives `nudge:up`, `nudge:down`, `nudge:left` or
//   `nudge:right` in `pressed` (the way the key points on the screen), never while typing or while a panel is open,
//   once per press (auto-repeat gives nothing). A key held across a change of mode does nothing until pressed
//   again. The table turns the screen way into a table way (view.screenWayToTable) and the rules decide.
// - Rear-view mirror (item 134): Q (also while the balls roll) and the mirror button give `mirror` in `pressed`; a click
//   on the mirror's glass (bindCatcher) gives it too and never reaches the table.

/** True while the player is typing in a text field: the table's keys must not react then. @param {Event} e */
function typing(e) {
  const t = /** @type {HTMLElement} */ (e.target);
  return !!t && t.tagName === 'INPUT' && /** @type {HTMLInputElement} */ (t).type === 'text';
}

/**
 * Something on a page panel the cursor can rest on (or the keyboard can reach): onEnter when the cursor or the focus
 * comes onto it, onLeave when it goes.
 * @param {HTMLElement} el
 * @param {() => void} onEnter
 * @param {() => void} onLeave
 */
export function bindHover(el, onEnter, onLeave) {
  el.addEventListener('mouseenter', onEnter); el.addEventListener('focus', onEnter);
  el.addEventListener('mouseleave', onLeave); el.addEventListener('blur', onLeave);
}

/**
 * A page button outside the table (title, lobby): calls fn on each click.
 * @param {HTMLElement} el
 * @param {() => void} fn
 */
export function bindPageButton(el, fn) {
  el.addEventListener('click', () => { el.blur(); fn(); });
}

/**
 * A slider (range input) on a page panel: onChange gets its value as a number while it moves.
 * It lets go of the keyboard focus when the change is done, so the table's keys work again.
 * @param {HTMLInputElement} el
 * @param {(value:number) => void} onChange
 */
export function bindSlider(el, onChange) {
  el.addEventListener('input', () => onChange(Number(el.value)));
  el.addEventListener('change', () => el.blur());
}

/**
 * A key on the page (outside the table's own keys), by KeyboardEvent.key: calls fn when it goes down.
 * Not while the player types in a text field. fn may return false to say the key was not used.
 * @param {string} key
 * @param {() => (boolean|void)} fn
 */
export function bindPageKey(key, fn) {
  window.addEventListener('keydown', e => {
    if (e.key !== key || e.repeat || typing(e)) return;
    if (fn() !== false) e.preventDefault();
  });
}

/**
 * A text field. `clean` may rewrite what was typed (for example upper case, allowed letters only);
 * onChange gets the cleaned text after every change, onEnter runs when Enter is pressed in the field.
 * @param {HTMLInputElement} el
 * @param {{clean?:(text:string)=>string, onChange?:(text:string)=>void, onEnter?:(text:string)=>void}} o
 */
export function bindTextField(el, o) {
  el.addEventListener('input', () => {
    const v = o.clean ? o.clean(el.value) : el.value;
    if (v !== el.value) el.value = v;
    if (o.onChange) o.onChange(v);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); if (o.onEnter) o.onEnter(el.value); }
  });
}

/**
 * Item 16 (Jon, 2026-12-02: "i cant click on a letter to change it if i mess up i have to only backspace"): the join
 * code's boxes. A click on a box selects it, typing fills the selected box and moves on, the arrow keys move, Backspace
 * clears the selected box (or the one before it when it is empty), Delete clears it. Pasting, or a phone keyboard that
 * sends no keys, fills the boxes from the start. The unseen text field `el` lies over the boxes and takes the keyboard.
 * @param {HTMLInputElement} el
 * @param {() => Element[]} tiles   the boxes, left to right (looked up on each click)
 * @param {{length:number, clean:(text:string)=>string, onChange:(slots:string[], cur:number)=>void, onEnter:()=>void}} o
 * @returns {{set:(text:string)=>void}}
 */
export function bindCodeField(el, tiles, o) {
  const n = o.length, slots = new Array(n).fill('');
  let cur = 0;
  const emit = () => { el.value = slots.join(''); o.onChange(slots.slice(), cur); };
  const set = text => { const c = o.clean(text); for (let i = 0; i < n; i++) slots[i] = c[i] || ''; cur = Math.min(c.length, n - 1); emit(); };
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); o.onEnter(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;   // paste and the like: below
    if (e.key === 'ArrowLeft' || e.key === 'Home') { e.preventDefault(); cur = e.key === 'Home' ? 0 : Math.max(0, cur - 1); emit(); return; }
    if (e.key === 'ArrowRight' || e.key === 'End') { e.preventDefault(); cur = e.key === 'End' ? n - 1 : Math.min(n - 1, cur + 1); emit(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); if (slots[cur]) slots[cur] = ''; else if (cur > 0) { cur--; slots[cur] = ''; } emit(); return; }
    if (e.key === 'Delete') { e.preventDefault(); slots[cur] = ''; emit(); return; }
    if (e.key.length === 1) { e.preventDefault(); const ch = o.clean(e.key); if (!ch) return; slots[cur] = ch; if (cur < n - 1) cur++; emit(); }
  });
  el.addEventListener('paste', e => { e.preventDefault(); set((e.clipboardData && e.clipboardData.getData('text')) || ''); });
  el.addEventListener('input', () => set(el.value));   // a phone keyboard that sends no keys
  // the field covers the boxes: which box is under the pointer
  el.addEventListener('pointerdown', e => {
    const ts = tiles();
    let best = 0, bestD = Infinity;
    ts.forEach((t, i) => { const r = t.getBoundingClientRect(), d = Math.abs(e.clientX - (r.left + r.right) / 2); if (d < bestD) { bestD = d; best = i; } });
    cur = best; emit();
  });
  return { set };
}

/**
 * @typedef {Object} InputFrame
 * @property {number} aimDelta     how far to turn the aim this frame, radians (positive = to the right)
 * @property {number} pull         how far the cue is drawn back, 0 to 1
 * @property {boolean} holding     always false now (kept for older callers)
 * @property {boolean} power       the power state: the mouse draws the cue back, a left click shoots
 * @property {boolean} idle        the idle state (item 53): the mouse does nothing to the cue, a left click turns the power on
 * @property {boolean} clickToPower  this view has the idle state (behind the ball; from above only with controls.power.idleFromAbove)
 * @property {boolean} spinHover   the cursor is on the cue ball picture (item 54; bindSpinBox)
 * @property {boolean} spinUsed    the hit point or the cue angle is being changed this frame: W A S D held, the wheel, a click or drag on
 *                                 the picture, or its slider (item 54); only while the cue can be shot * @property {{pull:number}|null} shoot   set on the frame the shot is let go
 * @property {boolean} aiming      aiming is on
 * @property {boolean} free        aiming with the free cursor as a stick (the browser would not capture the mouse)
 * @property {boolean} pointing    'point' mode and aiming is on: the cue should point at the cursor
 * @property {number} pointerX     the cursor over the table, pixels from its left edge, or -1 when it is elsewhere
 * @property {number} pointerY     and from its top edge
 * @property {boolean} confirm     cue ball in hand: put it down
 * @property {{x:number, y:number}|null} spinSet   the hit point was clicked on the cue ball picture (-1 to 1, 1 = edge)
 * @property {number} spinDX       move the hit point by this much (right)
 * @property {number} spinDY       and this much (up)
 * @property {number|null} elevSet the cue angle was set on the slider, degrees
 * @property {number} elevDelta    raise the butt of the cue by this many degrees (negative lowers)
 * @property {string[]} pressed    names of buttons pressed this frame (bindButton, and keys with a name)
 * @property {boolean} peek        the peek is on at the table (item 128: Space toggles it; lift the camera a little)
 * @property {number} lookDelta    while looking around: turn the view by this much, radians (positive = right); never the aim
 * @property {number} lookDown     while looking around: tilt the view down by this much, radians (negative tilts back up; item 43)
 * @property {boolean} looking     looking around is on (setLook)
 * @property {boolean} lookCaptured  and the mouse is captured for it (else the free cursor works as a stick)
 */

/**
 * @param {HTMLElement} target   the element that takes the mouse (the game canvas)
 * @param {Object} controls      data/controls.json
 */
export function createInput(target, controls) {
  /** @type {'off'|'aim'|'point'|'place'|'watch'} */
  let mode = 'off';
  /** @type {'off'|'aim'|'point'|'place'|'watch'} */
  let asked = 'off';           // the mode the table asked for; `mode` is 'off' instead while a panel is open
  let paused = false;          // a panel (settings) is open over the table: the table takes no mouse or keys
  // the settings screen: aim sensitivity (a multiplier on every turning rate) and fine aim kept on without Shift
  let aimSpeed = 1, fineLock = false;
  // item 102: the mouse travel for a full-power pull (the settings screen's Power pull; controls.json until it is set)
  let pullFull = controls.power.pullPixels;
  let handSpeed = 0, handT = 0;   // item 63: the hand's smoothed speed while aiming (mouse steps a second) and the last event's time
  /** @type {((on:boolean) => void)|null} */
  let onFineToggle = null;
  let wanted = false;          // aiming is on (item 139: while the right button is held)
  let powerOn = false;         // item 53: the first left click turned the power on (idle until then)
  let free = false;            // the browser would not capture the mouse: aim with the free cursor
  let aim = 0, pullPx = 0, holding = false, confirm = false, fine = false;
  let left = false, right = false;
  let pointerX = -1, pointerY = -1;
  let axisX = 0, axisY = -1;   // the way the cue points on the screen; pulling back is moving the mouse against it
  /** @type {{pull:number}|null} */
  let shoot = null;
  /** @type {string[]} */
  let pressed = [];
  const keyNames = { v: 'switchView', V: 'switchView', r: 'rack', R: 'rack' };   // R: rack again (practice only; Jon, 2026-12-02)
  // item 134: Q swings the rear-view mirror down or up (only when it is switched on in data/controls.json camera.mirror)
  if (controls.camera.mirror && controls.camera.mirror.enabled) { keyNames.q = 'mirror'; keyNames.Q = 'mirror'; }
  /** W A S D: the way each key points on the screen (up = away from the camera / up the screen). */
  const WASD = { w: 'up', W: 'up', s: 'down', S: 'down', a: 'left', A: 'left', d: 'right', D: 'right' };

  // spin and cue angle: where the tip hits the cue ball, and how far the butt of the cue is raised
  let spinDX = 0, spinDY = 0, elevDelta = 0;
  /** @type {{x:number, y:number}|null} */
  let spinSet = null;
  /** @type {number|null} */
  let elevSet = null;
  let spinUp = false, spinDown = false, spinLeft = false, spinRight = false;
  // item 54: the cue ball picture's box (bindSpinBox): whether the cursor is on it, and a drag on it is going on
  /** @type {HTMLElement|null} */
  let spinBoxEl = null;
  let spinHover = false, spinDragging = false;

  // peek and look around
  let tableOn = false;         // the table is open (setTable): the spacebar belongs to the game
  let peek = false;            // the peek is on (item 128: Space toggles it)
  let rightHeld = false;       // item 139: the right button went down on the table and is still held (aiming)
  let eatMenu = 0;             // item 139: until this time (ms) the right button's context menu is kept away anywhere on the page
  let skipOn = false;          // item 49: the table says the other player's shots are waiting: the spacebar skips them (setSkip)
  let look = false;            // looking around while the balls roll (setLook)
  // item 91: while it is another player's turn the view stands at the side of the table; holding the left mouse
  // button on the table and moving the mouse turns and tilts it (no captured mouse, so the buttons stay in reach)
  let watchLook = false, watchDrag = false, watchPx = 0, watchPy = 0;
  let lookPx = 0;              // captured mouse: sideways movement since the last poll, pixels
  let lookPy = 0;              // and toward the player (down the screen), pixels: tilts the view down (item 43)
  let lookCurX = -1;           // free cursor: where it is over the table, or -1
  let lookCurY = -1;
  let yawRamp = 0, yawRampDir = 0;   // item 150: the free cursor's turn building up in a side band (0 to 1), and which way
  let lookFromX = -1, lookFromY = -1, lookArmed = false;   // free cursor: it turns only after moving armPixels
  let lookRefused = false;     // the browser would not capture the mouse for looking, this roll
  let lookLetGo = false;       // item 129: a click let the mouse go, so it stays free for the rest of this roll
  /** What the last capture request was for: a refusal while looking must not switch the aiming to the free cursor. */
  let lockFor = '';
  let powerLocked = false;     // item 56: the browser granted the lock asked for by the power state
  let staleFor = 0;            // item 56: seconds a power lock has been held outside the power state (see poll)
  let handOver = false;        // item 56: that lock was kept from the shooting click for the look around (never since item 131)
  const lookCfg = controls.camera.look || { radPerPixel: 0.0022, stickRadPerSec: 2.4, armPixels: 6 };

  const captured = () => document.pointerLockElement === target;
  const aimOn = () => wanted && (mode === 'point' || (mode === 'aim' && (captured() || free)));
  /** The cue can be shot in this mode (behind the ball or from above). */
  const cueMode = () => mode === 'aim' || mode === 'point';
  /** Item 53: this view starts idle, and a left click turns the power on (behind the ball; from above only when the data says so). */
  const idleHere = () => mode === 'aim' || (mode === 'point' && controls.power.idleFromAbove === true);
  /** The power state: the mouse draws the cue back and a left click shoots. */
  const powerState = () => cueMode() && !wanted && (powerOn || !idleHere());
  /** The idle state (item 53): the mouse does nothing to the cue. */
  const idleState = () => cueMode() && !wanted && !powerOn && idleHere();

  function capture() {
    if (captured()) { lockFor = 'aim'; return; }   // item 56: a lock held for the power state carries on into aiming
    lockFor = 'aim';
    if (!target.requestPointerLock) { free = true; return; }
    try { const p = target.requestPointerLock(); if (p && p.catch) p.catch(() => { if (lockFor === 'aim') free = true; }); } catch (e) { free = true; }
    setTimeout(() => { if (!captured() && wanted && mode === 'aim') free = true; }, 250);
  }
  /**
   * Item 56: lock the mouse for the power state (asked for in the left click that turns the power on). A refusal
   * changes nothing: power then works with the free cursor, as before item 56.
   */
  function capturePower() {
    staleFor = 0; handOver = false;
    if (captured()) { lockFor = 'power'; powerLocked = true; return; }
    if (!target.requestPointerLock) return;
    lockFor = 'power';
    try { const p = target.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* refused: the free cursor */ }
  }
  function uncapture() { if (captured() && document.exitPointerLock) document.exitPointerLock(); }
  /** @param {boolean} on */
  function setLook(on) {
    on = !!on && !paused && tableOn;
    if (on === look) return;
    look = on; lookPx = 0; lookPy = 0; yawRamp = 0; yawRampDir = 0; lookCurX = -1; lookCurY = -1; lookFromX = -1; lookFromY = -1; lookArmed = false; lookRefused = false; lookLetGo = false;
    // item 131 (Jon, 2026-12-03: "go back to how we had it but dont lock the mouse"): looking around never locks the
    // mouse any more; it is the free cursor's way (left, right or below the middle), as where the browser refuses a lock
    if (captured() && lockFor === 'look') uncapture();
  }
  function dropHold() { holding = false; pullPx = 0; }
  /**
   * How fast the aim turns, after the aim sensitivity and fine aim (Shift held, or kept on in the settings).
   * At sensitivity 1 with fine aim off these are exactly the numbers in data/controls.json.
   * @param {'mouse'|'key'|'stick'} way   captured mouse (radians a pixel), arrow keys or the free-cursor stick (radians a second)
   */
  function rate(way) {
    const base = way === 'mouse' ? controls.aim.radPerPixel : way === 'key' ? controls.aim.keyRadPerSec : controls.aim.centerRadPerSec;
    return base * turnFactor();
  }
  /** The share of the base turning rate in use now: fine aim times the aim sensitivity (1 at the defaults). */
  function turnFactor() { return ((fine || fineLock) ? controls.aim.fineFactor : 1) * aimSpeed; }
  /** Switches to the mode in effect: the one asked for, or 'off' while a panel is open. */
  function applyMode() {
    const m = paused ? 'off' : asked;
    if (m === mode) return;
    mode = m; dropHold(); confirm = false; shoot = null;
    powerOn = false;   // item 53: every new turn at the cue (after a shot, after placing, a change of view) starts idle
    // W A S D mean the hit point only while aiming and the nudge otherwise: a key held across the change does
    // nothing until it is pressed again
    spinUp = spinDown = spinLeft = spinRight = false;
    // item 56: a lock held for the power state is not let go here: after a shot the look around takes it over, and
    // poll lets it go otherwise
    if (mode === 'aim') { if (wanted) capture(); } else if (!(captured() && lockFor === 'power')) uncapture();
  }
  /** Item 56: the power state ends (Esc, or the lock was lost): back to idle with the power at nothing. */
  function powerOff() { powerOn = false; pullPx = 0; }

  // a refused lock for the power state changes nothing (item 56): power works with the free cursor
  document.addEventListener('pointerlockerror', () => { if (lockFor === 'look') lookRefused = true; else if (lockFor !== 'power') free = true; });
  document.addEventListener('pointerlockchange', () => {
    if (captured()) { free = false; if (lockFor === 'power') powerLocked = true; return; }
    // item 56: the power lock was lost (Esc, or the window lost focus): back to idle, the power at nothing
    if (powerLocked && lockFor === 'power' && powerState()) powerOff();
    powerLocked = false; handOver = false; staleFor = 0;
    if (mode === 'aim' && !free) wanted = false;   // the mouse was freed with Esc: aiming is off
  });
  target.addEventListener('mouseleave', () => { pointerX = -1; pointerY = -1; lookCurX = -1; lookCurY = -1; yawRamp = 0; yawRampDir = 0; });

  target.addEventListener('mousedown', e => {
    // item 129 (Jon, 2026-12-03: "i dont like that when it locks my mouse after i shoot i can't click to get out of the
    // lock", "both click should take me out of the lock"): while the balls roll a left or right click lets the mouse go,
    // and it stays free for the rest of the roll (the free cursor still looks around at the picture's edges). Before,
    // a left click captured it again.
    if (look && (e.button === 0 || e.button === 2)) { lookLetGo = true; if (captured()) uncapture(); }
    if (watchLook && e.button === 0) { watchDrag = true; e.preventDefault(); }
    if (mode === 'off' || mode === 'watch') return;
    if (e.button === 0) {
      // a left click on the table: idle -> power on; power -> shoot; aiming -> back to idle (from above without
      // the idle state: back to power, as before item 53)
      if (mode === 'place') confirm = true;
      else if (cueMode() && wanted) {
        // a left click while aiming stops aiming (Jon, 2026-11-23); it never shoots and never starts the power
        wanted = false; pullPx = 0; powerOn = false;
        if (mode === 'aim') uncapture();
      } else if (idleState()) {
        powerOn = true; pullPx = 0;               // item 53: the first left click turns the power on; it never shoots
        capturePower();                           // item 56: and locks the mouse (this click is the gesture the browser wants)
      } else if (powerState()) {
        const share = pullPx / pullFull;
        if (share >= controls.power.minPullToShoot) {
          shoot = { pull: Math.min(1, share) }; pullPx = 0; powerOn = false;
          if (captured()) uncapture();   // item 131 (Jon, 2026-12-03: "dont lock the mouse"): the mouse is free once the shot goes
        }
      }
    } else if (e.button === 2) {
      if (cueMode() && powerOn && !wanted) {
        // item 76 (Jon, 2026-11-29): a right click while the power is on lets go: back to idle, the power at
        // nothing, the cursor free. It does not start aiming (that takes a right click from idle).
        powerOn = false; pullPx = 0;
        uncapture();
      } else if (cueMode()) {
        // item 139: the right button held down aims (idle -> aiming; without the idle state: power -> aiming);
        // letting go of it (window mouseup below) stops aiming
        wanted = true; rightHeld = true; eatMenu = performance.now() + 60000;
        pullPx = 0; powerOn = false;              // the power starts from nothing each time
        if (mode === 'aim') capture();
        else uncapture();                         // item 56: from above the cue points at the free cursor while aiming
      }
    }
  });
  target.addEventListener('wheel', e => {
    if (mode !== 'aim' && mode !== 'point') return;
    e.preventDefault();
    elevDelta += (e.deltaY < 0 ? 1 : -1) * controls.cue.wheelStepDeg;   // wheel up raises the butt of the cue
  }, { passive: false });
  window.addEventListener('mouseup', e => {
    if (e.button === 0) watchDrag = false;
    if (e.button === 2 && rightHeld) { letGoAim(); eatMenu = performance.now() + 400; }   // item 139: letting go stops aiming
  });
  // item 139: the right button let go over something else than the table must not open the browser's menu
  window.addEventListener('contextmenu', e => { if (performance.now() < eatMenu) { e.preventDefault(); eatMenu = 0; } });
  /** Item 139: the right button is let go (or the window lost it): aiming stops, the cursor is free, the power at nothing. */
  function letGoAim() {
    rightHeld = false;
    if (wanted && cueMode()) { wanted = false; pullPx = 0; powerOn = false; uncapture(); }
  }
  window.addEventListener('mousemove', e => {
    if (watchDrag) { if (e.buttons & 1) { watchPx += e.movementX || 0; watchPy += e.movementY || 0; } else watchDrag = false; }
    if (look) {
      // looking around: the captured mouse turns the view by its movement; the free cursor works as a stick
      // once it has been moved a little (see poll)
      if (captured()) { lookPx += e.movementX || 0; lookPy += e.movementY || 0; }
      else if (e.target === target) {
        const r = target.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        if (lookFromX < 0) { lookFromX = x; lookFromY = y; }
        else if (!lookArmed && Math.hypot(x - lookFromX, y - lookFromY) >= lookCfg.armPixels) lookArmed = true;
        lookCurX = x; lookCurY = y;
      } else { lookCurX = -1; lookCurY = -1; }
    }
    if (mode === 'off' || mode === 'watch') return;
    const dx = e.movementX || 0, dy = e.movementY || 0;
    if (!captured() && e.target === target) {
      const r = target.getBoundingClientRect();
      pointerX = e.clientX - r.left; pointerY = e.clientY - r.top;
    } else { pointerX = -1; pointerY = -1; }
    // power state: moving the mouse back along the cue draws it back, forward eases it off (no button held);
    // idle (item 53): moving the mouse does nothing to the cue
    if (powerState()) {
      if (e.target === target) pullPx = Math.max(0, Math.min(pullFull, pullPx - (dx * axisX + dy * axisY)));
    } else if (mode === 'aim' && wanted && captured()) aim += dx * controls.aim.radPerPixel * turnFactor() * handFactor(dx, e.timeStamp);
  });
  /**
   * Item 63: the share of the turning rate for this mouse movement, by how fast the hand moves. A slow, careful
   * movement turns the cue in very small steps (slowShare of the full rate), so the aim is not stuck to a grid of
   * mouse steps; a quick sweep turns at the full rate. The hand's speed (mouse steps a second) is smoothed over
   * speedSmoothMs so single events do not flip the rate. Exactly 1 at fastSpeed and above.
   * @param {number} dx  mouse steps in this event  @param {number} t  the event's time, ms
   */
  function handFactor(dx, t) {
    const a = controls.aim;
    if (!(a.slowShare > 0 && a.slowShare < 1) || !(a.fastSpeed > a.slowSpeed)) return 1;
    const gap = Math.min(100, Math.max(1, t - handT));
    handT = t;
    const now = (dx < 0 ? -dx : dx) / (gap / 1000);
    handSpeed += (now - handSpeed) * (1 - Math.exp(-gap / (a.speedSmoothMs > 0 ? a.speedSmoothMs : 50)));
    if (handSpeed >= a.fastSpeed) return 1;
    if (handSpeed <= a.slowSpeed) return a.slowShare;
    const u = (handSpeed - a.slowSpeed) / (a.fastSpeed - a.slowSpeed);
    return a.slowShare + (1 - a.slowShare) * u * u * (3 - 2 * u);
  }
  target.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('keydown', e => {
    if (typing(e)) return;
    // the spacebar at the table is the peek, and nothing else: it must not click a page button or scroll the page
    if (e.key === ' ' && tableOn && !paused) {
      e.preventDefault();
      // item 49: while the other player's shots wait to be played, a fresh press skips them all; at every other time it is the peek
      if (skipOn) { if (!e.repeat) pressed.push('skip'); return; }
      if (!e.repeat) peek = !peek;
      return;
    }
    if (e.key === 'Escape') {
      // item 56: Esc in the power state lets go: back to idle, the power at nothing. With the lock the browser lets
      // go of the mouse itself (pointerlockchange does the same); without it this key does it.
      if (!paused && !e.repeat && powerState() && idleHere()) { powerOff(); uncapture(); }
      return;
    }
    if (e.key === 'Shift') fine = true;
    else if (e.key === 'ArrowLeft') left = true;
    else if (e.key === 'ArrowRight') right = true;
    else if (WASD[e.key]) {
      const k = WASD[e.key];
      if (mode === 'aim' || mode === 'point') {
        // aiming: W A S D move the hit point while held. Only a fresh press counts, so a key still held from the
        // roll (or from before a panel) does not start moving the dot by itself.
        if (!e.repeat) { if (k === 'up') spinUp = true; else if (k === 'down') spinDown = true; else if (k === 'left') spinLeft = true; else spinRight = true; }
      } else if (!e.repeat && tableOn && !paused) {
        // not aiming (the balls roll, or the other player's turn online): the same keys nudge (item 41), one per
        // fresh press. The table turns the screen way into a table way and the rules decide whether it counts.
        pressed.push('nudge:' + k);
      }
    }
    else if ((e.key === 'f' || e.key === 'F') && !e.repeat && mode !== 'off') {
      // F switches fine aim on and off at the table (the same switch as on the settings screen)
      fineLock = !fineLock;
      if (onFineToggle) onFineToggle(fineLock);
    }
    // item 118 (Jon, 2026-12-02: "pressing R in practice doesnt rerack" ... "when balls are rolling let me rerack"): R
    // also counts while the balls roll (the input is 'off' then); the table decides whether it may rack (practice only).
    // Item 134: so does Q (the mirror is most wanted while the balls roll)
    else if (!e.repeat && keyNames[e.key] && (mode !== 'off' || ((keyNames[e.key] === 'rack' || keyNames[e.key] === 'mirror') && tableOn && !paused))) pressed.push(keyNames[e.key]);
  });
  window.addEventListener('keyup', e => {
    // a button that has focus is clicked when the spacebar comes up: stop that too
    if (e.key === ' ') { if (peek || (tableOn && !paused)) e.preventDefault(); }   // item 128: the peek stays until the next press
    else if (e.key === 'Shift') fine = false;
    else if (e.key === 'ArrowLeft') left = false;
    else if (e.key === 'ArrowRight') right = false;
    else if (e.key === 'w' || e.key === 'W') spinUp = false;
    else if (e.key === 's' || e.key === 'S') spinDown = false;
    else if (e.key === 'a' || e.key === 'A') spinLeft = false;
    else if (e.key === 'd' || e.key === 'D') spinRight = false;
  });
  window.addEventListener('blur', () => {
    // item 140 (Jon, 2026-12-03: "when i toggle the spacebar look over view and then click out of the window it goes
    // back down untoggled"): the peek is a toggle since item 128, so leaving the window keeps it
    dropHold(); fine = false; left = false; right = false;
    if (rightHeld) letGoAim();   // item 139: the right button's let-go may never reach the page
    spinUp = spinDown = spinLeft = spinRight = false;
  });

  return {
    /**
     * 'aim': the mouse turns the aim (behind the ball). 'point': the cue points at the cursor (from above).
     * 'place': the cue ball in hand follows the cursor. 'watch': only named keys and buttons. 'off': nothing.
     * @param {'off'|'aim'|'point'|'place'|'watch'} m
     */
    setMode(m) {
      asked = m;
      applyMode();
    },
    /**
     * A panel (the settings) is open over the table: the table takes no clicks, mouse moves or keys until it closes.
     * Opening one lets the mouse go and goes back to the power state, as Esc does.
     * @param {boolean} on
     */
    setPaused(on) {
      if (on === paused) return;
      paused = on;
      if (on) { wanted = false; pullPx = 0; powerOn = false; peek = false; setLook(false); uncapture(); }
      applyMode();
    },
    /**
     * Item 128: end the peek (a shot has started, or the turn passed).
     */
    dropPeek() { peek = false; },
    /**
     * The table is open (true) or closed (false). While it is open the spacebar is the peek.
     * @param {boolean} on
     */
    setTable(on) {
      tableOn = !!on;
      if (!tableOn) { peek = false; setLook(false); }
    },
    /**
     * Looking around: on while the balls roll and the view is behind the ball. The mouse then turns the view only.
     * Turning it off lets go of a mouse captured for it.
     * @param {boolean} on
     */
    setLook(on) { setLook(on); },
    /**
     * Item 91: looking around from the standing spot while it is another player's turn: on, the left mouse button held
     * on the table and moved turns the view (lookDelta, lookDown); the mouse is never captured for it.
     * @param {boolean} on
     */
    setWatchLook(on) { watchLook = !!on && !paused && tableOn; if (!watchLook) { watchDrag = false; watchPx = 0; watchPy = 0; } },
    /**
     * Item 49: online, the other player's shots are waiting to be played (after this tab was hidden). While on, the
     * spacebar gives the action `skip` (in `pressed`, once per press) instead of the peek.
     * @param {boolean} on
     */
    setSkip(on) { skipOn = !!on; if (skipOn) peek = false; },
    /** Aim sensitivity: a multiplier on every turning rate (captured mouse, free-cursor stick, arrow keys). @param {number} k */
    setAimSpeed(k) { aimSpeed = Number.isFinite(k) && k > 0 ? k : 1; },
    /** Item 102: the mouse travel for a full-power pull, pixels (the settings screen's Power pull). @param {number} px */
    setPowerPull(px) { if (Number.isFinite(px) && px > 0) { pullPx = pullPx * px / pullFull; pullFull = px; } },
    /** Fine aim kept on without holding Shift. @param {boolean} on */
    setFineAim(on) { fineLock = !!on; },
    fineAim: () => fineLock,
    /** Called when the F key switches fine aim at the table. @param {(on:boolean) => void} fn */
    onFineAim(fn) { onFineToggle = fn; },
    /** For window.GAME.debug: the turning rates in use now, and what makes them. */
    aimRates: () => ({ mouse: rate('mouse'), key: rate('key'), stick: rate('stick'), aimSpeed, fineLock, shift: fine, paused, mode, pullPixels: pullFull }),
    /** For window.GAME.debug (item 53): the click state at the cue now: 'idle', 'power', 'aiming', or the mode when not at the cue. */
    cueState: () => (!cueMode() ? mode : wanted ? 'aiming' : powerState() ? 'power' : 'idle'),
    /**
     * The way the cue points on the screen (x right, y down), so "pull back" follows the cue in any view.
     * Ignored while a pull is in progress.
     * @param {number} x
     * @param {number} y
     */
    setPullAxis(x, y) {
      const len = Math.hypot(x, y);
      if (len > 1e-6) { axisX = x / len; axisY = y / len; } else { axisX = 0; axisY = -1; }
    },
    /** Let the mouse go (for menus). */
    release() { uncapture(); },
    /**
     * A page button that gives a named action.
     * @param {HTMLElement} el
     * @param {string} name
     */
    bindButton(el, name) { el.addEventListener('click', () => { pressed.push(name); el.blur(); }); },
    /**
     * Item 134: something drawn over the table that takes the clicks on it itself (the rear-view mirror's glass): a left
     * click gives the named action; no click on it reaches the table (it never starts the power or shoots), and the
     * right button opens no menu.
     * @param {HTMLElement} el
     * @param {string} name
     */
    bindCatcher(el, name) {
      el.addEventListener('mousedown', e => e.preventDefault());
      el.addEventListener('click', e => { if (e.button === 0 && !paused) pressed.push(name); });
      el.addEventListener('contextmenu', e => e.preventDefault());
    },
    /**
     * The picture of the cue ball: click or drag on it to choose where the tip hits.
     * Gives spinSet with x (right) and y (up) from -1 to 1, 1 being the edge of the ball.
     * @param {HTMLElement} el   a round element
     */
    bindSpinPad(el) {
      let dragging = false;
      const at = e => {
        const r = el.getBoundingClientRect(), half = r.width / 2;
        spinSet = { x: (e.clientX - r.left - half) / half, y: -(e.clientY - r.top - half) / half };
      };
      el.addEventListener('mousedown', e => { if (e.button === 0 && (mode === 'aim' || mode === 'point')) { dragging = true; spinDragging = true; at(e); e.preventDefault(); } });
      window.addEventListener('mousemove', e => { if (dragging) at(e); });
      window.addEventListener('mouseup', () => { dragging = false; spinDragging = false; });
    },
    /**
     * Item 54: the box round the cue ball picture. Gives spinHover while the cursor is on it (on any part of it the
     * page lets the mouse reach: only the ball while it is small). A captured mouse is never on it.
     * @param {HTMLElement} el
     */
    bindSpinBox(el) {
      spinBoxEl = el;
      const over = e => { spinHover = !captured() && !!e.target && el.contains(/** @type {Node} */ (e.target)); };
      window.addEventListener('mouseover', over);
      window.addEventListener('mousemove', over);
      document.addEventListener('mouseleave', () => { spinHover = false; });
      window.addEventListener('blur', () => { spinHover = false; });
    },
    /**
     * A slider for how far the butt of the cue is raised, in degrees.
     * @param {HTMLInputElement} el
     */
    bindElevation(el) {
      el.addEventListener('input', () => { if (mode === 'aim' || mode === 'point') elevSet = Number(el.value); });
      el.addEventListener('change', () => el.blur());
    },
    /**
     * The reset button on the cue ball picture: the hit point goes back to the centre and the cue to its lowest
     * angle (the table clamps the angle to its lowest). The click never reaches the table.
     * @param {HTMLElement} el
     */
    bindSpinReset(el) {
      el.addEventListener('click', () => {
        el.blur();
        if (mode === 'aim' || mode === 'point') { spinSet = { x: 0, y: 0 }; elevSet = 0; }
      });
    },
    /**
     * Everything since the last call. Call once per frame.
     * @param {number} dt seconds since the last frame
     * @returns {InputFrame}
     */
    poll(dt) {
      // item 56: a lock asked for by the power state, held outside it, is let go: at once (a view switch, a lock that
      // came late), or after the shot if the look around has not taken it over within lockHandOverSec
      if (captured() && lockFor === 'power' && !powerState()) {
        staleFor += dt;
        if (!handOver || staleFor >= (controls.power.lockHandOverSec ?? 0.5)) { handOver = false; uncapture(); }
      }
      const stick = mode === 'aim' && wanted && free && !captured();
      if ((mode === 'aim' || mode === 'point') && !holding) {
        const slow = turnFactor();   // fine aim and the aim sensitivity (exactly 1 at the defaults)
        if (wanted) aim += ((right ? 1 : 0) - (left ? 1 : 0)) * controls.aim.keyRadPerSec * dt * slow;
        const sk = controls.spin.keyPerSec * dt;
        spinDX += ((spinRight ? 1 : 0) - (spinLeft ? 1 : 0)) * sk;
        spinDY += ((spinUp ? 1 : 0) - (spinDown ? 1 : 0)) * sk;
        if (stick && pointerX >= 0) {
          // the free cursor works like a stick: in the middle of the screen the aim stands still, and the
          // further left or right of the middle it is, the faster the aim turns that way
          const half = (target.clientWidth || 2) / 2, dead = controls.aim.centerDeadShare;
          const n = Math.max(-1, Math.min(1, (pointerX - half) / half)), size = Math.abs(n);
          if (size > dead) {
            const share = (size - dead) / (1 - dead);
            aim += (n < 0 ? -1 : 1) * Math.pow(share, controls.aim.centerCurve) * controls.aim.centerRadPerSec * dt * slow;
          }
        }
      }
      // looking around: a turn of the view only (aim sensitivity applies, fine aim does not)
      let lookDelta = 0, lookDown = 0;
      if (watchLook) { lookDelta += watchPx * lookCfg.radPerPixel * aimSpeed; lookDown += watchPy * lookCfg.radPerPixel * aimSpeed; }
      watchPx = 0; watchPy = 0;
      if (look) {
        lookDelta += lookPx * lookCfg.radPerPixel * aimSpeed;
        lookDown += lookPy * lookCfg.radPerPixel * aimSpeed;   // item 43: the mouse toward you tilts the view down
        if (!captured() && lookArmed && lookCurX >= 0) {
          // the free cursor works as a stick both ways: left or right of the middle turns, below or above it tilts
          // (faster looking around, camera plan 2026-12-03: look.fast, when on, has its own curve and speeds; the aim's are untouched)
          const fast = lookCfg.fast && lookCfg.fast.enabled ? lookCfg.fast : null;
          const stick = (at, size, rate, deadShare) => {
            const half = (size || 2) / 2, dead = deadShare != null ? deadShare : controls.aim.centerDeadShare;
            const n = Math.max(-1, Math.min(1, (at - half) / half)), a = Math.abs(n);
            return a > dead ? (n < 0 ? -1 : 1) * Math.pow((a - dead) / (1 - dead), fast ? fast.curve : controls.aim.centerCurve) * rate * dt * aimSpeed : 0;
          };
          // item 144 (Jon, 2026-12-03: "it should only pan the camera if the cursor is in the yellow area", the outer 23%
          // of the width each side): the turn has its own wide dead middle, look.fast.yawDeadShare
          // item 150 (Jon, 2026-12-03: "the camera panning when my cursor goes to the edge is a little to fast or too fast
          // initially"): the turn builds up over look.fast.rampSec once the cursor is in a side band (eased), so reaching
          // the edge no longer starts at full speed; out of the band the build-up is gone again
          const yawStick = stick(lookCurX, target.clientWidth, fast ? fast.radPerSec : lookCfg.stickRadPerSec, fast && fast.yawDeadShare != null ? fast.yawDeadShare : null);
          if (fast && fast.rampSec > 0) {
            yawRamp = yawStick !== 0 && Math.sign(yawStick) === yawRampDir ? Math.min(1, yawRamp + dt / fast.rampSec) : 0;
            yawRampDir = Math.sign(yawStick);
            lookDelta += yawStick * yawRamp * yawRamp * (3 - 2 * yawRamp);
          } else lookDelta += yawStick;
          // item 144 (Jon: "here for looking down (if im in the left/right area look left/right not down)"): the tilt only
          // in the bottom band (down) and the same band at the top (back up), look.fast.tiltDeadShare; in the left and
          // right bands the view only turns
          const side = fast && fast.yawDeadShare != null && Math.abs((lookCurX - target.clientWidth / 2) / ((target.clientWidth || 2) / 2)) > fast.yawDeadShare;
          // item 146 (Jon, 2026-12-03: "make this the area to look up", the top 44% of the height): the tilt back up
          // has its own band, look.fast.upDeadShare
          const upper = lookCurY < (target.clientHeight || 2) / 2;
          const tiltDead = fast && upper && fast.upDeadShare != null ? fast.upDeadShare : (fast && fast.tiltDeadShare != null ? fast.tiltDeadShare : null);
          if (lookCurY >= 0 && !side) lookDown += stick(lookCurY, target.clientHeight, fast ? fast.tiltRadPerSec : lookCfg.stickRadPerSec, tiltDead);
        }
      }
      lookPx = 0; lookPy = 0;
      // item 105 (Jon, 2026-11-30: "hard lock the camera sensitivity ... not slow but not insane speed"): looking around
      // never turns or tilts faster than look.maxDegPerSec, however fast the mouse is (the aim is not capped)
      const lookCap = (lookCfg.maxDegPerSec || 0) * Math.PI / 180 * dt;
      if (lookCap > 0) {
        lookDelta = Math.max(-lookCap, Math.min(lookCap, lookDelta));
        lookDown = Math.max(-lookCap, Math.min(lookCap, lookDown));
      }
      const cueNow = cueMode() && !paused;
      const spinUsedNow = cueNow && (spinUp || spinDown || spinLeft || spinRight || spinDragging || elevDelta !== 0 || spinSet !== null || elevSet !== null);
      const f = {
        spinHover: cueNow && spinHover && !!spinBoxEl, spinUsed: spinUsedNow,
        aimDelta: aim, pull: pullPx / pullFull, holding, shoot,
        aiming: aimOn(), free: stick, pointing: mode === 'point' && wanted,
        power: powerState(), idle: idleState(), clickToPower: cueMode() && idleHere(),
        pointerX, pointerY, confirm, pressed,
        spinSet, spinDX, spinDY, elevSet, elevDelta,
        peek: peek && tableOn && !paused, lookDelta, lookDown, looking: look, lookCaptured: look && captured(), watching: watchLook, watchDragging: watchDrag,
      };
      aim = 0; shoot = null; confirm = false; pressed = [];
      spinSet = null; spinDX = 0; spinDY = 0; elevSet = null; elevDelta = 0;
      return f;
    },
  };
}
