// Shared page chrome: nav, footer, scroll effects.
import { highlightAll } from './highlight';

const page = document.body.dataset.page ?? '';

const nav = document.createElement('header');
nav.className = 'nav';
nav.innerHTML = `
  <div class="wrap">
    <a class="logo" href="/"><i></i>lucent</a>
    <nav class="nav-links">
      <a href="/examples/" class="${page === 'examples' ? 'on' : ''}">Examples</a>
      <a href="/docs/" class="${page === 'docs' ? 'on' : ''}">Docs</a>
      <a href="/docs/#shaders" class="hide-sm">Shaders</a>
      <span class="pill">v0.2 · WebGPU</span>
    </nav>
  </div>`;
document.body.prepend(nav);
const onScroll = () => nav.classList.toggle('solid', window.scrollY > 24 || page !== 'home');
onScroll();
addEventListener('scroll', onScroll, { passive: true });

if (!document.body.classList.contains('viewer')) {
  const foot = document.createElement('footer');
  foot.className = 'footer';
  foot.innerHTML = `
    <div class="wrap">
      <div class="big">Make it <em class="grad-text">glow.</em></div>
      <span>Lucent · MIT licensed · WebGPU-first 3D for the web</span>
      <span><a href="/examples/">Examples</a> &nbsp;·&nbsp; <a href="/docs/">Docs</a> &nbsp;·&nbsp; <a href="/docs/#install">Install</a></span>
    </div>`;
  document.body.append(foot);
}

highlightAll();

const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
}, { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// copy buttons
document.querySelectorAll<HTMLElement>('[data-copy]').forEach((el) => {
  el.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.dataset.copy!);
      const label = el.querySelector('.copy');
      if (label) { label.textContent = 'copied'; setTimeout(() => (label.textContent = 'copy'), 1400); }
    } catch { /* clipboard unavailable */ }
  });
});
