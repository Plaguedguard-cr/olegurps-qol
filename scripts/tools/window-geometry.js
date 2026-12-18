const installed = new WeakSet();

export function stabilizeModuleWindow(app) {
  if (!app.options?.window?.minimizable || !app.options?.classes?.includes('olegurps-qol') ||
      typeof app._awaitTransition !== 'function' || installed.has(app)) return;
  installed.add(app);

  const { minimize, maximize, close, _awaitTransition: awaitTransition } = app;
  let geometry;
  let pending;
  let closing;
  const schedule = operation => {
    if (closing) return closing;
    const current = pending ? pending.catch(() => {}).then(operation) : operation();
    pending = current;
    const clear = () => { if (pending === current) pending = undefined; };
    current.then(clear, clear);
    return current;
  };

  app._awaitTransition = function(element, timeout) {
    if (element === this.element && element.classList.contains('maximizing') &&
        typeof element.getAnimations === 'function') {
      // Force style resolution so both max-size transitions are registered.
      // Foundry's generic waiter returns on the first transitionend.
      element.getBoundingClientRect();
      return Promise.allSettled(element.getAnimations().filter(animation =>
        ['max-height', 'max-width'].includes(animation.transitionProperty)
      ).map(animation => animation.finished));
    }
    return awaitTransition.call(this, element, timeout);
  };

  app.minimize = function(...args) {
    return schedule(async () => {
      if (this.rendered && !this.minimized) {
        const { width, height } = this.element.getBoundingClientRect();
        const { left, top, scale = 1 } = this.position;
        geometry = { left, top, scale, width: width / scale, height: height / scale };
      }
      return minimize.apply(this, args);
    });
  };

  app.maximize = function(...args) {
    return schedule(async () => {
      const restore = this.minimized && geometry;
      const result = await maximize.apply(this, args);
      if (restore && this.rendered && !this.minimized) this.setPosition(restore);
      return result;
    });
  };

  app.close = function(...args) {
    if (closing) return closing;
    closing = Promise.resolve(pending).catch(() => {}).then(() => close.apply(this, args)).finally(() => {
      if (!this.rendered) geometry = undefined;
      closing = undefined;
    });
    return closing;
  };
}

export function installModuleWindowGeometry(Hooks = globalThis.Hooks) {
  Hooks.on('renderApplicationV2', stabilizeModuleWindow);
}
