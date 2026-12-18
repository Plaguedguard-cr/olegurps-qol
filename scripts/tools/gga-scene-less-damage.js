// GGA 0.18 reads the token layer synchronously while constructing Apply Damage.
// Provide an empty layer only during that call when Foundry has no canvas.
export function withSceneLessDamageLayer(runtime, openDialog) {
  const canvas = runtime.canvas;
  if (!canvas || canvas.tokens || canvas.ready) return openDialog();
  const previous = Object.getOwnPropertyDescriptor(canvas, 'tokens');
  Object.defineProperty(canvas, 'tokens', {configurable: true, value: {placeables: []}});
  try {
    return openDialog();
  } finally {
    if (previous) Object.defineProperty(canvas, 'tokens', previous);
    else delete canvas.tokens;
  }
}
