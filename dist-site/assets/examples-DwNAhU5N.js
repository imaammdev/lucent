import"./highlight-CFxP6OS9.js";import"./chrome-C5hW9vvR.js";import{n as e,r as t}from"./demos-B9ulhUSZ.js";document.getElementById(`gallery`).innerHTML=t.map((t,n)=>{let r=e[t];return`<a class="card" href="/examples/view.html?d=${t}">
        <div class="thumb"><img loading="lazy" src="/thumbs/${t}.jpg" alt="${r.title}"></div>
        <div class="body"><h3>${r.title}<span>${String(n+1).padStart(2,`0`)}</span></h3><p>${r.blurb}</p>
        <div class="tags">${r.tags.map(e=>`<span>${e}</span>`).join(``)}</div></div></a>`}).join(``),document.body.dataset.ready=`1`;