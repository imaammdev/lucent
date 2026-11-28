// Fresh per-run project folders containing only what an agent would get, and the prompt it sees.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BENCH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = resolve(BENCH, '..');
export const THREE_DIR = join(BENCH, 'node_modules', 'three');
export const DEFAULT_DOCS = join(REPO, 'docs'); // the core (docs/llms.txt) plus topic files; --docs llms-full.txt for the old single guide

export const LIBS = {
  lucent: {
    sceneFile: 'scene.ts',
    checkCommand: 'npx lucent check scene.ts',
    allowBash: 'Bash(npx lucent check:*)',
  },
  three: {
    sceneFile: 'scene.js',
    checkCommand: 'node check.mjs scene.js',
    allowBash: 'Bash(node check.mjs:*)',
  },
};

export function threeVersion() {
  try { return JSON.parse(readFileSync(join(THREE_DIR, 'package.json'), 'utf8')).version; } catch { return null; }
}

/** The docs an agent is pointed at: a file (copied to ./llms.txt) or a folder (copied to ./docs, entry docs/llms.txt). */
export function docsInfo(docsPath = DEFAULT_DOCS) {
  const p = resolve(docsPath);
  if (!existsSync(p)) throw new Error(`--docs: no such file or folder: ${docsPath}`);
  const dir = statSync(p).isDirectory();
  const entry = dir ? join(p, 'llms.txt') : p;
  const text = existsSync(entry) ? readFileSync(entry, 'utf8') : '';
  return { path: p, dir, entryRel: dir ? 'docs/llms.txt' : 'llms.txt', chars: text.length, tokens: Math.ceil(text.length / 4) };
}

/**
 * Create a fresh project folder for one run.
 * Lucent: node_modules/lucent3d as an installed package would look (package.json, dist, bin, llms.txt,
 * README) plus the `lucent` bin, and the docs at ./llms.txt. three: node_modules/three and check.mjs.
 */
export function createProject({ lib, task, docs, root = tmpdir() }) {
  const dir = mkdtempSync(join(root, `lucent-bench-${task.id}-${lib}-`));
  const nm = join(dir, 'node_modules');
  mkdirSync(join(nm, '.bin'), { recursive: true });
  if (lib === 'lucent') {
    if (!existsSync(join(REPO, 'dist', 'index.js'))) throw new Error('Lucent is not built: run `npm run build` in the repo first (the runner does this unless --no-build).');
    const pkg = join(nm, 'lucent3d');
    mkdirSync(pkg);
    for (const f of ['package.json', 'dist', 'bin', 'README.md', 'LICENSE']) if (existsSync(join(REPO, f))) symlinkSync(join(REPO, f), join(pkg, f));
    const d = docsInfo(docs);
    if (d.dir) {
      cpSync(d.path, join(dir, 'docs'), { recursive: true });
      cpSync(d.path, join(pkg, 'docs'), { recursive: true });
      if (existsSync(join(d.path, 'llms.txt'))) cpSync(join(d.path, 'llms.txt'), join(pkg, 'llms.txt'));
    } else {
      cpSync(d.path, join(dir, 'llms.txt'));
      cpSync(d.path, join(pkg, 'llms.txt'));
    }
    symlinkSync(join(REPO, 'bin', 'lucent.mjs'), join(nm, '.bin', 'lucent'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'scene', private: true, type: 'module', dependencies: { lucent3d: JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version } }, null, 2) + '\n');
  } else {
    if (!existsSync(THREE_DIR)) throw new Error('three is not installed: run `npm install` in bench/.');
    symlinkSync(THREE_DIR, join(nm, 'three'));
    writeFileSync(join(dir, 'check.mjs'), `// Renders scene.js headless, saves screenshots and reports problems. Usage: node check.mjs scene.js [--at 0,1,3] [--out dir] [--keys "ArrowUp@0-2"] [--json]\nimport ${JSON.stringify(join(BENCH, 'harness', 'three-check.mjs'))};\n`);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'scene', private: true, type: 'module', dependencies: { three: threeVersion() } }, null, 2) + '\n');
  }
  for (const a of task.assets ?? []) {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    cpSync(join(BENCH, 'assets', a), join(dir, 'assets', basename(a)));
  }
  return dir;
}

/** The prompt the agent gets: the user's request plus short, equivalent harness instructions. */
export function buildPrompt({ lib, task, docs }) {
  const L = LIBS[lib];
  const lines = [task.prompt.trim(), '', '---', ''];
  if (lib === 'lucent') {
    const d = docsInfo(docs);
    lines.push(
      'This folder is a fresh web project with the 3D library Lucent (`lucent3d`) installed.',
      `Lucent's guide for AI agents is ./${d.entryRel}. Read it before writing code.`,
      'Write the whole scene as one ES module in `scene.ts`. It runs in a page whose body has `<div id="app">` filling the window; the scene calls `createApp(\'#app\')`. No HTML or bundler config is needed.',
    );
  } else {
    lines.push(
      'This folder is a fresh web project with three.js (`three`) installed. No docs are provided: use what you know (the package source is in node_modules/three).',
      'Write the whole scene as one ES module in `scene.js`. It runs in a page whose body has `<div id="app">` filling the window: create the renderer, append its canvas to #app and render in an animation loop. Import from `three` and `three/addons/...`. No HTML or bundler config is needed.',
    );
  }
  lines.push(
    `To check your work run \`${L.checkCommand}\` (run it without the file name to see its options): it renders the scene in headless Chrome, saves screenshots you can open with Read, and reports errors. It is the only shell command available.`,
    'Work on your own until the scene does what was asked; there is no one to answer questions.',
  );
  return lines.join('\n');
}
