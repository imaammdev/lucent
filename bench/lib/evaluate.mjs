// Render an agent's final scene in headless Chrome and collect library-neutral evidence for the
// acceptance checks (checks.mjs) and a screenshot for the judge. Real time: both libraries play
// live, so measurements happen at wall-clock moments after the scene finished loading.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { diffSnapshots, keysEffect, needs } from './checks.mjs';
import { findScene, inspect, launchBrowser, noScene, openScene, shoot, thumbDiff } from './browser.mjs';

const wait = (page, ms) => page.waitForTimeout(ms);

/** A light fingerprint of what a click could change: text, visible meshes and their sizes. */
async function clickState(page) {
  return page.evaluate(() => {
    const s = window.__bench.inspect(4000);
    return { text: document.body.innerText, meshes: s?.counts.meshes ?? 0, boxes: Object.fromEntries((s?.boxes ?? []).map((b) => [b.id, Math.max(...b.size)])) };
  });
}

function clickChange(a, b, textIsStable) {
  if (textIsStable && a.text !== b.text) return `page text changed (${JSON.stringify(a.text.slice(0, 40))} -> ${JSON.stringify(b.text.slice(0, 40))})`;
  if (b.meshes < a.meshes) return `visible meshes ${a.meshes} -> ${b.meshes}`;
  for (const [id, s] of Object.entries(a.boxes)) {
    if (!(id in b.boxes)) return `object ${id} removed`;
    if (s > 1e-3 && b.boxes[id] < s * 0.5) return `object ${id} shrank ${s.toFixed(2)} -> ${b.boxes[id].toFixed(2)}`;
  }
  return null;
}

/**
 * @param {{ projectDir: string, lib: 'lucent'|'three', task: object, outDir: string, browser?: import('playwright').Browser }} o
 * @returns {Promise<object>} evidence (see checks.mjs)
 */
export async function evaluateScene({ projectDir, lib, task, outDir, browser: shared }) {
  const scene = findScene(projectDir);
  const ev = { loaded: false, errors: [], warnings: [], frames: [], snapshots: [], pixelDiff: 0, click: null, keys: null, text: '', renderTargets: 0, scene: scene ? scene.slice(projectDir.length + 1) : null };
  if (!scene) { ev.errors.push('No scene file (scene.ts / scene.js) was written.'); return ev; }
  mkdirSync(outDir, { recursive: true });
  const browser = shared ?? (await launchBrowser());
  let opened = null;
  try {
    opened = await openScene(browser, { projectDir, lib, scene });
    const { page } = opened;
    ev.loaded = opened.loaded;
    if (ev.loaded) {
      await wait(page, 1000);
      const s0 = await inspect(page);
      if (!s0) { ev.loaded = false; ev.errors.push(noScene(lib)); }
      else {
        await page.evaluate(() => window.__bench.resetWindow?.());
        ev.frames.push({ time: 1, ...(await shoot(page, join(outDir, 'frame-1s.png'))) });
        ev.snapshots.push(s0);
        await wait(page, 2000);
        ev.frames.push({ time: 3, ...(await shoot(page, join(outDir, 'frame-3s.png'))) });
        const s1 = await inspect(page);
        ev.snapshots.push(s1);
        ev.renderTargets = s1.renderTargets ?? 0;
        ev.pixelDiff = +thumbDiff(ev.frames[0], ev.frames[1]).toFixed(4);
        ev.text = await page.evaluate(() => window.__bench.allText());
        const need = needs(task.checks ?? []);
        if (need.keys) {
          const hold = need.keys.holdMs ?? 1200;
          const a = await inspect(page); await wait(page, hold); const b = await inspect(page);
          for (const k of need.keys.keys) await page.keyboard.down(k);
          const c = await inspect(page); await wait(page, hold); const d = await inspect(page);
          for (const k of need.keys.keys) await page.keyboard.up(k);
          const eff = keysEffect(diffSnapshots(a, b), diffSnapshots(c, d));
          ev.keys = { tried: need.keys.keys, changed: eff.changed, detail: eff.changed ? `holding ${need.keys.keys.join('+')} moved ${eff.objects} object(s)${eff.camera ? ' and the camera' : ''}` : `holding ${need.keys.keys.join('+')} moved nothing beyond the idle animation` };
          ev.frames.push({ time: 'after-keys', ...(await shoot(page, join(outDir, 'frame-keys.png'))) });
        }
        if (need.click) {
          // Is the page text changing by itself (a timer)? Then text changes don't count as a click effect.
          const t0 = await page.evaluate(() => document.body.innerText); await wait(page, 500);
          const textIsStable = t0 === (await page.evaluate(() => document.body.innerText));
          const targets = await page.evaluate(() => window.__bench.clickTargets(15));
          ev.click = { tried: 0, changed: false, how: null };
          for (const t of targets) {
            // Re-aim at the object's current position (it may be moving), then click.
            const now = (await page.evaluate(() => window.__bench.clickTargets(60))).find((x) => x.id === t.id) ?? t;
            const before = await clickState(page);
            await page.mouse.click(now.x, now.y);
            ev.click.tried++;
            await wait(page, 450);
            const how = clickChange(before, await clickState(page), textIsStable);
            if (how) { ev.click.changed = true; ev.click.how = how; break; }
          }
          ev.frames.push({ time: 'after-clicks', ...(await shoot(page, join(outDir, 'frame-clicks.png'))) });
        }
      }
    }
  } catch (e) {
    ev.errors.push(`Evaluator: ${String(e.message || e).split('\n')[0]}`);
  } finally {
    if (opened) {
      ev.errors.push(...opened.errors.filter((x) => !ev.errors.includes(x)));
      ev.warnings.push(...opened.warnings.slice(0, 20));
      await opened.page.close().catch(() => {});
      await opened.server.close().catch(() => {});
    }
    if (!shared) await browser.close();
  }
  // Keep the JSONL small: boxes are only needed while checking.
  for (const f of ev.frames) delete f.thumb;
  return ev;
}

/** Shrink evidence for storage (drop per-object boxes, keep counts). */
export function compactEvidence(ev) {
  return {
    ...ev,
    errors: ev.errors.slice(0, 10).map((e) => String(e).slice(0, 600)),
    warnings: ev.warnings.slice(0, 10).map((e) => String(e).slice(0, 300)),
    text: String(ev.text).slice(0, 500),
    snapshots: ev.snapshots.map((s) => ({ counts: s.counts, camera: s.camera, renderTargets: s.renderTargets, boxes: s.boxes.length, names: s.names.slice(0, 50) })),
  };
}
