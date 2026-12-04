// Builds a scene's shaders in the background, like three's renderer.compileAsync, but safe to abandon: three r170's
// own version keeps polling material properties that renderer.dispose() or material.dispose() wipe, and then throws
// "Cannot read properties of undefined (reading 'isReady')" (found in the 2026-12-03 review). Drawing only.

/**
 * Starts building the shaders for `scene` seen by `cam` and calls `done` once the graphics card has them all.
 * Stops quietly (without calling `done`) once `isGone()` says the owner was disposed.
 * @param {import('../lib/three.module.min.js').WebGLRenderer} renderer
 * @param {import('../lib/three.module.min.js').Object3D} scene
 * @param {import('../lib/three.module.min.js').Camera} cam
 * @param {() => boolean} isGone
 * @param {() => void} done
 */
export function warmShaders(renderer, scene, cam, isGone, done) {
  /** @type {Set<any>} */
  const mats = renderer.compile(scene, cam);
  const tick = () => {
    if (isGone()) return;
    for (const m of mats) {
      const pr = renderer.properties.get(m);
      const prog = pr && pr.currentProgram;
      if (!prog || prog.isReady()) mats.delete(m);
    }
    if (mats.size) setTimeout(tick, 10); else done();
  };
  setTimeout(tick, 0);
}
