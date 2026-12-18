import test from 'node:test';
import assert from 'node:assert/strict';
import { stabilizeModuleWindow } from '../scripts/tools/window-geometry.js';

function fixture(owned = true) {
  const position = { left: 80, top: 100, width: 540, height: 360, scale: 1 };
  const app = {
    options: { classes: owned ? ['olegurps-qol'] : [], window: { minimizable: true } },
    rendered: true, minimized: false, position,
    element: { getBoundingClientRect: () => ({ ...app.position }) },
    async minimize() { this.minimized = true; this.setPosition({ width: 200, height: 36 }); },
    async maximize() { this.minimized = false; this.setPosition({ left: 0, top: 0, height: 52 }); },
    async close() { this.rendered = false; },
    async _awaitTransition() {},
    setPosition(next) { this.position = { ...this.position, ...next }; }
  };
  return { app, position };
}

test('owned windows restore geometry and queue fast toggles and close', async () => {
  const { app, position } = fixture();
  stabilizeModuleWindow(app);
  const wrapper = app.maximize;
  stabilizeModuleWindow(app);
  assert.equal(app.maximize, wrapper);
  await Promise.all([app.minimize(), app.maximize()]);
  assert.deepEqual(app.position, position);
  await Promise.all([app.minimize(), app.maximize(), app.close()]);
  assert.deepEqual(app.position, position);
  assert.equal(app.rendered, false);
});

test('owned maximize waits for both size transitions and leaves foreign windows alone', async () => {
  const { app } = fixture();
  const foreign = fixture(false).app;
  const nativeMaximize = foreign.maximize;
  stabilizeModuleWindow(foreign);
  assert.equal(foreign.maximize, nativeMaximize);

  const width = Promise.withResolvers(), height = Promise.withResolvers();
  app.element.classList = new Set(['maximizing']);
  app.element.classList.contains = app.element.classList.has;
  app.element.getAnimations = () => [
    { transitionProperty: 'max-width', finished: width.promise },
    { transitionProperty: 'max-height', finished: height.promise }
  ];
  stabilizeModuleWindow(app);
  let done = false;
  const animation = app._awaitTransition(app.element, 1000).then(() => { done = true; });
  width.resolve();
  await Promise.resolve();
  assert.equal(done, false);
  height.resolve();
  await animation;
  assert.equal(done, true);
});
