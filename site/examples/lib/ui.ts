// Small UI helpers shared by the demos (sliders, toggles, tabs).
export type Slider = { label: string; min: number; max: number; step: number; value: number; unit?: string; set: (v: number) => void };
export type Toggle = { label: string; value: boolean; set: (v: boolean) => void };

export function panel(el: HTMLElement, items: (Slider | Toggle)[], title?: string) {
  const box = document.createElement('div');
  box.className = 'demo-panel';
  if (title) {
    const h = document.createElement('div');
    h.className = 'demo-panel-title';
    h.textContent = title;
    box.append(h);
  }
  for (const it of items) {
    const row = document.createElement('label');
    if ('min' in it) {
      const out = document.createElement('output');
      const fmt = (v: number) => `${+v.toFixed(it.step < 1 ? 2 : 0)}${it.unit ?? ''}`;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(it.min);
      input.max = String(it.max);
      input.step = String(it.step);
      input.value = String(it.value);
      out.textContent = fmt(it.value);
      input.oninput = () => { it.set(Number(input.value)); out.textContent = fmt(Number(input.value)); };
      // Let callers push a new value into the slider (e.g. after switching environments).
      (it as Slider & { show?: (v: number) => void }).show = (v: number) => { input.value = String(v); out.textContent = fmt(v); };
      row.append(it.label, input, out);
    } else {
      row.className = 'toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = it.value;
      input.onchange = () => it.set(input.checked);
      row.append(it.label, input);
    }
    box.append(row);
  }
  el.append(box);
  return box;
}

export function tabs(el: HTMLElement, names: string[], onPick: (name: string, i: number) => void, initial = 0) {
  const bar = document.createElement('div');
  bar.className = 'demo-tabs';
  names.forEach((n, i) => {
    const b = Object.assign(document.createElement('button'), { textContent: n });
    if (i === initial) b.classList.add('on');
    b.onclick = () => {
      bar.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      onPick(n, i);
    };
    bar.append(b);
  });
  el.append(bar);
  return bar;
}

/** Play/pause and a scrubber over `duration` seconds. Dragging seeks the app, so it only works for time-driven scenes. */
export function timeline(el: HTMLElement, app: { time: { value: number }; playing: boolean; play(): void; pause(): void; seek(t: number): void }, duration: number) {
  const bar = document.createElement('div');
  bar.className = 'demo-timeline';
  const btn = Object.assign(document.createElement('button'), { type: 'button' });
  btn.setAttribute('aria-label', 'Play or pause');
  const input = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: String(duration), step: '0.01', value: '0' });
  input.setAttribute('aria-label', 'Scene time');
  const out = document.createElement('output');
  bar.append(btn, input, out);
  el.append(bar);
  btn.onclick = () => (app.playing ? app.pause() : app.play());
  input.oninput = () => { app.pause(); app.seek(Number(input.value)); };
  const show = () => {
    if (!bar.isConnected) return;
    if (app.playing && app.time.value >= duration) app.seek(0);
    const t = app.time.value;
    input.value = String(t);
    out.textContent = `${t.toFixed(1)} s`;
    btn.textContent = app.playing ? '❚❚' : '▶';
    requestAnimationFrame(show);
  };
  show();
  return bar;
}
