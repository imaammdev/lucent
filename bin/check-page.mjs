// Page-side helpers for `lucent check`, run inside the headless browser with page.evaluate(installCheckHelpers).
// The function is serialized, so it must not use anything from this module's scope. It reads the scene through
// window.__lucentApps and the library module the check page loaded (window.__lucentLib, the same instance the
// scene uses), and returns plain data that bin/check-lib.mjs judges.

export function installCheckHelpers() {
  const L = window.__lucentLib || {};
  const ids = (window.__lcIds ??= new WeakMap());
  const idOf = (n) => {
    let v = ids.get(n);
    if (v === undefined) { v = window.__lcNextId = (window.__lcNextId ?? 0) + 1; ids.set(n, v); }
    return v;
  };
  const is = (n, cls) => !!L[cls] && n instanceof L[cls];
  const typeName = (n) => (typeof n.userData?.kit === 'string' ? `${n.userData.kit}()` : is(n, 'Model') ? 'Model' : is(n, 'InstancedMesh') ? 'InstancedMesh' : is(n, 'Mesh') ? 'Mesh' : is(n, 'Text') ? 'Text' : is(n, 'Group') ? 'Group' : n.constructor?.name || 'Node');
  const app = () => window.__lucentApps[0];
  const isScene = (n) => !n.parent;

  // ---- labels: 'Mesh "bench"', or 'Mesh #3 in Group "orbs"' (numbered among same-type siblings)
  const label = (n, instance) => {
    const own = n.name ? `${typeName(n)} "${n.name}"` : (() => {
      const p = n.parent, same = p ? p.children.filter((c) => typeName(c) === typeName(n)) : [n];
      const base = same.length > 1 ? `${typeName(n)} #${same.indexOf(n) + 1}` : typeName(n);
      return p && !isScene(p) ? `${base} in ${label(p)}` : base;
    })();
    return instance === undefined ? own : `${own} copy ${instance + 1}`;
  };
  const nameWords = (n) => { const out = []; for (let p = n; p && !isScene(p); p = p.parent) { if (p.name) out.push(p.name); if (typeof p.userData?.kit === 'string') out.push(p.userData.kit); } return out.join(' '); };

  // ---- boxes
  const empty = () => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
  const addBox = (out, b, M) => {
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2), e = [0, 1, 2].map((k) => (b.max[k] - b.min[k]) / 2);
    for (let k = 0; k < 3; k++) {
      const m = M[k] * c[0] + M[4 + k] * c[1] + M[8 + k] * c[2] + M[12 + k];
      const r = Math.abs(M[k]) * e[0] + Math.abs(M[4 + k]) * e[1] + Math.abs(M[8 + k]) * e[2];
      out.min[k] = Math.min(out.min[k], m - r); out.max[k] = Math.max(out.max[k], m + r);
    }
    return out;
  };
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const valid = (b) => b.min[0] <= b.max[0] && b.min.every(Number.isFinite) && b.max.every(Number.isFinite);
  const round = (b) => ({ min: b.min.map((v) => +v.toFixed(4)), max: b.max.map((v) => +v.toFixed(4)) });

  const effVisible = (n) => { for (let p = n; p; p = p.parent) if (!p.visible) return false; return true; };
  const skipFlag = (n) => {
    for (let p = n; p && !isScene(p); p = p.parent) {
      const c = p.userData?.check;
      if (c === false) return 'all';
      if (c === 'float' || p.userData?.floats === true) return 'float';
    }
    return null;
  };
  const material = (m) => {
    const mat = m.material || {};
    const e = mat.emissive, ei = mat.emissiveIntensity ?? 1;
    const c = mat.color;
    // Emissive, or an unlit colour brighter than white (looks.glow): it glows.
    const glow = (e && Math.max(e.r ?? 0, e.g ?? 0, e.b ?? 0) * ei > 0.05) || (c && Math.max(c.r ?? 0, c.g ?? 0, c.b ?? 0) > 1.01);
    const clear = !!mat.transparent || (mat.opacity ?? 1) < 0.95 || (mat.transmission ?? 0) > 0.05;
    return { glow: !!glow, clear, cutout: (mat.alphaCutoff ?? 0) > 0 };
  };
  // How much of its world box a shape's own turned box fills (1 = axis-aligned; a leaning log much less).
  const fillOf = (b, M, box) => {
    const own = [0, 1, 2].reduce((v, k) => v * (b.max[k] - b.min[k]) * Math.hypot(M[k * 4], M[k * 4 + 1], M[k * 4 + 2]), 1);
    const aabb = [0, 1, 2].reduce((v, k) => v * (box.max[k] - box.min[k]), 1);
    return aabb > 1e-12 ? Math.min(1, own / aabb) : 1;
  };
  // A sheet: a shape with no thickness (plane(), a label card, a decal).
  const flat = (b) => [0, 1, 2].some((k) => b.max[k] - b.min[k] < 1e-5);
  /** World boxes of the meshes under n (copies of a small instanced mesh one by one), with flags. */
  const leavesOf = (n, only) => {
    const out = [];
    n.traverse((m) => {
      if (!m.visible) return false;
      if (!is(m, 'Mesh') || !m.geometry) return;
      if (is(m, 'InstancedMesh')) {
        if (!m.count) return;
        const g = m.geometry.boundingBox, list = only !== undefined && m === n ? [only] : m.count <= 64 ? [...Array(m.count).keys()] : null;
        if (!list) { out.push({ box: addBox(empty(), m.boundingBox, m.worldMatrix), mesh: m, instance: -1, ...material(m) }); return; }
        for (const i of list) { const M = mul(m.worldMatrix, m.getMatrixAt(i)), box = addBox(empty(), g, M); out.push({ box, fill: fillOf(g, M, box), mesh: m, instance: i, sheet: flat(g), ...material(m) }); }
        return;
      }
      if (m.skin) m.skin.syncCPU?.();
      if (!m.geometry.vertexCount && !m.geometry.positions?.length) return;
      const box = addBox(empty(), m.geometry.boundingBox, m.worldMatrix);
      out.push({ box, fill: fillOf(m.geometry.boundingBox, m.worldMatrix, box), mesh: m, instance: -1, skinned: !!m.skin, sheet: flat(m.geometry.boundingBox), ...material(m) });
    });
    return out.filter((l) => valid(l.box));
  };
  const unionOf = (ls) => { const b = empty(); for (const l of ls) for (let k = 0; k < 3; k++) { b.min[k] = Math.min(b.min[k], l.box.min[k]); b.max[k] = Math.max(b.max[k], l.box.max[k]); } return b; };
  const touching = (a, b, e) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] + e && b.min[k] <= a.max[k] + e);
  const placementOf = (n) => {
    const p = n.placement;
    if (!p) return null;
    const sym = Object.getOwnPropertySymbols(p).find((s) => s.description === 'lucent.placement');
    return sym ? p[sym] : { kind: 'placed' };
  };
  const skipNode = (n) => !n.visible || is(n, 'Light') || is(n, 'Camera') || (n.intensity !== undefined && !n.geometry) || n.userData?.check === false;

  /** The things an author placed: see check-lib.mjs. */
  const collectUnits = () => {
    const units = [];
    const visit = (n) => {
      if (skipNode(n)) return;
      if (is(n, 'Primitive')) return; // lines, points, sprites, text: overlays, not solid things
      if (is(n, 'InstancedMesh') && n.count > 1 && n.count <= 300 && !n.children.length) {
        for (let i = 0; i < n.count; i++) units.push({ node: n, instance: i });
        return;
      }
      if (is(n, 'Mesh') || is(n, 'Model') || n.joints) { units.push({ node: n }); return; }
      const kids = n.children.filter((c) => !skipNode(c) && !is(c, 'Primitive'));
      const boxes = kids.map((c) => ({ c, ls: leavesOf(c) })).filter((x) => x.ls.length).map((x) => ({ c: x.c, b: unionOf(x.ls) }));
      if (!boxes.length) return;
      if (boxes.length === 1) { units.push({ node: n }); return; }
      // Parts that touch make one thing (a house, a table); separate clusters are separate things (a village).
      const comp = boxes.map((_, i) => i);
      const find = (i) => (comp[i] === i ? i : (comp[i] = find(comp[i])));
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (touching(boxes[i].b, boxes[j].b, 0.02)) comp[find(i)] = find(j);
      const roots = new Set(boxes.map((_, i) => find(i)));
      if (roots.size === 1 && !is(n, 'Arrangement')) units.push({ node: n });
      else for (const x of boxes) visit(x.c);
    };
    for (const c of app().scene.children) visit(c);
    return units;
  };

  /** A snapshot of the scene's layout (see analyzeLayout in check-lib.mjs). `rays`: measure what's under each unit. */
  const snapshot = (rays = true) => {
    const a = app(), scene = a.scene, cam = a.camera;
    scene.updateWorld();
    const list = collectUnits().slice(0, 600);
    const unitOfMesh = new Map(); // mesh → [{ instance, id }]
    const camPos = [...(cam.worldPosition ?? cam.position)];
    const out = list.map(({ node, instance }) => {
      const leaves = leavesOf(node, instance);
      if (!leaves.length) return null;
      const id = instance === undefined ? String(idOf(node)) : `${idOf(node)}:${instance}`;
      for (const l of leaves) { if (!unitOfMesh.has(l.mesh)) unitOfMesh.set(l.mesh, []); unitOfMesh.get(l.mesh).push({ instance: l.instance, id }); }
      const box = unionOf(leaves);
      const vol = (b) => Math.max(1e-6, (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]));
      const total = leaves.reduce((s, l) => s + vol(l.box), 0);
      const share = (f) => leaves.reduce((s, l) => s + (f(l) ? vol(l.box) : 0), 0) / total;
      const sz = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
      let arrangement = null, placedOn = null, placed = null, clickable = false;
      const spec = placementOf(node);
      if (spec) { placed = spec.kind; if (spec.ref) placedOn = spec.ref; }
      for (let p = node.parent; p; p = p.parent) if (is(p, 'Arrangement')) { arrangement = String(idOf(p)); break; }
      node.traverse((m) => { if (m.onClick) clickable = true; });
      const c = [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2);
      const named = !!node.name;
      return {
        id, node, instance, placedOnNode: placedOn,
        label: `${label(node, instance)}${named ? '' : ` at [${c[0].toFixed(1)}, ${c[2].toFixed(1)}]`}`,
        name: node.name || '', named, words: nameWords(node),
        box: round(box), leaves: leaves.slice(0, 48).map((l) => ({ ...round(l.box), fill: +l.fill.toFixed(2) })), leafRefs: leaves,
        slab: sz[1] < 0.03 || sz[1] <= 0.12 * Math.max(sz[0], sz[2]),
        emissive: +share((l) => l.glow).toFixed(2), transparent: +share((l) => l.clear).toFixed(2), sheet: +(leaves.filter((l) => l.sheet).length / leaves.length).toFixed(2),
        vegetation: share((l) => l.cutout) > 0.3 || /\b(tree|forest|plant|undergrowth|bush|grass|fern|flower|hedge|shrub|foliage)/i.test(nameWords(node)),
        character: leaves.some((l) => l.skinned), clickable, skip: skipFlag(node),
        placed, arrangement,
        containsCamera: [0, 1, 2].every((k) => camPos[k] > box.min[k] && camPos[k] < box.max[k]),
        below: null,
      };
    }).filter(Boolean);
    // Placement references → the unit holding them.
    const unitOfNode = (n) => { for (let p = n; p; p = p.parent) { const u = out.find((x) => x.node === p && x.instance === undefined); if (u) return u.id; } return null; };
    for (const u of out) u.placedOn = u.placedOnNode ? unitOfNode(u.placedOnNode) : null;
    // What is under each unit: rays straight down from five points of its footprint.
    const ground = { enabled: !!scene.ground?.enabled, y: scene.ground?.y ?? 0 };
    if (rays && L.raycast) {
      // Bounded work: big meshes make each ray test many triangles.
      let cast = 0;
      const until = performance.now() + 1500;
      for (const u of out) {
        const b = u.box;
        if (u.skip || u.text || u.placed || u.clickable || u.emissive >= 0.5 || u.sheet >= 0.5 || cast > 120 || performance.now() > until) continue;
        if (ground.enabled && b.min[1] - ground.y <= 0.02) continue;
        cast++;
        const own = new Set(u.leafRefs.map((l) => `${idOf(l.mesh)}:${l.instance}`));
        const y0 = b.min[1] + 0.06;
        let best = null, center = null;
        for (const [fx, fz] of [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]) {
          const x = b.min[0] + (b.max[0] - b.min[0]) * fx, z = b.min[2] + (b.max[2] - b.min[2]) * fz;
          const hits = L.raycast(scene, { origin: [x, y0, z], direction: [0, -1, 0] });
          const hit = hits.find((hh) => !own.has(`${idOf(hh.object)}:${hh.instance}`) && !own.has(`${idOf(hh.object)}:-1`));
          let here = null;
          if (hit) {
            const owners = unitOfMesh.get(hit.object) || [];
            const owner = owners.find((o) => o.instance === hit.instance) || owners[0];
            here = { gap: +(hit.distance - 0.06).toFixed(3), id: owner ? owner.id : null };
          }
          if (fx === 0.5) center = here ?? { gap: null, id: null };
          if (here && (!best || here.gap < best.gap)) best = here;
        }
        u.below = best ? { ...best, center } : null;
      }
    }
    for (const u of out) { delete u.node; delete u.leafRefs; delete u.placedOnNode; delete u.instance; }
    cam.updateMatrices?.(cam.aspect);
    return { time: +a.time.value.toFixed(3), ground, camera: { vp: [...cam.viewProjection], position: camPos }, units: out };
  };

  // ---- interaction: clickable objects, where to click them, and a light state for diffs
  const canvasRect = () => app().renderer.canvas.getBoundingClientRect();
  const project = (p) => {
    const cam = app().camera, vp = cam.viewProjection, r = canvasRect();
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12], y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13], w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    if (w <= 1e-6) return null;
    return [r.left + ((x / w + 1) / 2) * r.width, r.top + ((1 - y / w) / 2) * r.height];
  };
  const targetBox = (m, instance) => {
    if (is(m, 'InstancedMesh') && instance >= 0) return addBox(empty(), m.geometry.boundingBox, mul(m.worldMatrix, m.getMatrixAt(instance)));
    if (m.geometry?.boundingBox) return addBox(empty(), m.geometry.boundingBox, m.worldMatrix);
    const ls = leavesOf(m);
    return ls.length ? unionOf(ls) : null;
  };
  const clickables = (max = 24) => {
    const out = [];
    app().scene.updateWorld();
    app().scene.traverse((n) => {
      if (!n.visible) return false;
      if (!n.onClick || out.length >= max) return;
      if (is(n, 'InstancedMesh')) { for (let i = 0; i < n.count && out.length < max; i++) out.push({ id: `${idOf(n)}:${i}`, label: label(n, i) }); }
      else out.push({ id: String(idOf(n)), label: label(n) });
    });
    return out;
  };
  const byId = (id) => {
    const [nid, inst] = String(id).split(':');
    let found = null;
    app().scene.traverse((n) => { if (!found && String(idOf(n)) === nid) found = n; });
    return found ? { node: found, instance: inst === undefined ? -1 : +inst } : null;
  };
  /** A point in client pixels where a click lands on the target (checked with the app's own picking), or why not. */
  const clickPoint = (id) => {
    const t = byId(id);
    if (!t) return { error: 'it is no longer in the scene' };
    if (!effVisible(t.node)) return { error: 'it is hidden' };
    app().scene.updateWorld();
    const b = targetBox(t.node, t.instance);
    if (!b) return { error: 'it has no size' };
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const tries = [c];
    for (let i = 0; i < 8; i++) tries.push([0, 1, 2].map((k) => c[k] + ((i >> k) & 1 ? 0.3 : -0.3) * (b.max[k] - b.min[k])));
    const r = canvasRect();
    let firstOnScreen = null;
    for (const p of tries) {
      const s = project(p);
      if (!s || s[0] < r.left || s[1] < r.top || s[0] >= r.right || s[1] >= r.bottom) continue;
      firstOnScreen ??= s;
      if (!is(t.node, 'Mesh')) return { x: s[0], y: s[1] };
      const hit = app().pickAt(s[0], s[1], (m) => !!m.onClick);
      if (hit && hit.object === t.node && (t.instance < 0 || hit.instance === t.instance)) return { x: s[0], y: s[1] };
    }
    if (!firstOnScreen) return { error: 'it is outside the camera view' };
    const hit = app().pickAt(firstOnScreen[0], firstOnScreen[1], (m) => !!m.onClick);
    return { error: hit ? `${label(hit.object, hit.instance >= 0 ? hit.instance : undefined)} is in front of it` : 'clicks at its centre miss it' };
  };
  /** What a click at client pixels would hit (the clickable object under it). */
  const whatIsAt = (x, y) => {
    app().scene.updateWorld();
    const hit = app().pickAt(x, y, (m) => !!m.onClick);
    if (hit) return { id: hit.instance >= 0 ? `${idOf(hit.object)}:${hit.instance}` : String(idOf(hit.object)), label: label(hit.object, hit.instance >= 0 ? hit.instance : undefined) };
    const any = app().pickAt(x, y);
    return { id: null, label: null, under: any ? label(any.object, any.instance >= 0 ? any.instance : undefined) : null };
  };
  const domSel = (el) => {
    if (el.id) return `#${el.id}`;
    const tag = el.tagName.toLowerCase(), cls = el.classList?.[0];
    const same = [...document.querySelectorAll(cls ? `${tag}.${CSS.escape(cls)}` : tag)];
    return `${tag}${cls ? `.${cls}` : ''}${same.length > 1 ? `:nth(${same.indexOf(el) + 1})` : ''}`;
  };
  const domTexts = () => {
    const out = {};
    for (const el of document.body.querySelectorAll('*')) {
      if (el.id === 'app' || el.closest('#app') || /^(SCRIPT|STYLE|CANVAS|NOSCRIPT)$/.test(el.tagName)) continue;
      const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      if (!own) continue;
      const shown = el.checkVisibility ? el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) : true;
      out[domSel(el)] = (shown ? '' : '(hidden) ') + (el.innerText || el.textContent || '').trim();
    }
    return out;
  };
  const worldScale = (w) => [Math.hypot(w[0], w[1], w[2]), Math.hypot(w[4], w[5], w[6]), Math.hypot(w[8], w[9], w[10])].map((v) => +v.toFixed(4));
  const colorOf = (m) => { const c = m.material?.color; return c && c.r !== undefined ? `rgb(${[c.r, c.g, c.b].map((v) => +v.toFixed(2)).join(', ')})` : undefined; };
  /** Light state of everything (for before/after a click). */
  const state = () => {
    const nodes = {};
    app().scene.updateWorld();
    let n = 0;
    app().scene.traverse((m) => {
      if (isScene(m) || is(m, 'Camera') || n++ > 3000) return;
      const w = m.worldMatrix;
      nodes[idOf(m)] = { label: label(m), position: [w[12], w[13], w[14]].map((v) => +v.toFixed(4)), scale: worldScale(w), visible: effVisible(m), ...(is(m, 'Text') ? { text: String(m.text) } : {}) };
    });
    return { nodes, dom: domTexts() };
  };
  /** The clicked object's state now (for its track over time). */
  const track = (id) => {
    const t = byId(id);
    const time = +app().time.value.toFixed(3);
    if (!t) return { t: time, present: false };
    app().scene.updateWorld();
    let w = t.node.worldMatrix;
    if (t.instance >= 0) w = mul(w, t.node.getMatrixAt(t.instance));
    return { t: time, present: true, visible: effVisible(t.node), position: [w[12], w[13], w[14]].map((v) => +v.toFixed(4)), scale: worldScale(w), color: colorOf(t.node), ...(is(t.node, 'Text') ? { text: String(t.node.text) } : {}) };
  };
  window.__lcCheck = { snapshot, clickables, clickPoint, whatIsAt, state, track };
}
