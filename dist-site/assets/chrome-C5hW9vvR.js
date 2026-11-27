import{n as e}from"./highlight-CFxP6OS9.js";var t=document.body.dataset.page??``,n=document.createElement(`header`);n.className=`nav`,n.innerHTML=`
  <div class="wrap">
    <a class="logo" href="/"><i></i>lucent</a>
    <nav class="nav-links">
      <a href="/examples/" class="${t===`examples`?`on`:``}">Examples</a>
      <a href="/docs/" class="${t===`docs`?`on`:``}">Docs</a>
      <a href="/docs/#shaders" class="hide-sm">Shaders</a>
      <span class="pill">v0.2 · WebGPU</span>
    </nav>
  </div>`,document.body.prepend(n);var r=()=>n.classList.toggle(`solid`,window.scrollY>24||t!==`home`);if(r(),addEventListener(`scroll`,r,{passive:!0}),!document.body.classList.contains(`viewer`)){let e=document.createElement(`footer`);e.className=`footer`,e.innerHTML=`
    <div class="wrap">
      <div class="big">Make it <em class="grad-text">glow.</em></div>
      <span>Lucent · MIT licensed · WebGPU-first 3D for the web</span>
      <span><a href="/examples/">Examples</a> &nbsp;·&nbsp; <a href="/docs/">Docs</a> &nbsp;·&nbsp; <a href="/docs/#install">Install</a></span>
    </div>`,document.body.append(e)}e();var i=new IntersectionObserver(e=>{for(let t of e)t.isIntersecting&&(t.target.classList.add(`in`),i.unobserve(t.target))},{rootMargin:`0px 0px -8% 0px`});document.querySelectorAll(`.reveal`).forEach(e=>i.observe(e)),document.querySelectorAll(`[data-copy]`).forEach(e=>{e.addEventListener(`click`,async()=>{try{await navigator.clipboard.writeText(e.dataset.copy);let t=e.querySelector(`.copy`);t&&(t.textContent=`copied`,setTimeout(()=>t.textContent=`copy`,1400))}catch{}})});