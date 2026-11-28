// Pure acceptance-check logic. The evaluator (evaluate.mjs) renders the scene in a browser and
// collects library-neutral "evidence"; these functions decide pass/fail from that evidence.
//
// Evidence shape (both libraries produce the same thing):
// {
//   loaded: bool, errors: string[],
//   frames: [{ time, file, brightness, std }],          screenshots (0..1 luminance mean / std dev)
//   pixelDiff: number,                                   mean abs luminance change between first and last frame
//   snapshots: [Snapshot, Snapshot],                     scene state at the first and last frame
//   click: { tried, changed, how } | null,
//   keys: { tried, changed, detail } | null,
//   text: string,                                        DOM text + strings drawn on 2D canvases + 3D font text
//   renderTargets: number,                               render targets drawn continuously (mirrors, screens)
// }
// Snapshot: { counts: { meshes, lines, points, localLights }, boxes: [{ id, center, size }], names: string[],
//             camera: { position, target, orthographic } }

/** All check types, for docs and validation. */
export const CHECK_TYPES = ['noErrors', 'notBlank', 'minMeshes', 'minMarkers', 'minLines', 'minLights', 'barsProportional', 'animated', 'cameraMoves', 'clickChangesScene', 'keysMoveSomething', 'text', 'hasNodes', 'renderTarget', 'orthographic'];

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const last = (a) => a?.[a.length - 1];

/**
 * Do some boxes' heights match `data` up to one common scale factor? Each value needs its own box with
 * |height − s·value| ≤ tolerance · s·value. Returns the best match.
 * @param {number[]} heights candidate heights (world-space y sizes)
 * @param {number[]} data
 */
export function matchProportional(heights, data, tolerance = 0.05) {
  const hs = heights.filter((h) => h > 1e-4);
  const ds = data.filter((d) => d > 0);
  let best = { matched: 0, scale: 0 };
  for (const h of hs) for (const d of ds) {
    const s = h / d;
    const used = new Set();
    let matched = 0;
    for (const v of [...ds].sort((a, b) => b - a)) {
      const want = s * v;
      let pick = -1, err = Infinity;
      hs.forEach((x, i) => { const e = Math.abs(x - want); if (!used.has(i) && e <= tolerance * want && e < err) { pick = i; err = e; } });
      if (pick >= 0) { used.add(pick); matched++; }
    }
    if (matched > best.matched) best = { matched, scale: s };
    if (matched === ds.length) return best;
  }
  return best;
}

/**
 * How two snapshots differ: boxes (by id) that moved or resized, and how far the camera moved.
 * @returns {{ moved: { id, distance }[], cameraDistance: number, targetDistance: number, added: number, removed: number }}
 */
export function diffSnapshots(a, b, eps = 1e-3) {
  const ma = new Map((a?.boxes ?? []).map((x) => [x.id, x]));
  const mb = new Map((b?.boxes ?? []).map((x) => [x.id, x]));
  const moved = [];
  for (const [id, x] of ma) {
    const y = mb.get(id);
    if (!y) continue;
    const d = Math.max(dist(x.center, y.center), dist(x.size, y.size));
    if (d > eps) moved.push({ id, distance: d });
  }
  let added = 0, removed = 0;
  for (const id of mb.keys()) if (!ma.has(id)) added++;
  for (const id of ma.keys()) if (!mb.has(id)) removed++;
  const ca = a?.camera, cb = b?.camera;
  return {
    moved, added, removed,
    cameraDistance: ca && cb ? dist(ca.position, cb.position) : 0,
    targetDistance: ca?.target && cb?.target ? dist(ca.target, cb.target) : 0,
  };
}

/**
 * Did holding keys move something beyond what moves anyway? `baseline` is the diff over the same time
 * with no keys pressed; `pressed` the diff while holding keys.
 */
export function keysEffect(baseline, pressed, minMove = 0.15) {
  const before = new Map(baseline.moved.map((m) => [m.id, m.distance]));
  const extra = pressed.moved.filter((m) => m.distance >= minMove && m.distance > 2 * (before.get(m.id) ?? 0) + 0.05);
  const cam = pressed.cameraDistance >= minMove && pressed.cameraDistance > 2 * baseline.cameraDistance + 0.05;
  return { changed: extra.length > 0 || cam, objects: extra.length, camera: cam };
}

/** Run one check against the evidence. */
export function runCheck(check, ev) {
  const s0 = ev?.snapshots?.[0], s1 = last(ev?.snapshots);
  const c = s1?.counts ?? { meshes: 0, lines: 0, points: 0, localLights: 0 };
  const r = (pass, detail) => ({ type: check.type, pass: !!pass, detail });
  switch (check.type) {
    case 'noErrors': {
      const errs = ev?.errors ?? [];
      return r(ev?.loaded && errs.length === 0, ev?.loaded ? (errs.length ? `${errs.length} error(s): ${String(errs[0]).slice(0, 160)}` : 'no errors') : `did not load${errs.length ? `: ${String(errs[0]).slice(0, 160)}` : ''}`);
    }
    case 'notBlank': {
      const f = last(ev?.frames);
      const min = check.minStd ?? 0.02;
      return r(f && f.std >= min && f.brightness > 0.02 && f.brightness < 0.98, f ? `brightness ${f.brightness.toFixed(3)}, contrast ${f.std.toFixed(3)}` : 'no frame');
    }
    case 'minMeshes': return r(c.meshes >= check.min, `${c.meshes} meshes (need ${check.min})`);
    case 'minMarkers': {
      const n = c.meshes + c.points;
      return r(n >= check.min, `${c.points} points + ${c.meshes} meshes (need ${check.min})`);
    }
    case 'minLines': return r(c.lines >= check.min, `${c.lines} line objects (need ${check.min})`);
    case 'minLights': return r(c.localLights >= check.min, `${c.localLights} point/spot/area lights (need ${check.min})`);
    case 'barsProportional': {
      const m = matchProportional((s1?.boxes ?? []).map((b) => b.size[1]), check.data, check.tolerance ?? 0.05);
      return r(m.matched === check.data.length, `${m.matched}/${check.data.length} values have a box of proportional height`);
    }
    case 'animated': {
      const d = diffSnapshots(s0, s1);
      const pix = ev?.pixelDiff ?? 0;
      const ok = d.moved.length > 0 || d.cameraDistance > 1e-3 || d.targetDistance > 1e-3 || pix > (check.minPixelDiff ?? 0.004);
      return r(ok, `${d.moved.length} objects moved, camera moved ${d.cameraDistance.toFixed(2)} m, pixel change ${pix.toFixed(4)}`);
    }
    case 'cameraMoves': {
      const d = diffSnapshots(s0, s1);
      const moved = Math.max(d.cameraDistance, d.targetDistance);
      return r(moved >= (check.minDistance ?? 0.1), `camera moved ${d.cameraDistance.toFixed(2)} m, target ${d.targetDistance.toFixed(2)} m`);
    }
    case 'clickChangesScene': return r(ev?.click?.changed, ev?.click ? `${ev.click.tried} clicks; ${ev.click.changed ? `changed: ${ev.click.how}` : 'nothing changed'}` : 'not tested');
    case 'keysMoveSomething': return r(ev?.keys?.changed, ev?.keys ? ev.keys.detail : 'not tested');
    case 'text': {
      const t = String(ev?.text ?? '').toLowerCase();
      const missing = check.contains.filter((w) => !t.includes(w.toLowerCase()));
      return r(missing.length === 0, missing.length ? `missing ${missing.map((m) => JSON.stringify(m)).join(', ')}` : 'all text found');
    }
    case 'hasNodes': {
      const names = new Set(s1?.names ?? []);
      const missing = check.names.filter((n) => !names.has(n));
      return r(missing.length === 0, missing.length ? `missing nodes ${missing.join(', ')}` : 'model nodes present');
    }
    case 'renderTarget': return r((ev?.renderTargets ?? 0) >= (check.min ?? 1), `${ev?.renderTargets ?? 0} live render targets`);
    case 'orthographic': return r(s1?.camera?.orthographic, s1?.camera?.orthographic ? 'orthographic camera' : 'perspective camera');
    default: return r(false, `unknown check type ${check.type}`);
  }
}

/** Run all of a task's checks. */
export function runChecks(checks, ev) {
  const results = checks.map((c) => runCheck(c, ev));
  const passed = results.filter((x) => x.pass).length;
  return { results, passed, total: results.length, all: passed === results.length };
}

/** The evaluator steps a task needs (so it only clicks or presses keys when a check asks). */
export function needs(checks) {
  return { click: checks.some((c) => c.type === 'clickChangesScene'), keys: checks.find((c) => c.type === 'keysMoveSomething') ?? null };
}
