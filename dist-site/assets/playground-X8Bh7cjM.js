var e=`// Playground: a tiny game. Run and jump with WASD/arrows/gamepad and Space; push crates, kick balls, climb the
// ramp and collect the coins. Input, physics (static walls and ramps, moving crates and balls, a walking
// character, coin sensors) and a follow camera, in one page.
import { createApp, mesh, roundedBox, sphere, torus, standard, looks, input, physics, sound, rng, hsl, model, humanoid, motion, lathe, type Vec3 } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { environment: 'overcast', controls: false, camera: { position: [0, 7, 11], target: [0, 0, 0], fov: 45 } });
  const keys = input(app);
  const world = physics(app);
  const audio = sound(app);   // starts on the first key press or click
  (globalThis as { __sound?: unknown }).__sound = audio;
  const r = rng(11);

  // The arena: a low wall around it, a ramp up to a platform, and a couple of blocks. Static (no mass).
  const stone = standard({ color: '#c9c4b8', roughness: 0.8 }), wood = standard({ color: '#b8834a', roughness: 0.7 });
  const solid = (size: Vec3, p: Vec3, rot: Vec3 = [0, 0, 0], mat = stone) => {
    const m = mesh({ geometry: roundedBox(size[0], size[1], size[2], 0.04), material: mat, position: p, rotation: rot });
    app.add(m);
    world.add(m);
    return m;
  };
  for (const [x, z, w, d] of [[0, -12, 24.6, 0.6], [0, 12, 24.6, 0.6], [-12, 0, 0.6, 24], [12, 0, 0.6, 24]]) solid([w, 1, d], [x, 0.5, z]);
  solid([4, 2, 4], [7, 1, -7]);                                          // platform
  solid([5.6, 0.3, 3], [2.6, 1.0, -7], [0, 0, 0.36]);                    // ramp up to it
  solid([2, 1, 2], [-6, 0.5, 4]);
  solid([1.5, 2.5, 1.5], [-8, 1.25, -6]);

  // Crates to push (they slide and stack) and balls to kick (they roll and bounce).
  const crateGeo = roundedBox(0.9, 0.9, 0.9, 0.06);
  for (let i = 0; i < 6; i++) {
    const c = mesh({ geometry: crateGeo, material: wood, position: [-3 + (i % 3) * 0.95, 0.45 + Math.floor(i / 3) * 0.92, -3] });
    app.add(c);
    world.add(c, { mass: 3, friction: 0.6, bounce: 0, onCollide: (_, impact) => { if (impact > 1.5) audio.play('thud', { at: c, volume: Math.min(1, impact / 5) }); } });
  }
  for (let i = 0; i < 5; i++) {
    const b = mesh({ geometry: sphere(0.35), material: looks.plastic(hsl(i / 5, 0.75, 0.55)), position: [r.range(-8, 8), 2 + i, r.range(2, 8)] });
    app.add(b);
    world.add(b, { shape: 'sphere', mass: 1, bounce: 0.6, onCollide: (_, impact) => { if (impact > 1.2) audio.play('hit', { at: b, volume: Math.min(1, impact / 6) }); } });
  }

  // The player: a rigged, skinned character (origin at its feet) animated by motion() from the physics body.
  const rig = humanoid({ height: 1.25, style: 'cartoon', colors: { skin: '#f0c29e', top: '#ff5a3c', bottom: '#2d3142', shoes: '#f4f1ea' } });
  const r0 = rig.size.headRadius;
  const player = model({
    parts: {
      ...rig.parts, ...rig.face(),
      cap: { parent: 'head', shape: lathe([[0, r0 * 0.15], [r0 * 1.06, r0 * 0.15], [r0 * 1.04, r0 * 0.45], [r0 * 0.75, r0 * 0.95], [0, r0 * 1.08]], { smooth: true }), material: { color: '#2f6fd6', roughness: 0.6 }, position: rig.local('head', rig.at.head) },
      peak: { parent: 'cap', shape: roundedBox(r0 * 1.3, r0 * 0.08, r0 * 0.9, r0 * 0.04), material: { color: '#2f6fd6', roughness: 0.6 }, position: [0, r0 * 0.2, r0 * 0.95] },
    },
    skins: { body: { shape: rig.body(), material: { color: '#ffffff', roughness: 0.5, clearcoat: 0.15 } } },
  });
  player.position = [0, 0, 6];
  app.add(player);
  const hero = world.character(player, { radius: 0.3, height: 1.25 });
  motion(player, { speed: () => Math.hypot(hero.velocity[0], hero.velocity[2]), airborne: () => !hero.grounded });

  // Coins: sensors that disappear when touched.
  let score = 0, total = 0;
  const hud = Object.assign(document.createElement('div'), { className: 'demo-score' });
  Object.assign(hud.style, { position: 'absolute', top: '16px', right: '16px', zIndex: '5', padding: '8px 14px', borderRadius: '12px', background: 'rgba(9,9,13,.7)', color: '#fff', font: '600 18px system-ui, sans-serif' });
  el.append(hud);
  const showScore = () => (hud.textContent = score === total ? \`All \${total} coins!\` : \`Coins \${score} / \${total}\`);
  const coinGeo = torus(0.28, 0.08, 16, 32), gold = looks.gold();
  for (const p of [[-9, 0.7, -9], [9, 0.7, 9], [-9, 0.7, 9], [7, 2.7, -7], [0, 0.7, -9], [-6, 1.7, 4], [9, 0.7, -1], [0, 0.7, 2]] as Vec3[]) {
    const coin = mesh({ geometry: coinGeo, material: gold, position: p, rotation: () => [0, app.time.value * 3, 0] });
    app.add(coin);
    total++;
    const sensor = world.add(coin, { shape: 'sphere', radius: 0.45, sensor: true, onEnter: (other) => {
      if (other !== hero.body) return;
      world.remove(sensor);
      app.remove(coin);
      audio.play(score + 1 === total ? 'powerup' : 'coin', { at: coin.position });
      score++;
      showScore();
    } });
  }
  showScore();

  // Each frame: steer from input (camera-relative: up = away from the camera), jump, and follow with the camera.
  app.onFrame(({ dt }) => {
    const [x, y] = keys.stick();
    hero.move([x, 0, -y], keys.held('run') ? 7 : 4.5);
    if (keys.pressed('jump') && hero.jump(6)) audio.play('jump', { volume: 0.6 });
    const p = player.position, cam = app.camera.position, k = 1 - Math.exp(-dt * 4);
    const want: Vec3 = [p[0], p[1] + 6, p[2] + 9];
    app.camera.position = [cam[0] + (want[0] - cam[0]) * k, cam[1] + (want[1] - cam[1]) * k, cam[2] + (want[2] - cam[2]) * k];
    app.camera.target = [p[0], p[1] + 0.8, p[2]];
  });

  const help = Object.assign(document.createElement('div'), { className: 'help' });
  Object.assign(help.style, { position: 'absolute', left: '50%', bottom: '18px', transform: 'translateX(-50%)', zIndex: '5', padding: '8px 14px', borderRadius: '10px', background: 'rgba(9,9,13,.7)', color: '#ddd', font: '500 13px system-ui, sans-serif', whiteSpace: 'nowrap' });
  help.textContent = 'WASD / arrows to run · Space to jump · Shift to sprint · gamepad works too · sound on';
  el.append(help);
  el.tabIndex = 0;
  el.focus();
  return app;
}
`;export{e as default};