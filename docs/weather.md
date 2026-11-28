# Weather

```ts
const app = await createApp('#app', { environment: 'rainy' })        // or 'snowy'
weather(app, { kind: 'rain', amount: 0.8, wind: [2, 0], sound: audio })   // + the sound of rain on a sound(app); louder as amount grows
audio.at(6, 'thunder')                                                  // a crack and rolling rumble
weather(app, { kind: 'snow', amount: () => tween(app.time, 0, 1, { duration: 6 })() })   // snow starting to fall
```
- It fills a box around the camera (`area`, default 30 m) and follows it, so it works with any camera move. Every drop and flake is a function of time, so videos render the same every time. `amount` 0..1 (number, signal or getter: let a storm build up or stop), `wind` `[x, z]` m/s, `ground` height for splashes, `splashes: false` to turn them off. `stop()` removes it.
- Make the world match: in snow, lay `looks.snow()` caps on things: a white copy of the roof just above it (`roof({ …, thickness: 0.07 })` raised 0.09 m), flattened white spheres on bushes and trees (`scale: [1, 0.4, 1]`), white ground (`'snowy'` does that). In rain, `looks.wet(color)` for roads, paving and stone (dark and glossy), and a warm `pointLight` inside lit windows reads well against the grey.
