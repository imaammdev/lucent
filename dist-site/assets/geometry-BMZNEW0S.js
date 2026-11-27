var e={add:(e,t)=>[e[0]+t[0],e[1]+t[1],e[2]+t[2]],sub:(e,t)=>[e[0]-t[0],e[1]-t[1],e[2]-t[2]],scale:(e,t)=>[e[0]*t,e[1]*t,e[2]*t],dot:(e,t)=>e[0]*t[0]+e[1]*t[1]+e[2]*t[2],cross:(e,t)=>[e[1]*t[2]-e[2]*t[1],e[2]*t[0]-e[0]*t[2],e[0]*t[1]-e[1]*t[0]],length:e=>Math.hypot(e[0],e[1],e[2]),normalize(e){let t=Math.hypot(e[0],e[1],e[2])||1;return[e[0]/t,e[1]/t,e[2]/t]},lerp:(e,t,n)=>[e[0]+(t[0]-e[0])*n,e[1]+(t[1]-e[1])*n,e[2]+(t[2]-e[2])*n],distance:(e,t)=>Math.hypot(e[0]-t[0],e[1]-t[1],e[2]-t[2])},t=class{camera;element;autoRotate=0;damping=.88;minDistance=.5;maxDistance=60;minPolar=5;maxPolar=88;enableZoom=!0;enablePan=!0;enabled=!0;wheel=!0;theta=0;phi=0;radius=1;vTheta=0;vPhi=0;vZoom=0;panV=[0,0,0];pointers=new Map;mode=null;lastPinch=0;idleTime=0;cleanup=[];constructor(e,t,n={}){this.camera=e,this.element=t,this.set(n),this.sync();let r=(e,n,r)=>{t.addEventListener(e,n,r),this.cleanup.push(()=>t.removeEventListener(e,n))};t.style.touchAction=`none`,r(`pointerdown`,e=>{this.enabled&&(t.setPointerCapture(e.pointerId),this.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY}),this.mode=e.button===2||e.shiftKey||this.pointers.size===2?`pan`:`rotate`,this.lastPinch=this.pinchDistance(),this.idleTime=0)}),r(`pointermove`,e=>{let n=this.pointers.get(e.pointerId);if(!n||!this.enabled)return;let r=e.clientX-n.x,i=e.clientY-n.y;n.x=e.clientX,n.y=e.clientY;let a=t.clientHeight||1;if(this.pointers.size===2){let e=this.pinchDistance();this.lastPinch>0&&this.enableZoom&&(this.vZoom+=(this.lastPinch-e)/a*2),this.lastPinch=e,this.enablePan&&this.pan(r/2,i/2)}else this.mode===`pan`&&this.enablePan?this.pan(r,i):this.mode===`rotate`&&(this.vTheta-=r/a*2.4,this.vPhi-=i/a*2.4);this.idleTime=0});let i=e=>{this.pointers.delete(e.pointerId),this.pointers.size===0&&(this.mode=null)};r(`pointerup`,i),r(`pointercancel`,i),r(`contextmenu`,e=>e.preventDefault()),r(`wheel`,e=>{this.enabled&&this.enableZoom&&this.wheel&&(e.preventDefault(),this.vZoom+=Math.sign(e.deltaY)*Math.min(Math.abs(e.deltaY),100)*.0012,this.idleTime=0)},{passive:!1})}set(e){e.autoRotate!==void 0&&(this.autoRotate=e.autoRotate===!0?12:e.autoRotate===!1?0:e.autoRotate),e.damping!==void 0&&(this.damping=e.damping),e.minDistance!==void 0&&(this.minDistance=e.minDistance),e.maxDistance!==void 0&&(this.maxDistance=e.maxDistance),e.minPolar!==void 0&&(this.minPolar=e.minPolar),e.maxPolar!==void 0&&(this.maxPolar=e.maxPolar),e.enableZoom!==void 0&&(this.enableZoom=e.enableZoom),e.enablePan!==void 0&&(this.enablePan=e.enablePan),e.wheel!==void 0&&(this.wheel=e.wheel)}pinchDistance(){let e=[...this.pointers.values()];return e.length===2?Math.hypot(e[0].x-e[1].x,e[0].y-e[1].y):0}pan(t,n){let r=this.camera,i=e.normalize(e.sub(r.target,r.position)),a=e.normalize(e.cross(i,[0,1,0])),o=e.cross(a,i),s=this.element.clientHeight||1,c=2*this.radius*Math.tan(r.fov*Math.PI/360)/s;this.panV=e.add(this.panV,e.add(e.scale(a,-t*c),e.scale(o,n*c)))}sync(){let t=this.camera,n=e.sub(t.position,t.target);this.radius=e.length(n)||1,this.theta=Math.atan2(n[0],n[2]),this.phi=Math.acos(Math.max(-1,Math.min(1,n[1]/this.radius)))}update(t){let n=this.camera,r=this.damping**(t*60);this.idleTime+=t,this.autoRotate&&this.pointers.size===0&&this.idleTime>1.5&&(this.theta+=this.autoRotate*Math.PI/180*t);let i=1-r;this.theta+=this.vTheta*i,this.phi+=this.vPhi*i,this.radius*=Math.exp(this.vZoom*i),n.target=e.add(n.target,e.scale(this.panV,i)),this.vTheta*=r,this.vPhi*=r,this.vZoom*=r,this.panV=e.scale(this.panV,r);let a=Math.PI/180;this.phi=Math.max(this.minPolar*a,Math.min(this.maxPolar*a,this.phi)),this.radius=Math.max(this.minDistance,Math.min(this.maxDistance,this.radius));let o=Math.sin(this.phi);n.position=[n.target[0]+this.radius*o*Math.sin(this.theta),n.target[1]+this.radius*Math.cos(this.phi),n.target[2]+this.radius*o*Math.cos(this.theta)]}dispose(){for(let e of this.cleanup)e();this.cleanup=[]}},n={white:16777215,black:0,red:16711680,green:65280,blue:255,yellow:16776960,cyan:65535,magenta:16711935,orange:16753920,pink:16761035,purple:8388736,gray:8421504,grey:8421504,gold:16766720,silver:12632256},r=e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4,i=class e{r;g;b;constructor(e=1,t=1,n=1){this.r=e,this.g=t,this.b=n}static from(t){if(t instanceof e)return t;if(Array.isArray(t))return new e(t[0],t[1],t[2]);if(typeof t==`number`)return e.fromHex(t);let r=t.trim().toLowerCase();if(r in n)return e.fromHex(n[r]);if(r.startsWith(`#`)){let t=r.slice(1);return t.length===3&&(t=t.split(``).map(e=>e+e).join(``)),e.fromHex(parseInt(t.slice(0,6),16))}let i=r.match(/^hsl\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*\)$/);if(i)return e.fromHSL(i[1]/360,i[2]/100,i[3]/100);let a=r.match(/^rgb\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*\)$/);if(a)return e.fromSRGB(a[1]/255,a[2]/255,a[3]/255);throw Error(`[lucent] Unknown color "${t}"`)}static fromHex(t){return e.fromSRGB((t>>16&255)/255,(t>>8&255)/255,(t&255)/255)}static fromSRGB(t,n,i){return new e(r(t),r(n),r(i))}static fromHSL(t,n,r){t=(t%1+1)%1;let i=n*Math.min(r,1-r),a=e=>{let n=(e+t*12)%12;return r-i*Math.max(-1,Math.min(n-3,9-n,1))};return e.fromSRGB(a(0),a(8),a(4))}toArray(){return[this.r,this.g,this.b]}scale(t){return new e(this.r*t,this.g*t,this.b*t)}},a=(e,t,n)=>i.fromHSL(e,t,n),o=null,s=0,c=new Set;function l(e){o&&(e.add(o),o.deps.add(e))}function u(e){for(let t of[...e])s>0?c.add(t):t.run()}function d(e){let t=e,n=new Set;return{__signal:!0,get value(){return l(n),t},set value(e){Object.is(e,t)||(t=e,u(n))},peek:()=>t,subscribe(e){return p(()=>e(this.value))}}}function f(e){for(let t of e.deps)t.delete(e);e.deps.clear()}function p(e){let t,n=!1,r={deps:new Set,run(){if(n)return;f(r),typeof t==`function`&&t();let i=o;o=r;try{t=e()}finally{o=i}}};return r.run(),()=>{n=!0,f(r),typeof t==`function`&&t()}}function m(e){let t=d(void 0);return p(()=>{t.value=e()}),{__signal:!0,get value(){return t.value},peek:()=>t.peek(),subscribe:e=>t.subscribe(e)}}function h(e){s++;try{return e()}finally{if(s--,s===0){let e=[...c];c.clear();for(let t of e)t.run()}}}var g=e=>typeof e==`object`&&!!e&&e.__signal===!0,_=e=>g(e)||typeof e==`function`;function v(e){return g(e)?e.value:typeof e==`function`?e():e}function y(e,t){if(_(e))return p(()=>t(v(e)));t(e)}var b={f32:1,vec2f:2,vec3f:3,vec4f:4},x=[`f32`,`f32`,`vec2f`,`vec3f`,`vec4f`],S=0,C=e=>{if(!Number.isFinite(e))throw Error(`[lucent] shader constant must be finite, got ${e}`);let t=String(e);return/[.e]/.test(t)?t:t+`.0`},w=class{type;id=S++;leaf=!1;constructor(e){this.type=e}get width(){return b[this.type]}add(e){return N(`+`,this,e)}sub(e){return N(`-`,this,e)}mul(e){return N(`*`,this,e)}div(e){return N(`/`,this,e)}neg(){return N(`*`,this,-1)}sin(){return P(`sin`,[this])}cos(){return P(`cos`,[this])}abs(){return P(`abs`,[this])}fract(){return P(`fract`,[this])}floor(){return P(`floor`,[this])}sqrt(){return P(`sqrt`,[this])}saturate(){return P(`saturate`,[this])}normalize(){return P(`normalize`,[this])}length(){return P(`length`,[this],`f32`)}dot(e){return P(`dot`,[this,e],`f32`)}pow(e){return P(`pow`,[this,e])}min(e){return P(`min`,[this,e])}max(e){return P(`max`,[this,e])}clamp(e,t){return P(`clamp`,[this,e,t])}mix(e,t){return P(`mix`,[this,e,t])}remap(e,t,n,r){return this.sub(e).div(M(t).sub(e)).mul(M(r).sub(n)).add(n)}get x(){return F(this,`x`)}get y(){return F(this,`y`)}get z(){return F(this,`z`)}get w(){return F(this,`w`)}get xy(){return F(this,`xy`)}get xz(){return F(this,`xz`)}get yz(){return F(this,`yz`)}get xyz(){return F(this,`xyz`)}get rgb(){return F(this,`xyz`)}get r(){return F(this,`x`)}get g(){return F(this,`y`)}get b(){return F(this,`z`)}get a(){return F(this,`w`)}},T=e=>e instanceof w,E=class extends w{value;leaf=!0;constructor(e){super(`f32`),this.value=e}build(){return C(this.value)}},D=class extends w{args;constructor(e,t){super(e),this.args=t}build(e){return`${this.type}(${this.args.map(t=>e.get(t)).join(`, `)})`}},O=class extends w{op;lhs;rhs;constructor(e,t,n){if(super(t.width>=n.width?t.type:n.type),this.op=e,this.lhs=t,this.rhs=n,t.width>1&&n.width>1&&t.width!==n.width)throw Error(`[lucent] can't combine ${t.type} and ${n.type} with "${e}"`)}build(e){return`(${e.get(this.lhs)} ${this.op} ${e.get(this.rhs)})`}},k=class extends w{fn;args;splatArgs;constructor(e,t,n,r){super(n),this.fn=e,this.args=t,this.splatArgs=r}build(e){let t=this.args.map(t=>{let n=e.get(t);return this.splatArgs&&t.width===1&&this.type!==`f32`?`${this.type}(${n})`:n});return`${this.fn}(${t.join(`, `)})`}},A=class extends w{src;mask;constructor(e,t){super(x[t.length]),this.src=e,this.mask=t;let n=e.width;for(let r of t)if(`xyzw`.indexOf(r)>=n)throw Error(`[lucent] .${t} is out of range for ${e.type}`)}build(e){let t=e.get(this.src);return this.src.width===1?`${this.type}(${t})`:`${t}.${this.mask}`}},j=class extends w{name;leaf=!0;constructor(e,t){super(t),this.name=e}build(e){return e.input(this.name)}},ee=class extends w{lib;fn;args;constructor(e,t,n,r){super(r),this.lib=e,this.fn=t,this.args=n}build(e){return e.require(this.lib),`${this.fn}(${this.args.map(t=>e.get(t)).join(`, `)})`}},te=class extends w{source;leaf=!0;constructor(e,t){super(t),this.source=e}build(e){return e.uniform(this)}read(){let e=v(this.source);if(typeof e==`number`)return[e,0,0,0];if(typeof e==`string`||e instanceof i){let t=i.from(e);return[t.r,t.g,t.b,1]}let t=e;return[t[0]??0,t[1]??0,t[2]??0,t[3]??0]}},M=e=>typeof e==`number`?new E(e):e;function ne(e){let t=`f32`;for(let n of e)n.width>b[t]&&(t=n.type);return t}function N(e,t,n){return new O(e,M(t),M(n))}function P(e,t,n){let r=t.map(M);return new k(e,r,n??ne(r),n===void 0)}function F(e,t){return new A(e,t)}var re=e=>M(e);function I(e,t,n){return t===void 0?new D(`vec3f`,[M(e)]):new D(`vec3f`,[M(e),M(t),M(n??0)])}function ie(e){let t=i.from(e);return I(t.r,t.g,t.b)}var ae=new j(`uv`,`vec2f`),oe=new j(`position`,`vec3f`),se=new j(`normal`,`vec3f`),ce=new j(`worldPosition`,`vec3f`),le=new j(`viewDir`,`vec3f`),ue=new j(`time`,`f32`);new j(`instanceIndex`,`f32`),new j(`instanceColor`,`vec3f`),new j(`screenUV`,`vec2f`);function de(e){let t=v(e),n=`f32`;if(typeof t==`string`||t instanceof i)n=`vec3f`;else if(Array.isArray(t))n=x[Math.min(4,Math.max(1,t.length))];else if(typeof t!=`number`)throw Error(`[lucent] uniform() takes a number, an array, a color, or a signal of one`);return new te(e,n)}var fe=e=>P(`abs`,[e]),pe=e=>P(`fract`,[e]),me=e=>P(`saturate`,[e]),he=(e,t)=>P(`dot`,[e,t],`f32`),ge=(e,t)=>P(`pow`,[e,t]),_e=(e,t)=>P(`step`,[e,t]),ve=(e,t,n)=>P(`mix`,[e,t,n]),ye=(e,t,n)=>P(`smoothstep`,[e,t,n]),be=e=>new ee(`noise`,`lc_snoise`,[M(e)],`f32`),xe=e=>new ee(`noise`,`lc_fbm`,[M(e)],`f32`);function Se(e,t=I(.5),n=I(.5),r=I(1),i=I(0,.33,.67)){return new ee(`palette`,`lc_palette`,[M(e),M(t),M(n),M(r),M(i)],`vec3f`)}var Ce=(e=3)=>ge(me(he(se,le)).neg().add(1),e),we=1,Te=class{id=we++;name=``;color=new i(1,1,1);opacity=1;transparent=!1;blending=`normal`;side=`front`;map=null;depthWrite=null;fog=!0;nodes={};version=0;disposers=[];setSlot(e,t,n){if(t===void 0)return;if(T(t)){this.nodes[e]=t;return}let r=y(t,n);r&&this.disposers.push(r)}setBase(e){this.setSlot(`color`,e.color,e=>this.color=i.from(e)),this.setSlot(`opacity`,e.opacity,e=>this.opacity=e),e.transparent!==void 0&&(this.transparent=e.transparent),e.blending&&(this.blending=e.blending),e.side&&(this.side=e.side),e.map&&(this.map=e.map),e.depthWrite!==void 0&&(this.depthWrite=e.depthWrite),e.fog!==void 0&&(this.fog=e.fog),e.displacement&&(this.nodes.displacement=e.displacement),this.nodes.opacity&&e.transparent===void 0&&(this.transparent=!0)}setNode(e,t){this.nodes[e]=t,this.version++}dispose(){for(let e of this.disposers)e();this.disposers=[]}},L=class extends Te{kind=`standard`;roughness=.5;metalness=0;emissive=new i(0,0,0);emissiveIntensity=1;clearcoat=0;clearcoatRoughness=.05;normalMap=null;normalScale=1;metalRoughnessMap=null;occlusionFromMetalRoughness=!1;emissiveMap=null;envIntensity=1;specularIntensity=1;flatShading=!1;constructor(e={}){super(),this.setBase(e),this.setSlot(`roughness`,e.roughness,e=>this.roughness=e),this.setSlot(`metalness`,e.metalness,e=>this.metalness=e),this.setSlot(`emissive`,e.emissive,e=>this.emissive=i.from(e)),this.setSlot(`emissiveIntensity`,e.emissiveIntensity,e=>this.emissiveIntensity=e),this.setSlot(`clearcoat`,e.clearcoat,e=>this.clearcoat=e),this.setSlot(`clearcoatRoughness`,e.clearcoatRoughness,e=>this.clearcoatRoughness=e),this.setSlot(`envIntensity`,e.envIntensity,e=>this.envIntensity=e),this.setSlot(`specularIntensity`,e.specularIntensity,e=>this.specularIntensity=e),e.normalMap&&(this.normalMap=e.normalMap),e.normalScale!==void 0&&(this.normalScale=e.normalScale),e.metalRoughnessMap&&(this.metalRoughnessMap=e.metalRoughnessMap),e.occlusionFromMetalRoughness&&(this.occlusionFromMetalRoughness=!0),e.emissiveMap&&(this.emissiveMap=e.emissiveMap),e.flatShading&&(this.flatShading=!0)}},Ee=class extends Te{kind=`unlit`;constructor(e={}){super(),this.setBase(e)}},R=e=>new L(e),De=e=>new Ee(e),Oe={plastic:(e=`#e8e8e8`)=>R({color:e,roughness:.35}),matte:(e=`#e8e8e8`)=>R({color:e,roughness:.9}),metal:(e=`#d8d8dc`)=>R({color:e,roughness:.22,metalness:1}),brushed:(e=`#c8c8cc`)=>R({color:e,roughness:.45,metalness:1}),chrome:()=>R({color:`#ffffff`,roughness:.04,metalness:1}),gold:()=>R({color:`#ffc46b`,roughness:.18,metalness:1}),carPaint:(e=`#c4002b`)=>R({color:e,roughness:.4,clearcoat:1,clearcoatRoughness:.03}),ceramic:(e=`#f4f1ea`)=>R({color:e,roughness:.25,clearcoat:.6}),glow:(e=`#ff2e88`,t=6)=>De({color:i.from(e).scale(t)}),outline:(e=`#1b1c22`,t=.008)=>De({color:e,side:`back`,displacement:re(t)}),glass:(e=`#0d1218`,t=.6)=>R({color:e,roughness:.02,metalness:0,clearcoat:1,clearcoatRoughness:.02,specularIntensity:1.6,opacity:t,transparent:!0,blending:`glass`})},z={create(){let e=new Float32Array(16);return e[0]=e[5]=e[10]=e[15]=1,e},identity(e){return e.fill(0),e[0]=e[5]=e[10]=e[15]=1,e},copy(e,t){for(let n=0;n<16;n++)e[n]=t[n];return e},multiply(e,t,n){let r=new Float32Array(16);for(let e=0;e<4;e++)for(let i=0;i<4;i++)r[e*4+i]=t[i]*n[e*4]+t[4+i]*n[e*4+1]+t[8+i]*n[e*4+2]+t[12+i]*n[e*4+3];return e.set(r),e},perspective(e,t,n,r,i){let a=1/Math.tan(t/2);return e.fill(0),e[0]=a/n,e[5]=a,e[10]=i/(r-i),e[11]=-1,e[14]=i*r/(r-i),e},ortho(e,t,n,r,i,a,o){return e.fill(0),e[0]=2/(n-t),e[5]=2/(i-r),e[10]=1/(a-o),e[12]=(t+n)/(t-n),e[13]=(i+r)/(r-i),e[14]=a/(a-o),e[15]=1,e},lookAt(e,t,n,r=[0,1,0]){let i=t[0]-n[0],a=t[1]-n[1],o=t[2]-n[2],s=Math.hypot(i,a,o)||1;i/=s,a/=s,o/=s;let c=r[1]*o-r[2]*a,l=r[2]*i-r[0]*o,u=r[0]*a-r[1]*i;s=Math.hypot(c,l,u),s<1e-6&&(c=1,l=0,u=0,s=1),c/=s,l/=s,u/=s;let d=a*u-o*l,f=o*c-i*u,p=i*l-a*c;return e[0]=c,e[1]=d,e[2]=i,e[3]=0,e[4]=l,e[5]=f,e[6]=a,e[7]=0,e[8]=u,e[9]=p,e[10]=o,e[11]=0,e[12]=-(c*t[0]+l*t[1]+u*t[2]),e[13]=-(d*t[0]+f*t[1]+p*t[2]),e[14]=-(i*t[0]+a*t[1]+o*t[2]),e[15]=1,e},invert(e,t){let n=t[0],r=t[1],i=t[2],a=t[3],o=t[4],s=t[5],c=t[6],l=t[7],u=t[8],d=t[9],f=t[10],p=t[11],m=t[12],h=t[13],g=t[14],_=t[15],v=n*s-r*o,y=n*c-i*o,b=n*l-a*o,x=r*c-i*s,S=r*l-a*s,C=i*l-a*c,w=u*h-d*m,T=u*g-f*m,E=u*_-p*m,D=d*g-f*h,O=d*_-p*h,k=f*_-p*g,A=v*k-y*O+b*D+x*E-S*T+C*w;return A?(A=1/A,e[0]=(s*k-c*O+l*D)*A,e[1]=(i*O-r*k-a*D)*A,e[2]=(h*C-g*S+_*x)*A,e[3]=(f*S-d*C-p*x)*A,e[4]=(c*E-o*k-l*T)*A,e[5]=(n*k-i*E+a*T)*A,e[6]=(g*b-m*C-_*y)*A,e[7]=(u*C-f*b+p*y)*A,e[8]=(o*O-s*E+l*w)*A,e[9]=(r*E-n*O-a*w)*A,e[10]=(m*S-h*b+_*v)*A,e[11]=(d*b-u*S-p*v)*A,e[12]=(s*T-o*D-c*w)*A,e[13]=(n*D-r*T+i*w)*A,e[14]=(h*y-m*x-g*v)*A,e[15]=(u*x-d*y+f*v)*A,e):null},compose(e,t,n,r){let[i,a,o,s]=[n[0],n[1],n[2],n[3]],c=i+i,l=a+a,u=o+o,d=i*c,f=i*l,p=i*u,m=a*l,h=a*u,g=o*u,_=s*c,v=s*l,y=s*u;return e[0]=(1-(m+g))*r[0],e[1]=(f+y)*r[0],e[2]=(p-v)*r[0],e[3]=0,e[4]=(f-y)*r[1],e[5]=(1-(d+g))*r[1],e[6]=(h+_)*r[1],e[7]=0,e[8]=(p+v)*r[2],e[9]=(h-_)*r[2],e[10]=(1-(d+m))*r[2],e[11]=0,e[12]=t[0],e[13]=t[1],e[14]=t[2],e[15]=1,e},transformPoint(e,t){let n=t[0],r=t[1],i=t[2],a=e[3]*n+e[7]*r+e[11]*i+e[15]||1;return[(e[0]*n+e[4]*r+e[8]*i+e[12])/a,(e[1]*n+e[5]*r+e[9]*i+e[13])/a,(e[2]*n+e[6]*r+e[10]*i+e[14])/a]},transformDirection(e,t){let n=t[0],r=t[1],i=t[2];return[e[0]*n+e[4]*r+e[8]*i,e[1]*n+e[5]*r+e[9]*i,e[2]*n+e[6]*r+e[10]*i]},getTranslation(e){return[e[12],e[13],e[14]]},maxScale(e){return Math.sqrt(Math.max(e[0]*e[0]+e[1]*e[1]+e[2]*e[2],e[4]*e[4]+e[5]*e[5]+e[6]*e[6],e[8]*e[8]+e[9]*e[9]+e[10]*e[10]))}},B={identity:()=>[0,0,0,1],fromEuler(e){let t=Math.cos(e[0]/2),n=Math.sin(e[0]/2),r=Math.cos(e[1]/2),i=Math.sin(e[1]/2),a=Math.cos(e[2]/2),o=Math.sin(e[2]/2);return[n*r*a+t*i*o,t*i*a-n*r*o,t*r*o+n*i*a,t*r*a-n*i*o]},fromAxisAngle(e,t){let n=Math.sin(t/2),r=Math.hypot(e[0],e[1],e[2])||1;return[e[0]/r*n,e[1]/r*n,e[2]/r*n,Math.cos(t/2)]},fromAxes(e,t,n){let r=e[0],i=e[1],a=e[2],o=t[0],s=t[1],c=t[2],l=n[0],u=n[1],d=n[2],f=r+s+d;if(f>0){let e=.5/Math.sqrt(f+1);return[(c-u)*e,(l-a)*e,(i-o)*e,.25/e]}if(r>s&&r>d){let e=2*Math.sqrt(1+r-s-d);return[.25*e,(o+i)/e,(l+a)/e,(c-u)/e]}if(s>d){let e=2*Math.sqrt(1+s-r-d);return[(o+i)/e,.25*e,(u+c)/e,(l-a)/e]}let p=2*Math.sqrt(1+d-r-s);return[(l+a)/p,(u+c)/p,.25*p,(i-o)/p]},multiply(e,t){let[n,r,i,a]=[e[0],e[1],e[2],e[3]],[o,s,c,l]=[t[0],t[1],t[2],t[3]];return[n*l+a*o+r*c-i*s,r*l+a*s+i*o-n*c,i*l+a*c+n*s-r*o,a*l-n*o-r*s-i*c]}},V=class{name=``;position=[0,0,0];rotation=[0,0,0];quaternion=null;scale=[1,1,1];visible=!0;matrix=null;worldMatrix=z.create();localMatrix=z.create();parent=null;children=[];onFrame=null;userData={};disposers=[];add(...e){for(let t of e)t&&(t.parent?.remove(t),t.parent=this,this.children.push(t));return this}remove(...e){for(let t of e){let e=this.children.indexOf(t);e>=0&&(this.children.splice(e,1),t.parent=null)}return this}traverse(e){if(e(this)!==!1)for(let t of this.children)t.traverse(e)}find(e){let t;return this.traverse(n=>(!t&&n.name===e&&(t=n),!t)),t}updateWorld(e){this.matrix?z.copy(this.localMatrix,this.matrix):z.compose(this.localMatrix,this.position,this.quaternion??B.fromEuler(this.rotation),this.scale),e?z.multiply(this.worldMatrix,e,this.localMatrix):z.copy(this.worldMatrix,this.localMatrix);for(let e of this.children)e.updateWorld(this.worldMatrix)}lookAt(t,n=[0,1,0]){let r=this.worldPosition,i=e.normalize(e.sub(t,r)),a=Math.abs(e.dot(i,n))>.999?[0,0,1]:n,o=e.normalize(e.cross(a,i)),s=e.cross(i,o);return this.quaternion=B.fromAxes(o,s,i),this}get worldPosition(){return z.getTranslation(this.worldMatrix)}own(e){e&&this.disposers.push(e)}dispose(){for(let e of this.disposers)e();this.disposers=[];for(let e of this.children)e.dispose()}},ke=class extends V{};function Ae(e){let t=Math.min(25e3,Math.max(1667,e)),n=t<=4e3?-266123900/t**3-234358.9/t**2+877.6956/t+.17991:-3025846900/t**3+2107037.9/t**2+222.6347/t+.24039,r=t<=2222?-1.1063814*n**3-1.3481102*n**2+2.18555832*n-.20219683:t<=4e3?-.9549476*n**3-1.37418593*n**2+2.09137015*n-.16748867:3.081758*n**3-5.8733867*n**2+3.75112997*n-.37001483,a=n/r,o=(1-n-r)/r,s=3.2404542*a-1.5371385-.4985314*o,c=-.969266*a+1.8760108+.041556*o,l=.0556434*a-.2040259+1.0572252*o;s=Math.max(0,s),c=Math.max(0,c),l=Math.max(0,l);let u=.2126*s+.7152*c+.0722*l||1;return new i(s/u,c/u,l/u)}var H=class extends V{color=new i(1,1,1);intensity=1;castShadow=!1;layers=1;shadow={mapSize:1024,bias:1,normalBias:1.5,cascades:3,distance:0,fov:120,softness:1};set temperature(e){this.color=Ae(e)}setColor(e){return this.color=i.from(e),this}},je=class extends H{kind=`directional`;target=[0,0,0];angle=2.5;constructor(e=`#ffffff`,t=3){super(),this.color=i.from(e),this.intensity=t,this.position=[3,6,4],this.castShadow=!0,this.shadow.mapSize=2048}get direction(){let e=this.worldPosition,t=[e[0]-this.target[0],e[1]-this.target[1],e[2]-this.target[2]],n=Math.hypot(...t)||1;return[t[0]/n,t[1]/n,t[2]/n]}},Me=class extends H{kind=`point`;range=0;radius=.05;constructor(e=`#ffffff`,t=5,n=0){super(),this.color=i.from(e),this.intensity=t,this.range=n}},Ne=class extends H{kind=`spot`;target=[0,0,0];angle=30;penumbra=.3;range=0;radius=.05;constructor(e=`#ffffff`,t=20){super(),this.color=i.from(e),this.intensity=t,this.position=[0,4,0],this.castShadow=!0}},Pe=class extends H{kind=`rect`;target=[0,0,0];width=1;height=1;range=0;constructor(e=`#ffffff`,t=4,n=1,r=1){super(),this.color=i.from(e),this.intensity=t,this.width=n,this.height=r,this.position=[0,3,2]}};function Fe(e){if(e.range>0)return e.range;let t=e.intensity*Math.max(e.color.r,e.color.g,e.color.b);return Math.min(200,Math.max(.5,Math.sqrt(t/.004)))}var U=class extends V{geometry;material;castShadow=!0;receiveShadow=!0;lightMask=4294967295;renderOrder=0;onClick=null;onPointerEnter=null;onPointerLeave=null;onPointerMove=null;gpu=null;beforeRender=null;constructor(e,t){super(),this.geometry=e,this.material=t}get interactive(){return!!(this.onClick||this.onPointerEnter||this.onPointerLeave||this.onPointerMove)}dispose(){super.dispose(),this.gpu?.buffer?.destroy(),this.gpu=null}},W=class extends U{count;data;dirty=!0;sphereCache=null;constructor(e,t,n){super(e,t),this.count=n,this.data=new Float32Array(n*20);let r=z.create();for(let e=0;e<n;e++)this.data.set(r,e*20),this.data.set([1,1,1,1],e*20+16)}setMatrixAt(e,t){for(let n=0;n<16;n++)this.data[e*20+n]=t[n];this.dirty=!0,this.sphereCache=null}setTransformAt(e,t,n=[0,0,0],r=1){let i=n.length===4?n:B.fromEuler(n),a=typeof r==`number`?[r,r,r]:r,o=z.compose(Ie,t,i,a);this.setMatrixAt(e,o)}setColorAt(e,t,n=1){let r=i.from(t);this.data[e*20+16]=r.r,this.data[e*20+17]=r.g,this.data[e*20+18]=r.b,this.data[e*20+19]=n,this.dirty=!0}getMatrixAt(e){return this.data.subarray(e*20,e*20+16)}get boundingSphere(){if(this.sphereCache)return this.sphereCache;let e=this.geometry.boundingSphere,t=[1/0,1/0,1/0],n=[-1/0,-1/0,-1/0],r=0;for(let i=0;i<this.count;i++){let a=this.getMatrixAt(i),o=z.transformPoint(a,e.center);r=Math.max(r,e.radius*z.maxScale(a));for(let e=0;e<3;e++)t[e]=Math.min(t[e],o[e]),n[e]=Math.max(n[e],o[e])}let i=[(t[0]+n[0])/2,(t[1]+n[1])/2,(t[2]+n[2])/2],a=Math.hypot(n[0]-i[0],n[1]-i[1],n[2]-i[2])+r;return this.sphereCache={center:i,radius:a},this.sphereCache}},Ie=z.create(),Le=class extends V{fov=40;near=.05;far=500;target=[0,0,0];up=[0,1,0];aspect=1;view=z.create();projection=z.create();viewProjection=z.create();inverseViewProjection=z.create();constructor(e=40){super(),this.fov=e,this.position=[3,2.2,4.5]}updateMatrices(e){this.aspect=e,z.lookAt(this.view,this.worldPosition,this.target,this.up),z.perspective(this.projection,this.fov*Math.PI/180,e,this.near,this.far),z.multiply(this.viewProjection,this.projection,this.view),z.invert(this.inverseViewProjection,this.viewProjection)}},G=null,Re=class extends Error{constructor(e){super(`[lucent] WebGPU is not available: ${e}`),this.name=`WebGPUUnsupportedError`}},ze=()=>typeof navigator<`u`&&`gpu`in navigator;function Be(){return G||(G=(async()=>{if(!ze())throw new Re(`this browser has no navigator.gpu`);let e=await navigator.gpu.requestAdapter({powerPreference:`high-performance`});if(!e)throw new Re(`no GPU adapter was found`);let t=await e.requestDevice();return t.addEventListener(`uncapturederror`,e=>{console.error(`[lucent] GPU error:`,e.error.message)}),t.lost.then(e=>{console.warn(`[lucent] GPU device lost:`,e.message),G=null}),t})(),G.catch(()=>G=null),G)}var K={x:16,y:9,z:24,max:96},q=`
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  proj: mat4x4f,
  invViewProj: mat4x4f,
  invProj: mat4x4f,
  cameraPos: vec4f,    // w: time
  resolution: vec4f,   // w, h, 1/w, 1/h
  env: vec4f,          // intensity, cos(-rotation), sin(-rotation), roughness levels - 1
  bg: vec4f,           // rgb, w: 0 environment / 1 color / 2 transparent
  bgParams: vec4f,     // blur, intensity, ground y, ground radius (0 = no ground)
  ground: vec4f,       // rgb, roughness
  fog: vec4f,          // rgb, density
  cluster: vec4f,      // near, far, slice scale, slice bias
  clusterDims: vec4u,  // x, y, z, max lights per cluster
  counts: vec4u,       // directional lights, total lights, ao on, -
  cascades: vec4f,     // cascade far distances (view depth)
  aoParams: vec4f,     // ao intensity, floor-to-sky sweep height (dir.y), -, -
}
struct Light {
  position: vec3f, kind: u32,      // 0 directional, 1 point, 2 spot, 3 rect
  direction: vec3f, range: f32,    // dir: toward light; spot/rect: where it points
  color: vec3f, size: f32,         // radiance/intensity; dir: tan(angular radius), point/spot: radius
  right: vec3f, mask: u32,         // rect tangent; light-linking layers
  spot: vec2f, area: vec2f,        // cos outer, cos inner; rect half width, half height
  shadow: i32, shadowCount: u32, softness: f32, pad: f32,
}
struct ShadowView {
  viewProj: mat4x4f,
  a: vec4f,   // layer, type (0 ortho, 1 perspective), near, far
  b: vec4f,   // ortho width | tan(half fov), light size, depth bias (NDC), normal bias (texels)
}
struct Object {
  model: mat4x4f,
  color: vec4f,
  emissive: vec4f,   // w: fog on
  pbr: vec4f,        // roughness, metalness, clearcoat, clearcoat roughness
  params: vec4f,     // env intensity, normal scale, ao from orm, specular intensity
  uvRepeat: vec4f,
  mask: vec4u,       // light mask, receive shadow, -, -
  custom: array<vec4f, 8>,
}
struct Instance { model: mat4x4f, color: vec4f }
`,J=`
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> lights: array<Light>;
@group(0) @binding(2) var<storage, read> shadowViews: array<ShadowView>;
@group(0) @binding(3) var<storage, read> clusterCounts: array<u32>;
@group(0) @binding(4) var<storage, read> clusterIndices: array<u32>;
@group(0) @binding(5) var<storage, read> shCoeffs: array<vec4f, 9>;
@group(0) @binding(6) var sunShadows: texture_depth_2d_array;
@group(0) @binding(7) var localShadows: texture_depth_2d_array;
@group(0) @binding(8) var shadowCmp: sampler_comparison;
@group(0) @binding(9) var envCube: texture_cube<f32>;
@group(0) @binding(10) var envSampler: sampler;
@group(0) @binding(11) var dfgLut: texture_2d<f32>;
@group(0) @binding(12) var aoTex: texture_2d<f32>;
@group(0) @binding(13) var clampSampler: sampler;
`,Ve=`
@group(0) @binding(14) var<uniform> shadowCam: mat4x4f;
`,He=`
@group(1) @binding(0) var<uniform> object: Object;
@group(1) @binding(1) var<storage, read> instances: array<Instance>;
@group(1) @binding(2) var mapTex: texture_2d<f32>;
@group(1) @binding(3) var normalTex: texture_2d<f32>;
@group(1) @binding(4) var ormTex: texture_2d<f32>;
@group(1) @binding(5) var emissiveTex: texture_2d<f32>;
@group(1) @binding(6) var texSampler: sampler;
`,Ue=`
const PI = 3.14159265359;

fn lc_rotY(d: vec3f) -> vec3f {
  let c = frame.env.y;
  let s = frame.env.z;
  return vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

/** Prefiltered radiance for a perceptual roughness. */
fn lc_envRadiance(R: vec3f, rough: f32) -> vec3f {
  return textureSampleLevel(envCube, envSampler, lc_rotY(R), rough * frame.env.w).rgb;
}

/** Irradiance / PI from L2 spherical harmonics. */
fn lc_irradiance(N0: vec3f) -> vec3f {
  let n = lc_rotY(N0);
  let c = shCoeffs;
  let e = c[0].rgb * 0.282095
    + c[1].rgb * 0.488603 * n.y + c[2].rgb * 0.488603 * n.z + c[3].rgb * 0.488603 * n.x
    + c[4].rgb * 1.092548 * n.x * n.y + c[5].rgb * 1.092548 * n.y * n.z
    + c[6].rgb * 0.315392 * (3.0 * n.z * n.z - 1.0)
    + c[7].rgb * 1.092548 * n.x * n.z + c[8].rgb * 0.546274 * (n.x * n.x - n.y * n.y);
  return max(e, vec3f(0.0));
}

/** Approximate lit floor color, for the studio sweep behind the real floor. */
fn lc_groundLit() -> vec3f {
  var e = lc_irradiance(vec3f(0.0, 1.0, 0.0)) * frame.env.x;
  for (var i = 0u; i < frame.counts.x; i++) {
    let l = lights[i];
    e += l.color * saturate(l.direction.y) / PI;
  }
  return frame.ground.rgb * e;
}

fn lc_background(dir: vec3f) -> vec3f {
  if (frame.bg.w > 0.5) { return frame.bg.rgb; }
  let sky = lc_envRadiance(dir, frame.bgParams.x) * frame.bgParams.y * frame.env.x;
  if (frame.bgParams.w <= 0.0) { return sky; }
  // With a floor, the backdrop blends from floor color into the sky: a tall studio sweep, or a near-flat
  // horizon outdoors (the environment's sweep height, in dir.y).
  let sweep = max(frame.aoParams.y, 0.01);
  let t = smoothstep(-0.08 * sweep, sweep, dir.y);
  return mix(lc_groundLit(), sky, t * t * (3.0 - 2.0 * t));
}

fn lc_fog(col: vec3f, P: vec3f) -> vec3f {
  if (frame.fog.w <= 0.0) { return col; }
  let d = distance(P, frame.cameraPos.xyz);
  return mix(frame.fog.rgb, col, exp(-d * frame.fog.w));
}
`,We=`
fn lc_ign(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

fn lc_vogel(i: u32, n: u32, rot: f32) -> vec2f {
  let fi = f32(i);
  let r = sqrt((fi + 0.5) / f32(n));
  let a = fi * 2.39996323 + rot;
  return vec2f(cos(a), sin(a)) * r;
}

fn lc_linearDepth(z: f32, sv: ShadowView) -> f32 {
  let n = sv.a.z;
  let f = sv.a.w;
  if (sv.a.y < 0.5) { return n + z * (f - n); }
  return n * f / (f - z * (f - n));
}

fn lc_shadowLoad(local: bool, layer: i32, uv: vec2f) -> f32 {
  if (local) {
    let s = vec2i(textureDimensions(localShadows));
    return textureLoad(localShadows, clamp(vec2i(uv * vec2f(s)), vec2i(0), s - 1), layer, 0);
  }
  let s = vec2i(textureDimensions(sunShadows));
  return textureLoad(sunShadows, clamp(vec2i(uv * vec2f(s)), vec2i(0), s - 1), layer, 0);
}

fn lc_shadowCompare(local: bool, layer: i32, uv: vec2f, z: f32) -> f32 {
  if (local) { return textureSampleCompareLevel(localShadows, shadowCmp, uv, layer, z); }
  return textureSampleCompareLevel(sunShadows, shadowCmp, uv, layer, z);
}

/**
 * Percentage-closer soft shadows: search for blockers, estimate the penumbra
 * from the light's physical size, then filter. Shadows are sharp where an
 * object touches the ground and soften with distance.
 */
fn lc_pcss(index: u32, local: bool, P: vec3f, N: vec3f, L: vec3f, fragXY: vec2f, softness: f32) -> f32 {
  let sv = shadowViews[index];
  let layer = i32(sv.a.x);
  let ortho = sv.a.y < 0.5;
  var size: f32;
  if (local) { size = f32(textureDimensions(localShadows).x); } else { size = f32(textureDimensions(sunShadows).x); }
  let texel = 1.0 / size;

  // Normal offset, in world units of one shadow texel at this point.
  let c0 = sv.viewProj * vec4f(P, 1.0);
  var texelWorld = sv.b.x * texel;
  if (!ortho) { texelWorld = 2.0 * c0.w * sv.b.x * texel; }
  let NoL = saturate(dot(N, L));
  let offset = N * texelWorld * sv.b.w * (1.0 - NoL * 0.75);
  let clip = sv.viewProj * vec4f(P + offset, 1.0);
  let ndc = clip.xyz / clip.w;
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || ndc.z > 1.0 || ndc.z < 0.0) { return 1.0; }
  let zRef = ndc.z - sv.b.z;
  let dR = lc_linearDepth(ndc.z, sv);
  let lightSize = sv.b.y * softness;
  let rot = lc_ign(fragXY) * 6.2831853;

  // 1. Blocker search.
  var search: f32;
  if (ortho) { search = lightSize * (dR - sv.a.z) / sv.b.x; }
  else { search = lightSize * (dR - sv.a.z) / (dR * 2.0 * sv.a.z * sv.b.x); }
  search = clamp(search, texel * 2.0, texel * 40.0);
  var blockers = 0.0;
  var sumB = 0.0;
  for (var i = 0u; i < 16u; i++) {
    let d = lc_shadowLoad(local, layer, uv + lc_vogel(i, 16u, rot) * search);
    if (d < zRef) {
      sumB += lc_linearDepth(d, sv);
      blockers += 1.0;
    }
  }
  if (blockers < 1.0) { return 1.0; }
  let dB = sumB / blockers;

  // 2. Penumbra from similar triangles, 3. filter.
  var pen: f32;
  if (ortho) { pen = lightSize * (dR - dB) / sv.b.x; }
  else { pen = lightSize * (dR - dB) / max(dB, 1e-4) / (2.0 * dR * sv.b.x); }
  let radius = clamp(pen, texel * 1.25, texel * 56.0);
  var sum = 0.0;
  for (var i = 0u; i < 24u; i++) {
    sum += lc_shadowCompare(local, layer, uv + lc_vogel(i, 24u, rot + 1.7) * radius, zRef);
  }
  return sum / 24.0;
}

/** Cascaded sun shadows, blended across cascade borders and faded out at the end. */
fn lc_dirShadow(l: Light, P: vec3f, N: vec3f, fragXY: vec2f) -> f32 {
  let viewZ = -(frame.view * vec4f(P, 1.0)).z;
  let count = l.shadowCount;
  var ci = 0u;
  for (; ci < count; ci++) {
    if (viewZ < frame.cascades[ci]) { break; }
  }
  if (ci >= count) { return 1.0; }
  let base = u32(l.shadow);
  let s0 = lc_pcss(base + ci, false, P, N, l.direction, fragXY, l.softness);
  let end = frame.cascades[ci];
  var start = 0.0;
  if (ci > 0u) { start = frame.cascades[ci - 1u]; }
  let t = smoothstep(end - (end - start) * 0.12, end, viewZ);
  if (t <= 0.0) { return s0; }
  if (ci + 1u < count) { return mix(s0, lc_pcss(base + ci + 1u, false, P, N, l.direction, fragXY, l.softness), t); }
  return mix(s0, 1.0, t);
}

fn lc_pointFace(d: vec3f) -> u32 {
  let a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { return select(1u, 0u, d.x > 0.0); }
  if (a.y >= a.z) { return select(3u, 2u, d.y > 0.0); }
  return select(5u, 4u, d.z > 0.0);
}
`,Ge=`
struct Surf {
  albedo: vec3f,
  alpha: f32,
  rough: f32,
  metal: f32,
  emissive: vec3f,
  N: vec3f,
  ao: f32,
  cc: f32,
  ccRough: f32,
  specular: f32,
}

struct Ctx {
  N: vec3f,
  V: vec3f,
  NoV: f32,
  f0: vec3f,
  diff: vec3f,
  a: f32,
  comp: vec3f,   // multiple-scattering energy compensation for direct light
  cc: f32,
  ccA: f32,
}

fn lc_D(NoH: f32, a: f32) -> f32 {
  let a2 = a * a;
  let f = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * f * f + 1e-7);
}

fn lc_Vis(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl + 1e-5);
}

fn lc_F(f0: vec3f, VoH: f32) -> vec3f {
  return f0 + (vec3f(1.0) - f0) * pow(1.0 - VoH, 5.0);
}

/** Specular lobe toward Ls, with an (optionally widened) roughness. */
fn lc_spec(c: Ctx, Ls: vec3f, a: f32) -> vec3f {
  let H = normalize(c.V + Ls);
  let NoL = saturate(dot(c.N, Ls));
  let NoH = saturate(dot(c.N, H));
  let VoH = saturate(dot(c.V, H));
  return lc_D(NoH, a) * lc_Vis(c.NoV, NoL, a) * lc_F(c.f0, VoH) * c.comp;
}

/**
 * Light arriving with irradiance E (already including the cosine term).
 * Diffuse uses the light's true direction; specular uses Ls, the most
 * representative point on the light's surface, with energy normalization.
 */
fn lc_lobe(c: Ctx, Ls: vec3f, E: vec3f, aSpec: f32) -> vec3f {
  let norm = (c.a * c.a) / (aSpec * aSpec);
  var out = (c.diff / PI + lc_spec(c, Ls, c.a) * norm) * E;
  if (c.cc > 0.0) {
    let H = normalize(c.V + Ls);
    let VoH = saturate(dot(c.V, H));
    let Fc = (0.04 + 0.96 * pow(1.0 - VoH, 5.0)) * c.cc;
    let NoL = saturate(dot(c.N, Ls));
    let ccSpec = lc_D(saturate(dot(c.N, H)), c.ccA) * lc_Vis(c.NoV, NoL, c.ccA) * Fc;
    out = out * (1.0 - Fc) + ccSpec * E;
  }
  return out;
}

fn lc_window(d2: f32, range: f32) -> f32 {
  let r = d2 / (range * range);
  let w = saturate(1.0 - r * r);
  return w * w;
}

/** Sphere light: representative point on the sphere for the reflection ray. */
fn lc_sphereLight(c: Ctx, l: Light, P: vec3f, R: vec3f) -> vec3f {
  let toL = l.position - P;
  let d2 = max(dot(toL, toL), 1e-6);
  let dist = sqrt(d2);
  let Ld = toL / dist;
  let NoL = saturate(dot(c.N, Ld));
  if (NoL <= 0.0 && l.size <= 0.0) { return vec3f(0.0); }
  var atten = lc_window(d2, l.range) / max(d2, l.size * l.size);
  if (l.kind == 2u) {
    let cd = dot(-Ld, l.direction);
    let t = saturate((cd - l.spot.x) / max(l.spot.y - l.spot.x, 1e-4));
    atten *= t * t;
  }
  if (atten <= 0.0) { return vec3f(0.0); }
  let centerToRay = dot(toL, R) * R - toL;
  let closest = toL + centerToRay * saturate(l.size / max(length(centerToRay), 1e-5));
  let Ls = normalize(closest);
  let aSpec = saturate(c.a + l.size / (2.0 * dist));
  return lc_lobe(c, Ls, l.color * atten * NoL, aSpec);
}

/** Directional light with an angular size (a disk, like the sun). */
fn lc_diskLight(c: Ctx, l: Light, R: vec3f) -> vec3f {
  let D = l.direction;
  let NoL = saturate(dot(c.N, D));
  if (NoL <= 0.0) { return vec3f(0.0); }
  let sinA = l.size / sqrt(1.0 + l.size * l.size);
  let cosA = sqrt(1.0 - sinA * sinA);
  let DoR = dot(D, R);
  let S = R - DoR * D;
  var Ls = R;
  if (DoR < cosA) { Ls = normalize(cosA * D + normalize(S + vec3f(1e-6)) * sinA); }
  let aSpec = saturate(c.a + sinA * 0.5);
  return lc_lobe(c, Ls, l.color * NoL, aSpec);
}

fn lc_edge(v1: vec3f, v2: vec3f, N: vec3f) -> f32 {
  let x = clamp(dot(v1, v2), -0.9999, 0.9999);
  let theta = acos(x);
  let cr = cross(v1, v2);
  return theta * dot(normalize(cr + vec3f(1e-7)), N);
}

/** Rectangular area light: exact Lambert form factor for diffuse, representative point for specular. */
fn lc_rectLight(c: Ctx, l: Light, P: vec3f, R: vec3f) -> vec3f {
  let n = l.direction;
  if (dot(P - l.position, n) <= 0.0) { return vec3f(0.0); }
  let up = cross(n, l.right);
  let ex = l.right * l.area.x;
  let ey = up * l.area.y;
  let p0 = normalize(l.position - ex - ey - P);
  let p1 = normalize(l.position + ex - ey - P);
  let p2 = normalize(l.position + ex + ey - P);
  let p3 = normalize(l.position - ex + ey - P);
  // Corners run counter-clockwise as seen from the lit side, which makes the edge sum negative.
  let ff = max(0.0, -(lc_edge(p0, p1, c.N) + lc_edge(p1, p2, c.N) + lc_edge(p2, p3, c.N) + lc_edge(p3, p0, c.N)) / (2.0 * PI));
  if (ff <= 0.0) { return vec3f(0.0); }
  let toC = l.position - P;
  let d2 = max(dot(toC, toC), 1e-6);
  let atten = lc_window(d2, l.range);
  // Representative point: where the reflection ray meets the light's plane, clamped to the rectangle.
  let denom = dot(R, n);
  var rp = l.position;
  if (denom < -1e-4) {
    let t = dot(l.position - P, n) / denom;
    let hit = P + R * max(t, 0.0) - l.position;
    rp = l.position + l.right * clamp(dot(hit, l.right), -l.area.x, l.area.x) + up * clamp(dot(hit, up), -l.area.y, l.area.y);
  }
  let Ls = normalize(rp - P);
  let aSpec = saturate(c.a + sqrt(l.area.x * l.area.y) / (2.0 * sqrt(d2)));
  return lc_lobe(c, Ls, l.color * PI * ff * atten, aSpec);
}

fn lc_clusterIndex(fragXY: vec2f, viewZ: f32) -> u32 {
  let dims = frame.clusterDims;
  let x = min(u32(fragXY.x * f32(dims.x) * frame.resolution.z), dims.x - 1u);
  let y = min(u32(fragXY.y * f32(dims.y) * frame.resolution.w), dims.y - 1u);
  let z = u32(clamp(log(max(viewZ, 1e-4)) * frame.cluster.z + frame.cluster.w, 0.0, f32(dims.z - 1u)));
  return x + y * dims.x + z * dims.x * dims.y;
}

fn lc_specularOcclusion(NoV: f32, ao: f32, a: f32) -> f32 {
  return saturate(pow(NoV + ao, exp2(-16.0 * a - 1.0)) - 1.0 + ao);
}

/**
 * Full shading: every light (cluster-culled), PCSS shadows, image-based
 * lighting with multiple-scattering compensation, clearcoat and AO.
 * Ng is the geometric normal (used to offset shadow lookups).
 */
fn lc_shade(s: Surf, P: vec3f, V: vec3f, Ng: vec3f, fragXY: vec2f, mask: u32, receive: bool, envI: f32) -> vec3f {
  var c: Ctx;
  c.N = s.N;
  c.V = V;
  c.NoV = max(dot(s.N, V), 1e-4);
  let rough = clamp(s.rough, 0.03, 1.0);
  c.a = rough * rough;
  c.f0 = mix(vec3f(0.04 * s.specular), s.albedo, s.metal);
  c.diff = s.albedo * (1.0 - s.metal);
  c.cc = s.cc;
  c.ccA = max(s.ccRough * s.ccRough, 0.002);
  let dfg = textureSampleLevel(dfgLut, clampSampler, vec2f(c.NoV, rough), 0.0).xy;
  let Ess = dfg.x + dfg.y;
  c.comp = 1.0 + c.f0 * (1.0 / max(Ess, 1e-3) - 1.0);
  let R = reflect(-V, s.N);

  // Screen-space ambient occlusion (indirect light only).
  var ao = s.ao;
  if (frame.counts.z > 0u) {
    let ssao = textureSampleLevel(aoTex, clampSampler, fragXY * frame.resolution.zw, 0.0).r;
    ao = min(ao, mix(1.0, ssao, frame.aoParams.x));
  }

  var col = vec3f(0.0);

  // Directional lights (not clustered).
  for (var i = 0u; i < frame.counts.x; i++) {
    let l = lights[i];
    if ((l.mask & mask) == 0u) { continue; }
    var sh = 1.0;
    if (receive && l.shadow >= 0) { sh = lc_dirShadow(l, P, Ng, fragXY); }
    if (sh > 0.0) { col += lc_diskLight(c, l, R) * sh; }
  }

  // Local lights from this pixel's cluster.
  let viewZ = -(frame.view * vec4f(P, 1.0)).z;
  let ci = lc_clusterIndex(fragXY, viewZ);
  let n = min(clusterCounts[ci], frame.clusterDims.w);
  for (var j = 0u; j < n; j++) {
    let l = lights[clusterIndices[ci * frame.clusterDims.w + j]];
    if ((l.mask & mask) == 0u) { continue; }
    var contrib: vec3f;
    if (l.kind == 3u) { contrib = lc_rectLight(c, l, P, R); }
    else { contrib = lc_sphereLight(c, l, P, R); }
    if (receive && l.shadow >= 0 && any(contrib > vec3f(0.0))) {
      var view = u32(l.shadow);
      var Ldir = normalize(l.position - P);
      if (l.kind == 1u) { view += lc_pointFace(P - l.position); }
      contrib *= lc_pcss(view, true, P, Ng, Ldir, fragXY, l.softness);
    }
    col += contrib;
  }

  // Image-based lighting with multiple scattering (Fdez-Aguera 2019).
  let k = envI * frame.env.x;
  let Rd = normalize(mix(s.N, R, (1.0 - c.a) * (sqrt(1.0 - c.a) + c.a)));
  let radiance = lc_envRadiance(Rd, rough);
  let irr = lc_irradiance(s.N);
  let FssEss = c.f0 * dfg.x + dfg.y;
  let Ems = 1.0 - Ess;
  let Favg = c.f0 + (1.0 - c.f0) / 21.0;
  let Fms = FssEss * Favg / (1.0 - Ems * Favg);
  let specAO = lc_specularOcclusion(c.NoV, ao, c.a);
  let horizon = saturate(1.0 + dot(R, Ng));
  var indirect = FssEss * radiance * specAO * horizon * horizon
    + (Fms * Ems + c.diff * (1.0 - FssEss - Fms * Ems)) * irr * ao;
  if (s.cc > 0.0) {
    let Fc = (0.04 + 0.96 * pow(1.0 - c.NoV, 5.0)) * s.cc;
    indirect = indirect * (1.0 - Fc) + lc_envRadiance(reflect(-V, s.N), s.ccRough) * Fc * specAO;
  }
  col += indirect * k;
  return col + s.emissive;
}

fn lc_perturb(N: vec3f, dp1: vec3f, dp2: vec3f, duv1: vec2f, duv2: vec2f, mapN: vec3f) -> vec3f {
  let dp2perp = cross(dp2, N);
  let dp1perp = cross(N, dp1);
  let T = dp2perp * duv1.x + dp1perp * duv2.x;
  let B = dp2perp * duv1.y + dp1perp * duv2.y;
  let m = max(dot(T, T), dot(B, B));
  if (m < 1e-12) { return N; }
  let invmax = inverseSqrt(m);
  return normalize(mat3x3f(T * invmax, B * invmax, N) * mapN);
}

/** Specular anti-aliasing (Tokuyoshi & Kaplanyan): widen roughness where normals vary within a pixel. */
fn lc_specularAA(rough: f32, dndx: vec3f, dndy: vec3f) -> f32 {
  let variance = 0.25 * (dot(dndx, dndx) + dot(dndy, dndy));
  let kernel = min(2.0 * variance, 0.18);
  let a = rough * rough;
  return sqrt(sqrt(saturate(a * a + kernel)));
}
`,Y=`
struct FsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs_fullscreen(@builtin(vertex_index) i: u32) -> FsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: FsOut;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
`,Ke=`
${q}
${J}
${Ue}
${Y}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let w = frame.invViewProj * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(w.xyz / w.w - frame.cameraPos.xyz);
  return vec4f(lc_background(dir), 1.0);
}
`,qe=`
${q}
${J}
${Ue}
${We}
${Ge}
struct GOut { @builtin(position) clip: vec4f, @location(0) world: vec3f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> GOut {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let c = corners[i] * frame.bgParams.w * 1.05;
  let world = vec3f(c.x, frame.bgParams.z, c.y);
  var o: GOut;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  o.world = world;
  return o;
}
@fragment fn fs(in: GOut) -> @location(0) vec4f {
  let P = in.world;
  let N = vec3f(0.0, 1.0, 0.0);
  let V = normalize(frame.cameraPos.xyz - P);
  let d = length(P.xz) / frame.bgParams.w;
  let fade = smoothstep(0.2, 1.0, d);
  var s: Surf;
  s.albedo = frame.ground.rgb;
  s.alpha = 1.0;
  s.rough = frame.ground.w;
  s.metal = 0.0;
  s.emissive = vec3f(0.0);
  s.N = N;
  s.ao = 1.0;
  s.cc = 0.0;
  s.ccRough = 0.0;
  s.specular = 0.5;
  if (frame.bg.w > 1.5) {
    // Transparent background: a shadow catcher. Compare lit vs unshadowed-by-geometry.
    var white = s;
    white.albedo = vec3f(1.0);
    let lit = lc_shade(white, P, V, N, in.clip.xy, 0xffffffffu, true, 1.0);
    let open = lc_shade(white, P, V, N, in.clip.xy, 0xffffffffu, false, 1.0);
    let ratio = dot(lit, vec3f(0.333)) / max(dot(open, vec3f(0.333)), 1e-4);
    return vec4f(0.0, 0.0, 0.0, saturate(1.0 - ratio) * (1.0 - fade) * 0.75);
  }
  var col = lc_shade(s, P, V, N, in.clip.xy, 0xffffffffu, true, 1.0);
  col = lc_fog(col, P);
  return vec4f(mix(col, lc_background(-V), fade), 1.0);
}
`,Je=`
${Y}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment fn fs(in: FsOut) -> @location(0) vec4f { return textureSample(src, samp, in.uv); }
`,Ye=class{device;mipPipelines=new Map;mipModule;linear;samplers=new Map;white;flatNormal;black;constructor(e){this.device=e,this.mipModule=e.createShaderModule({code:Je,label:`lucent mipmaps`}),this.linear=e.createSampler({minFilter:`linear`,magFilter:`linear`}),this.white=this.solid([255,255,255,255]),this.flatNormal=this.solid([128,128,255,255]),this.black=this.solid([0,0,0,0],`rgba16float`)}solid(e,t=`rgba8unorm`){let n=this.device.createTexture({size:[1,1],format:t,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});return t===`rgba8unorm`?this.device.queue.writeTexture({texture:n},new Uint8Array(e),{bytesPerRow:4},[1,1]):this.device.queue.writeTexture({texture:n},new Uint16Array(4),{bytesPerRow:8},[1,1]),n}sampler(e){let t=e?.options,n=!t||t.wrap===`repeat`?`repeat`:t.wrap===`mirror`?`mirror-repeat`:`clamp-to-edge`,r=!!t?.nearest,i=`${n}|${r}`,a=this.samplers.get(i);if(!a){let e=r?`nearest`:`linear`;a=this.device.createSampler({addressModeU:n,addressModeV:n,magFilter:e,minFilter:e,mipmapFilter:r?`nearest`:`linear`,maxAnisotropy:r?1:8}),this.samplers.set(i,a)}return a}get(e,t){if(!e)return t;if(e.gpu&&e.gpu.version===e.version&&e.gpu.device===this.device)return e.gpu.texture;e.gpu?.texture.destroy();let n=e.options.srgb?`rgba8unorm-srgb`:`rgba8unorm`,r=e.width,i=e.height,a=e.options.mipmaps?Math.floor(Math.log2(Math.max(r,i)))+1:1,o=this.device.createTexture({size:[r,i],format:n,mipLevelCount:a,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT}),s=e.source;return typeof ImageData<`u`&&s instanceof ImageData?this.device.queue.writeTexture({texture:o},s.data,{bytesPerRow:r*4},[r,i]):this.device.queue.copyExternalImageToTexture({source:s},{texture:o},[r,i]),a>1&&this.generateMips(o,n,a),e.gpu={texture:o,version:e.version,device:this.device},o}generateMips(e,t,n){let r=this.mipPipelines.get(t);r||(r=this.device.createRenderPipeline({layout:`auto`,vertex:{module:this.mipModule,entryPoint:`vs_fullscreen`},fragment:{module:this.mipModule,entryPoint:`fs`,targets:[{format:t}]},primitive:{topology:`triangle-list`}}),this.mipPipelines.set(t,r));let i=this.device.createCommandEncoder();for(let t=1;t<n;t++){let n=this.device.createBindGroup({layout:r.getBindGroupLayout(0),entries:[{binding:0,resource:e.createView({baseMipLevel:t-1,mipLevelCount:1})},{binding:1,resource:this.linear}]}),a=i.beginRenderPass({colorAttachments:[{view:e.createView({baseMipLevel:t,mipLevelCount:1}),loadOp:`clear`,storeOp:`store`,clearValue:[0,0,0,0]}]});a.setPipeline(r),a.setBindGroup(0,n),a.draw(3),a.end()}this.device.queue.submit([i.finish()])}};async function Xe(e){let t=await fetch(e);if(!t.ok)throw Error(`[lucent] couldn't load ${e}: ${t.status}`);return Ze(new Uint8Array(await t.arrayBuffer()))}function Ze(e){let t=0,n=()=>{let n=``;for(;t<e.length&&e[t]!==10;)n+=String.fromCharCode(e[t++]);return t++,n};if(!n().startsWith(`#?`))throw Error(`[lucent] not a Radiance .hdr file`);let r=``;for(let i=n();i!==``;i=n())if(i.startsWith(`FORMAT=`)&&(r=i.slice(7)),t>=e.length)throw Error(`[lucent] .hdr header has no end`);if(r&&r!==`32-bit_rle_rgbe`)throw Error(`[lucent] unsupported .hdr format ${r}`);let i=n().match(/^-Y (\d+) \+X (\d+)$/);if(!i)throw Error(`[lucent] only standard -Y +X oriented .hdr files are supported`);let a=+i[1],o=+i[2],s=new Uint8Array(o*a*4),c=new Uint8Array(o*4);for(let n=0;n<a;n++)if(!(o>=8&&o<32768&&e[t]===2&&e[t+1]===2&&(e[t+2]<<8|e[t+3])===o))s.set(e.subarray(t,t+o*4),n*o*4),t+=o*4;else{t+=4;for(let n=0;n<4;n++){let r=0;for(;r<o;){let i=e[t++];if(i>128){i-=128;let a=e[t++];for(let e=0;e<i;e++)c[r++*4+n]=a}else for(let a=0;a<i;a++)c[r++*4+n]=e[t++]}}s.set(c,n*o*4)}let l=new Float32Array(o*a*4);for(let e=0;e<o*a;e++){let t=s[e*4+3],n=t?2**(t-136):0;l[e*4]=s[e*4]*n,l[e*4+1]=s[e*4+1]*n,l[e*4+2]=s[e*4+2]*n,l[e*4+3]=1}return{width:o,height:a,data:l}}var Qe=new Float32Array(1),$e=new Uint32Array(Qe.buffer);function et(e){Qe[0]=e;let t=$e[0],n=t>>>16&32768,r=(t>>>23&255)-127+15,i=t&8388607;return r<=0?r<-10?n:(i|=8388608,n|(i>>14-r)+(i>>13-r&1)):r>=31?n|31743:(n|r<<10|i>>13)+(i>>12&1)}var tt=new WeakMap;function nt(e){if(tt.has(e))return tt.get(e);let{width:t,height:n,data:r}=e,i=e=>.2126*r[e*4]+.7152*r[e*4+1]+.0722*r[e*4+2],a=(e,r)=>{let i=((e+.5)/t-.5)*2*Math.PI,a=(.5-(r+.5)/n)*Math.PI;return[Math.cos(i)*Math.cos(a),Math.sin(a),Math.sin(i)*Math.cos(a)]},o=e=>2*Math.PI/t*(Math.PI/n)*Math.cos((.5-(e+.5)/n)*Math.PI),s=-1,c=0,l=0,u=0;for(let e=1;e<n-1;e++)for(let n=0;n<t;n++){let r=i(e*t+n);u+=r*o(e),r>s&&(i((e-1)*t+n)+i((e+1)*t+n)+i(e*t+(n+1)%t)+i(e*t+(n+t-1)%t)+r)/5>s*.5&&(s=r,c=n,l=e)}let d=a(c,l),f=u/(4*Math.PI),p=Math.max(f*6,s*.01),m=Math.cos(20*Math.PI/180),h=0,g=0,_=0,v=[0,0,0],y=[0,0,0];for(let e=0;e<n;e++){let n=o(e);for(let o=0;o<t;o++){let s=e*t+o,c=i(s),l=a(o,e),u=l[0]*d[0]+l[1]*d[1]+l[2]*d[2];if(u>0&&(_+=c*u*n),!(c<p||u<m)){h+=c*n,g+=n;for(let e=0;e<3;e++)v[e]+=r[s*4+e]*n,y[e]+=l[e]*c*n}}}let b=h/Math.max(_,1e-6),x=null;if(h>0&&b>.03&&s>f*30){let e=Math.hypot(y[0],y[1],y[2])||1,t=.2126*v[0]+.7152*v[1]+.0722*v[2]||1,n=2*Math.acos(Math.max(-1,1-g/(2*Math.PI)))*180/Math.PI;x={direction:[y[0]/e,y[1]/e,y[2]/e],color:[v[0]/t,v[1]/t,v[2]/t],intensity:h,angle:Math.min(20,Math.max(.53,n)),threshold:p,dominance:b}}return tt.set(e,x),x}var rt={studio:{zenith:`#a3a5ac`,horizon:`#7d7f87`,nadir:`#3b3c41`,intensity:1,softboxes:[{direction:[-.6,1.2,.7],size:[.55,.35],color:`#ffffff`,intensity:6,key:!0},{direction:[1.4,.7,-.6],size:[.12,.7],color:`#f3f6ff`,intensity:4},{direction:[.2,3,.3],size:[.4,.4],color:`#ffffff`,intensity:1}],sunDirection:[-.6,1.2,.7],sunColor:`#fff6ec`,sunIntensity:3.4,sunAngle:4,ground:`#c4c4c8`,sweep:.6},sunset:{zenith:`#3f6fc0`,horizon:`#ffad6b`,horizonHeight:.28,nadir:`#3a3a40`,intensity:1,softboxes:[{direction:[1,.3,-.6],size:[.05,.05],color:`#ffc08a`,intensity:110,softness:.3,key:!0},{direction:[1,.12,-.6],size:[.9,.16],color:`#ffa070`,intensity:2.2,softness:.8},{direction:[-.6,.8,.5],size:[1.2,.8],color:`#8fb0e8`,intensity:.9,softness:1}],sunDirection:[1,.3,-.6],sunColor:`#ffcfa3`,sunIntensity:3.4,sunAngle:1.2,ground:`#9c9282`,sweep:.035,backgroundBlur:.04},neon:{zenith:`#0a0a14`,horizon:`#1a1030`,nadir:`#07070c`,intensity:1,softboxes:[{direction:[-1.3,.6,.8],size:[.08,.9],color:`#ff2e88`,intensity:14},{direction:[1.3,.5,.6],size:[.08,.9],color:`#2ee6ff`,intensity:12},{direction:[0,2,-1],size:[.7,.06],color:`#8b5cff`,intensity:8}],sunDirection:[.3,1.5,.6],sunColor:`#b9a8ff`,sunIntensity:.9,sunAngle:6,ground:`#1c1a24`,sweep:.6},overcast:{zenith:`#d4d6da`,horizon:`#b9bcc2`,nadir:`#6f7176`,intensity:1,softboxes:[{direction:[0,1,0],size:[1.5,1.5],color:`#ffffff`,intensity:.6,softness:1}],sunDirection:[.2,1.5,.4],sunColor:`#ffffff`,sunIntensity:1.6,sunAngle:14,ground:`#9a9d97`,sweep:.035,backgroundBlur:.04},midnight:{zenith:`#05070d`,horizon:`#101626`,nadir:`#040507`,intensity:1,softboxes:[{direction:[-.8,1.6,.9],size:[.5,.3],color:`#9fb7ff`,intensity:3,key:!0},{direction:[1.4,.4,-.8],size:[.06,.6],color:`#ffffff`,intensity:6}],sunDirection:[-.8,1.6,.9],sunColor:`#c6d4ff`,sunIntensity:1.4,sunAngle:3,ground:`#0d1018`,sweep:.6}},it=class{hdri=null;hdriIntensity=1;zenith;horizon;nadir;intensity=1;rotation=0;softboxes=[];sunDirection=[0,1,0];sunColor=new i;sunIntensity=1;sunAngle=3;ground=new i;sweep=.6;horizonHeight=.55;backgroundBlur=.55;diffuseClamp=0;version=0;constructor(e=`studio`){this.set(e)}set(t){let n=typeof t==`string`?rt[t]:t;if(!n)throw Error(`[lucent] unknown environment "${t}"`);let r=rt.studio,a=typeof t!=`string`&&t.hdri&&!t.softboxes,o={...r,hdri:null,hdriIntensity:1,rotation:0,...a?{softboxes:[]}:{},...n};this.hdri=o.hdri??null,this.hdriIntensity=o.hdriIntensity,this.zenith=i.from(o.zenith),this.horizon=i.from(o.horizon),this.nadir=i.from(o.nadir),this.intensity=o.intensity,this.rotation=o.rotation,this.softboxes=o.softboxes.slice(0,8).map(t=>({dir:e.normalize(t.direction),size:t.size,color:i.from(t.color).scale(t.intensity),softness:t.softness??.05,key:!!t.key})),this.sunDirection=e.normalize(o.sunDirection),this.sunColor=i.from(o.sunColor),this.sunIntensity=o.sunIntensity,this.sunAngle=o.sunAngle,this.ground=i.from(o.ground),this.sweep=o.sweep,this.horizonHeight=o.horizonHeight??.55,this.backgroundBlur=o.backgroundBlur??.55,this.diffuseClamp=0;let s=typeof t!=`string`&&t.sunDirection!==void 0;if(this.hdri&&!s){let e=nt(this.hdri);e?(this.sunDirection=e.direction,this.sunColor=new i(...e.color),this.sunIntensity=e.intensity*this.hdriIntensity,this.sunAngle=e.angle,this.diffuseClamp=e.threshold*this.hdriIntensity):this.sunIntensity=0,typeof t!=`string`&&t.ground===void 0&&(this.ground=new i(.35,.35,.36))}this.version++}needsUpdate(){this.version++}},X=128,Z=`
const PI = 3.14159265359;
fn faceDir(face: u32, uv: vec2f) -> vec3f {
  let s = uv.x * 2.0 - 1.0;
  let t = uv.y * 2.0 - 1.0;
  switch face {
    case 0u: { return normalize(vec3f(1.0, -t, -s)); }
    case 1u: { return normalize(vec3f(-1.0, -t, s)); }
    case 2u: { return normalize(vec3f(s, 1.0, t)); }
    case 3u: { return normalize(vec3f(s, -1.0, -t)); }
    case 4u: { return normalize(vec3f(s, -t, 1.0)); }
    default: { return normalize(vec3f(-s, -t, -1.0)); }
  }
}
fn hammersley(i: u32, n: u32) -> vec2f {
  return vec2f(f32(i) / f32(n), f32(reverseBits(i)) * 2.3283064365386963e-10);
}
fn importanceGGX(xi: vec2f, N: vec3f, a: f32) -> vec3f {
  let phi = 2.0 * PI * xi.x;
  let cosT = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  let sinT = sqrt(1.0 - cosT * cosT);
  let h = vec3f(cos(phi) * sinT, sin(phi) * sinT, cosT);
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(N.z) < 0.999);
  let tx = normalize(cross(up, N));
  let ty = cross(N, tx);
  return normalize(tx * h.x + ty * h.y + N * h.z);
}
fn D_GGX(NoH: f32, a: f32) -> f32 {
  let a2 = a * a;
  let f = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * f * f);
}
`,at=`
${Y}
${Z}
struct Box { dir: vec4f, color: vec4f, extra: vec4f }
struct Bake {
  zenith: vec4f, horizon: vec4f, nadir: vec4f,
  params: vec4f,  // has hdri, hdri intensity, box count, diffuse clamp
  boxes: array<Box, 8>,
}
@group(0) @binding(0) var<uniform> bake: Bake;
@group(0) @binding(1) var<uniform> face: vec4u;
@group(0) @binding(2) var hdri: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;

fn sky(d: vec3f) -> vec3f {
  if (bake.params.x > 0.5) {
    let uv = vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
    return textureSampleLevel(hdri, samp, uv, 0.0).rgb * bake.params.y;
  }
  // horizon.w: how far the horizon colour reaches up (smaller keeps it in a band near the horizon).
  let up = pow(saturate(d.y), select(0.55, bake.horizon.w, bake.horizon.w > 0.0));
  var col = mix(bake.horizon.rgb, bake.zenith.rgb, up);
  let down = saturate(-d.y * 5.0);
  return mix(col, bake.nadir.rgb, sqrt(down));
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let d = faceDir(face.x, in.uv);
  var col = sky(d);
  if (face.y == 1u && bake.params.w > 0.0) {
    // Diffuse bake: the extracted sun is a real light; leave it out here.
    let l = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    if (l > bake.params.w) { col *= bake.params.w / l; }
  }
  let n = u32(bake.params.z);
  for (var i = 0u; i < n; i++) {
    let b = bake.boxes[i];
    if (face.y == 1u && b.extra.y > 0.5) { continue; }  // diffuse bake: key panels come from the sun
    let c = dot(d, b.dir.xyz);
    if (c <= 0.0) { continue; }
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(b.dir.y) > 0.95);
    let t = normalize(cross(helper, b.dir.xyz));
    let bt = cross(b.dir.xyz, t);
    let lx = abs(dot(d, t)) / c;
    let ly = abs(dot(d, bt)) / c;
    let hx = b.dir.w;
    let hy = b.color.w;
    let edge = 0.003 + b.extra.x * 0.5 * min(hx, hy);
    let mx = 1.0 - smoothstep(hx - edge, hx + edge, lx);
    let my = 1.0 - smoothstep(hy - edge, hy + edge, ly);
    col += b.color.rgb * mx * my;
  }
  return vec4f(min(col, vec3f(60000.0)), 1.0);
}
`,ot=`
${Y}
${Z}
@group(0) @binding(0) var src: texture_cube<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> face: vec4u;
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  return vec4f(textureSampleLevel(src, samp, faceDir(face.x, in.uv), 0.0).rgb, 1.0);
}
`,st=`
${Y}
${Z}
struct P { face: u32, samples: u32, roughness: f32, srcSize: f32 }
@group(0) @binding(0) var src: texture_cube<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> p: P;
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let N = faceDir(p.face, in.uv);
  if (p.roughness <= 0.0) { return vec4f(textureSampleLevel(src, samp, N, 0.0).rgb, 1.0); }
  let a = p.roughness * p.roughness;
  // Filtered importance sampling: read lower mips for low-probability samples to avoid noise.
  let texelSA = 4.0 * PI / (6.0 * p.srcSize * p.srcSize);
  var sum = vec3f(0.0);
  var w = 0.0;
  for (var i = 0u; i < p.samples; i++) {
    let H = importanceGGX(hammersley(i, p.samples), N, a);
    let L = normalize(2.0 * dot(N, H) * H - N);
    let NoL = dot(N, L);
    if (NoL > 0.0) {
      let NoH = saturate(dot(N, H));
      let pdf = D_GGX(NoH, a) * 0.25 + 1e-6;
      let sampleSA = 1.0 / (f32(p.samples) * pdf);
      let lod = clamp(0.5 * log2(sampleSA / texelSA) + 1.0, 0.0, 12.0);
      sum += textureSampleLevel(src, samp, L, lod).rgb * NoL;
      w += NoL;
    }
  }
  return vec4f(sum / max(w, 1e-4), 1.0);
}
`,ct=`
${Z}
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read_write> outSH: array<vec4f, 9>;
var<workgroup> acc: array<vec3f, 576>;
@compute @workgroup_size(64) fn main(@builtin(local_invocation_index) li: u32) {
  let size = textureDimensions(src).x;
  let total = size * size * 6u;
  var c: array<vec3f, 9>;
  for (var i = li; i < total; i += 64u) {
    let f = i / (size * size);
    let r = i % (size * size);
    let x = r % size;
    let y = r / size;
    let uv = (vec2f(f32(x), f32(y)) + 0.5) / f32(size);
    let d = faceDir(f, uv);
    let st = uv * 2.0 - 1.0;
    let w = 4.0 / (f32(size * size) * pow(1.0 + dot(st, st), 1.5));
    let L = min(textureLoad(src, vec2i(i32(x), i32(y)), i32(f), 0).rgb, vec3f(2000.0)) * w;
    c[0] += L * 0.282095;
    c[1] += L * 0.488603 * d.y;
    c[2] += L * 0.488603 * d.z;
    c[3] += L * 0.488603 * d.x;
    c[4] += L * 1.092548 * d.x * d.y;
    c[5] += L * 1.092548 * d.y * d.z;
    c[6] += L * 0.315392 * (3.0 * d.z * d.z - 1.0);
    c[7] += L * 1.092548 * d.x * d.z;
    c[8] += L * 0.546274 * (d.x * d.x - d.y * d.y);
  }
  for (var k = 0u; k < 9u; k++) { acc[li * 9u + k] = c[k]; }
  workgroupBarrier();
  if (li == 0u) {
    // Lambert convolution per band, divided by PI: evaluating gives E / PI.
    let band = array<f32, 9>(1.0, 0.666667, 0.666667, 0.666667, 0.25, 0.25, 0.25, 0.25, 0.25);
    for (var k = 0u; k < 9u; k++) {
      var s = vec3f(0.0);
      for (var t = 0u; t < 64u; t++) { s += acc[t * 9u + k]; }
      outSH[k] = vec4f(s * band[k], 0.0);
    }
  }
}
`,lt=`
${Z}
@group(0) @binding(0) var outTex: texture_storage_2d<rgba16float, write>;
fn V_Smith(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${X}u || id.y >= ${X}u) { return; }
  let NoV = (f32(id.x) + 0.5) / ${X}.0;
  let rough = (f32(id.y) + 0.5) / ${X}.0;
  let a = rough * rough;
  let V = vec3f(sqrt(1.0 - NoV * NoV), 0.0, NoV);
  let N = vec3f(0.0, 0.0, 1.0);
  var A = 0.0;
  var B = 0.0;
  let n = 1024u;
  for (var i = 0u; i < n; i++) {
    let H = importanceGGX(hammersley(i, n), N, a);
    let L = 2.0 * dot(V, H) * H - V;
    let NoL = saturate(L.z);
    let NoH = saturate(H.z);
    let VoH = saturate(dot(V, H));
    if (NoL > 0.0) {
      let Gv = V_Smith(NoV, NoL, a) * 4.0 * NoL * VoH / NoH;
      let Fc = pow(1.0 - VoH, 5.0);
      A += (1.0 - Fc) * Gv;
      B += Fc * Gv;
    }
  }
  textureStore(outTex, id.xy, vec4f(A / f32(n), B / f32(n), 0.0, 1.0));
}
`,ut=class{device;cube;source;dfg;sh;generation=0;bakes=0;version=-1;hdri=null;hdriTex;bakePipeline;downPipeline;prefilterPipeline;shPipeline;sampler;bakeBuffer;faceBuffers=[];diffuseFaceBuffers=[];diffuse;size=0;constructor(e){this.device=e;let t=(t,n)=>e.createShaderModule({code:t,label:n}),n=e=>({module:e,entryPoint:`fs`,targets:[{format:`rgba16float`}]}),r=t(at,`lucent env bake`);this.bakePipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:r,entryPoint:`vs_fullscreen`},fragment:n(r)});let i=t(ot,`lucent env mips`);this.downPipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:i,entryPoint:`vs_fullscreen`},fragment:n(i)});let a=t(st,`lucent env prefilter`);this.prefilterPipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:a,entryPoint:`vs_fullscreen`},fragment:n(a)}),this.shPipeline=e.createComputePipeline({layout:`auto`,compute:{module:t(ct,`lucent env sh`),entryPoint:`main`}}),this.sampler=e.createSampler({minFilter:`linear`,magFilter:`linear`,mipmapFilter:`linear`,addressModeU:`repeat`,addressModeV:`clamp-to-edge`}),this.bakeBuffer=e.createBuffer({size:448,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});for(let t=0;t<6;t++){let n=e.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});e.queue.writeBuffer(n,0,new Uint32Array([t,0,0,0])),this.faceBuffers.push(n);let r=e.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});e.queue.writeBuffer(r,0,new Uint32Array([t,1,0,0])),this.diffuseFaceBuffers.push(r)}this.diffuse=e.createTexture({size:[32,32,6],format:`rgba16float`,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT,label:`lucent env diffuse`}),this.sh=e.createBuffer({size:144,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC,label:`lucent sh`}),this.hdriTex=this.placeholderHDRI(),this.dfg=e.createTexture({size:[X,X],format:`rgba16float`,usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING,label:`lucent dfg`});let o=e.createComputePipeline({layout:`auto`,compute:{module:t(lt,`lucent dfg`),entryPoint:`main`}}),s=e.createCommandEncoder(),c=s.beginComputePass();c.setPipeline(o),c.setBindGroup(0,e.createBindGroup({layout:o.getBindGroupLayout(0),entries:[{binding:0,resource:this.dfg.createView()}]})),c.dispatchWorkgroups(X/8,X/8),c.end(),e.queue.submit([s.finish()]),this.allocate(256)}placeholderHDRI(){let e=this.device.createTexture({size:[1,1],format:`rgba16float`,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});return this.device.queue.writeTexture({texture:e},new Uint16Array(4),{bytesPerRow:8},[1,1]),e}allocate(e){if(e===this.size)return;this.cube?.destroy(),this.source?.destroy(),this.size=e;let t=Math.log2(e)+1,n=GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT;this.source=this.device.createTexture({size:[e,e,6],format:`rgba16float`,mipLevelCount:t,usage:n,label:`lucent env source`}),this.cube=this.device.createTexture({size:[e,e,6],format:`rgba16float`,mipLevelCount:6,usage:n,label:`lucent env`}),this.generation++}uploadHDRI(e){this.hdriTex.destroy();let t=new Uint16Array(e.data.length);for(let n=0;n<t.length;n++)t[n]=et(e.data[n]);this.hdriTex=this.device.createTexture({size:[e.width,e.height],format:`rgba16float`,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,label:`lucent hdri`}),this.device.queue.writeTexture({texture:this.hdriTex},t,{bytesPerRow:e.width*8},[e.width,e.height])}update(e){if(e.version===this.version)return!1;this.version=e.version,e.hdri!==this.hdri&&(this.hdri=e.hdri,e.hdri&&this.uploadHDRI(e.hdri));let t=e.hdri?Math.min(1024,Math.max(128,2**Math.round(Math.log2(e.hdri.width/4)))):256;return this.allocate(t),this.bake(e),this.bakes++,!0}bake(e){let t=this.device,n=new Float32Array(112);n.set([e.zenith.r,e.zenith.g,e.zenith.b,0,e.horizon.r,e.horizon.g,e.horizon.b,e.horizonHeight,e.nadir.r,e.nadir.g,e.nadir.b,0]),n.set([+!!e.hdri,e.hdriIntensity,e.softboxes.length,e.diffuseClamp],12),e.softboxes.forEach((e,t)=>{n.set([...e.dir,e.size[0],e.color.r,e.color.g,e.color.b,e.size[1],e.softness,+!!e.key,0,0],16+t*12)}),t.queue.writeBuffer(this.bakeBuffer,0,n);let r=t.createCommandEncoder({label:`lucent env bake`}),i=(e,t,n)=>e.createView({dimension:`2d`,baseArrayLayer:t,arrayLayerCount:1,baseMipLevel:n,mipLevelCount:1}),a=(e,t,n)=>{let i=r.beginRenderPass({colorAttachments:[{view:t,loadOp:`clear`,storeOp:`store`,clearValue:[0,0,0,1]}]});i.setPipeline(e),i.setBindGroup(0,n),i.draw(3),i.end()},o=e=>t.createBindGroup({layout:this.bakePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.bakeBuffer}},{binding:1,resource:{buffer:e}},{binding:2,resource:this.hdriTex.createView()},{binding:3,resource:this.sampler}]});for(let e=0;e<6;e++)a(this.bakePipeline,i(this.source,e,0),o(this.faceBuffers[e])),a(this.bakePipeline,i(this.diffuse,e,0),o(this.diffuseFaceBuffers[e]));let s=this.source.mipLevelCount;for(let e=1;e<s;e++){let n=this.source.createView({dimension:`cube`,baseMipLevel:e-1,mipLevelCount:1});for(let r=0;r<6;r++){let o=t.createBindGroup({layout:this.downPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:n},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:this.faceBuffers[r]}}]});a(this.downPipeline,i(this.source,r,e),o)}}let c=this.source.createView({dimension:`cube`}),l=[];for(let e=0;e<6;e++)for(let n=0;n<6;n++){let r=t.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM,mappedAtCreation:!0}),o=r.getMappedRange();new Uint32Array(o,0,2).set([n,e<2?256:512]),new Float32Array(o,8,2).set([e/5,this.size]),r.unmap(),l.push(r);let s=t.createBindGroup({layout:this.prefilterPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:c},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:r}}]});a(this.prefilterPipeline,i(this.cube,n,e),s)}let u=r.beginComputePass();u.setPipeline(this.shPipeline),u.setBindGroup(0,t.createBindGroup({layout:this.shPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:this.diffuse.createView({dimension:`2d-array`})},{binding:1,resource:{buffer:this.sh}}]})),u.dispatchWorkgroups(1),u.end(),t.queue.submit([r.finish()]),t.queue.onSubmittedWorkDone().then(()=>l.forEach(e=>e.destroy()))}dispose(){this.diffuse.destroy(),this.cube.destroy(),this.source.destroy(),this.dfg.destroy(),this.sh.destroy(),this.hdriTex.destroy()}},Q=24,dt=24,ft=48,pt=`
${q}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> lights: array<Light>;
@group(0) @binding(2) var<storage, read_write> counts: array<u32>;
@group(0) @binding(3) var<storage, read_write> indices: array<u32>;

fn viewPoint(ndc: vec2f, z: f32) -> vec3f {
  // Point on the view ray through ndc at view depth z (positive).
  return vec3f(ndc.x / frame.proj[0][0], ndc.y / frame.proj[1][1], -1.0) * z;
}

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = frame.clusterDims;
  let total = dims.x * dims.y * dims.z;
  let c = id.x;
  if (c >= total) { return; }
  let cx = c % dims.x;
  let cy = (c / dims.x) % dims.y;
  let cz = c / (dims.x * dims.y);
  let near = frame.cluster.x;
  let far = frame.cluster.y;
  let z0 = near * pow(far / near, f32(cz) / f32(dims.z));
  let z1 = near * pow(far / near, f32(cz + 1u) / f32(dims.z));
  let x0 = f32(cx) / f32(dims.x) * 2.0 - 1.0;
  let x1 = f32(cx + 1u) / f32(dims.x) * 2.0 - 1.0;
  let y0 = 1.0 - f32(cy + 1u) / f32(dims.y) * 2.0;
  let y1 = 1.0 - f32(cy) / f32(dims.y) * 2.0;
  var lo = vec3f(1e9);
  var hi = vec3f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let ndc = vec2f(select(x0, x1, (k & 1u) != 0u), select(y0, y1, (k & 2u) != 0u));
    let p = viewPoint(ndc, select(z0, z1, (k & 4u) != 0u));
    lo = min(lo, p);
    hi = max(hi, p);
  }
  var n = 0u;
  for (var i = frame.counts.x; i < frame.counts.y; i++) {
    let l = lights[i];
    let center = (frame.view * vec4f(l.position, 1.0)).xyz;
    let q = clamp(center, lo, hi) - center;
    if (dot(q, q) <= l.range * l.range) {
      if (n < dims.w) {
        indices[c * dims.w + n] = i;
        n++;
      }
    }
  }
  counts[c] = n;
}
`;function mt(e){let t=new Float32Array(24),n=t=>[e[t],e[4+t],e[8+t],e[12+t]],r=n(0),i=n(1),a=n(2),o=n(3),s=(e,n)=>{let r=Math.hypot(n[0],n[1],n[2])||1;t.set([n[0]/r,n[1]/r,n[2]/r,n[3]/r],e*4)};return s(0,o.map((e,t)=>e+r[t])),s(1,o.map((e,t)=>e-r[t])),s(2,o.map((e,t)=>e+i[t])),s(3,o.map((e,t)=>e-i[t])),s(4,a),s(5,o.map((e,t)=>e-a[t])),t}function ht(e,t,n){for(let r=0;r<6;r++)if(e[r*4]*t[0]+e[r*4+1]*t[1]+e[r*4+2]*t[2]+e[r*4+3]<-n)return!1;return!0}var gt=[[[1,0,0],[0,-1,0]],[[-1,0,0],[0,-1,0]],[[0,1,0],[0,0,1]],[[0,-1,0],[0,0,-1]],[[0,0,1],[0,-1,0]],[[0,0,-1],[0,-1,0]]],_t=class{device;lightsBuffer;viewsBuffer;clusterCounts;clusterIndices;sunAtlas;localAtlas;generation=0;dirCount=0;total=0;cascades=[0,0,0,0];views=[];camBuffer;camCapacity=64;lightCapacity=0;viewCapacity=0;lightData=new ArrayBuffer(0);clusterPipeline;clusterBG=null;clusterBGKey=``;constructor(e){this.device=e;let t=K.x*K.y*K.z;this.clusterCounts=e.createBuffer({size:t*4,usage:GPUBufferUsage.STORAGE,label:`lucent cluster counts`}),this.clusterIndices=e.createBuffer({size:t*K.max*4,usage:GPUBufferUsage.STORAGE,label:`lucent cluster lights`}),this.lightsBuffer=this.grow(null,4,Q),this.lightCapacity=4,this.viewsBuffer=this.grow(null,4,dt),this.viewCapacity=4,this.camBuffer=e.createBuffer({size:256*this.camCapacity,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,label:`lucent shadow cams`}),this.sunAtlas=this.atlas(16,1),this.localAtlas=this.atlas(16,1);let n=e.createShaderModule({code:pt,label:`lucent clusters`});this.clusterPipeline=e.createComputePipeline({layout:`auto`,compute:{module:n,entryPoint:`main`}})}grow(e,t,n){return e?.destroy(),this.device.createBuffer({size:t*n*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})}atlas(e,t){return this.device.createTexture({size:[e,e,t],format:`depth32float`,dimension:`2d`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING,label:`lucent shadows`})}ensureAtlas(e,t,n){let r=e===`sun`?this.sunAtlas:this.localAtlas,i=Math.max(2,n);if(r.width===t&&r.depthOrArrayLayers>=i)return;r.destroy();let a=this.atlas(t,Math.max(i,r.width===t?r.depthOrArrayLayers:0));e===`sun`?this.sunAtlas=a:this.localAtlas=a,this.generation++}prepare(t,n,r){let i=t.filter(e=>e.kind===`directional`),a=t.filter(e=>e.kind!==`directional`),o=[...i,...a];this.dirCount=i.length,this.total=o.length,this.total>this.lightCapacity&&(this.lightCapacity=2**Math.ceil(Math.log2(this.total)),this.lightsBuffer=this.grow(this.lightsBuffer,this.lightCapacity,Q),this.generation++),this.lightData.byteLength<this.lightCapacity*Q*4&&(this.lightData=new ArrayBuffer(this.lightCapacity*Q*4));let s=new Float32Array(this.lightData),c=new Uint32Array(this.lightData),l=new Int32Array(this.lightData);this.views=[];let u=[],d=0,f=0,p=16,m=16,h=n.worldPosition,g=r&&r.radius>0?r:null,_=i.find(e=>e.castShadow),v=_&&g?Math.max(1,Math.min(4,_.shadow.cascades)):0;if(this.cascades=[0,0,0,0],v&&g){let t=n.near,r=e.distance(h,g.center)+g.radius,i=Math.max(t*2,Math.min(n.far,_.shadow.distance>0?_.shadow.distance:r));for(let e=1;e<=v;e++){let n=e/v,r=t*(i/t)**+n,a=t+(i-t)*n;this.cascades[e-1]=.75*r+.25*a}}if(o.forEach((t,r)=>{let i=r*Q,a=t.worldPosition,o=t.color.scale(t.intensity);if(s.fill(0,i,i+Q),s.set(a,i),c[i+3]={directional:0,point:1,spot:2,rect:3}[t.kind],s.set([o.r,o.g,o.b],i+8),c[i+15]=t.layers>>>0,s[i+22]=t.shadow.softness,l[i+20]=-1,t.kind===`directional`){if(s.set(t.direction,i+4),s[i+11]=Math.tan(t.angle/2*Math.PI/180),t.castShadow&&v&&g){l[i+20]=this.views.length,c[i+21]=v,p=Math.max(p,t.shadow.mapSize);let e=n.near;for(let r=0;r<v;r++){let a=this.cascadeView(n,e,this.cascades[r],t.direction,g,t.shadow.mapSize);e=this.cascades[r],this.pushView(a,u,`sun`,d++,t.shadow,s[i+11])}}return}let h=Fe(t);if(s[i+7]=h,t.kind===`point`){if(s[i+11]=Math.max(0,t.radius),t.castShadow&&f+6<=ft){l[i+20]=this.views.length,c[i+21]=6,m=Math.max(m,t.shadow.mapSize);let n=z.perspective(z.create(),95*Math.PI/180,1,.05,h);for(let[r,i]of gt){let o=z.lookAt(z.create(),a,e.add(a,r),i),s=z.multiply(z.create(),n,o);this.pushView({vp:s,type:1,near:.05,far:h,width:Math.tan(47.5*Math.PI/180)},u,`local`,f++,t.shadow,t.radius)}}return}let _=e.normalize(e.sub(t.target,a));if(s.set(_,i+4),t.kind===`spot`){s[i+11]=Math.max(0,t.radius);let e=Math.min(89,t.angle)*Math.PI/180,n=e*(1-Math.min(1,Math.max(0,t.penumbra)));if(s[i+16]=Math.cos(e),s[i+17]=Math.cos(n),t.castShadow&&f<ft){l[i+20]=this.views.length,c[i+21]=1,m=Math.max(m,t.shadow.mapSize);let e=Math.min(170,2*Math.min(89,t.angle)+4);this.pushView(this.perspectiveView(a,_,e,h),u,`local`,f++,t.shadow,t.radius)}return}let y=Math.abs(_[1])>.99?[1,0,0]:[0,1,0],b=e.normalize(e.cross(y,_));if(s.set(b,i+12),s[i+18]=t.width/2,s[i+19]=t.height/2,t.castShadow&&f<ft){l[i+20]=this.views.length,c[i+21]=1,m=Math.max(m,t.shadow.mapSize);let e=Math.sqrt(t.width*t.height)/2;this.pushView(this.perspectiveView(a,_,Math.min(160,t.shadow.fov),h),u,`local`,f++,t.shadow,e)}}),this.ensureAtlas(`sun`,p,d),this.ensureAtlas(`local`,m,f),this.views.length>this.viewCapacity&&(this.viewCapacity=2**Math.ceil(Math.log2(this.views.length)),this.viewsBuffer=this.grow(this.viewsBuffer,this.viewCapacity,dt),this.generation++),this.views.length>this.camCapacity&&(this.camCapacity=2**Math.ceil(Math.log2(this.views.length)),this.camBuffer.destroy(),this.camBuffer=this.device.createBuffer({size:256*this.camCapacity,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),this.generation++),this.total&&this.device.queue.writeBuffer(this.lightsBuffer,0,this.lightData,0,this.total*Q*4),u.length&&this.device.queue.writeBuffer(this.viewsBuffer,0,new Float32Array(u)),this.views.length){let e=new Float32Array(this.views.length*64);this.views.forEach((t,n)=>e.set(t.viewProj,n*64)),this.device.queue.writeBuffer(this.camBuffer,0,e)}}perspectiveView(t,n,r,i){let a=Math.max(.02,i*.002),o=Math.abs(n[1])>.99?[0,0,1]:[0,1,0],s=z.lookAt(z.create(),t,e.add(t,n),o),c=z.perspective(z.create(),r*Math.PI/180,1,a,i);return{vp:z.multiply(z.create(),c,s),type:1,near:a,far:i,width:Math.tan(r*Math.PI/360)}}cascadeView(t,n,r,i,a,o){let s=e.normalize(e.sub(t.target,t.worldPosition)),c=Math.tan(t.fov*Math.PI/360),l=c*t.aspect,u=l*l+c*c,d=Math.min(r,.5*(n+r)*(1+u)),f=Math.sqrt(Math.max((d-n)**2+n*n*u,(r-d)**2+r*r*u)),p=e.add(t.worldPosition,e.scale(s,d));e.distance(p,a.center)+a.radius<=f&&(p=[...a.center],f=a.radius),f=Math.ceil(f*16)/16;let m=Math.abs(i[1])>.99?[0,0,1]:[0,1,0],h=z.lookAt(z.create(),[0,0,0],e.scale(i,-1),m),g=z.transformPoint(h,p),_=2*f/o;g[0]=Math.floor(g[0]/_)*_,g[1]=Math.floor(g[1]/_)*_;let v=z.invert(z.create(),h),y=z.transformPoint(v,g),b=f+e.distance(y,a.center)+a.radius+1,x=e.add(y,e.scale(i,b)),S=z.lookAt(z.create(),x,y,m),C=.05,w=b+f,T=z.ortho(z.create(),-f,f,-f,f,C,w);return{vp:z.multiply(z.create(),T,S),type:0,near:C,far:w,width:2*f}}pushView(e,t,n,r,i,a){this.views.push({viewProj:e.vp,atlas:n,layer:r,planes:mt(e.vp)});let o=e.type===0?e.width/i.mapSize:0,s=e.type===0?i.bias*o/(e.far-e.near):i.bias*15e-5;t.push(...e.vp,r,e.type,e.near,e.far,e.width,a,s,i.normalBias)}encodeClusters(e,t){let n=`${this.generation}`;this.clusterBG&&this.clusterBGKey===n||(this.clusterBG=this.device.createBindGroup({layout:this.clusterPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:t}},{binding:1,resource:{buffer:this.lightsBuffer}},{binding:2,resource:{buffer:this.clusterCounts}},{binding:3,resource:{buffer:this.clusterIndices}}]}),this.clusterBGKey=n);let r=e.beginComputePass({label:`lucent clusters`});r.setPipeline(this.clusterPipeline),r.setBindGroup(0,this.clusterBG),r.dispatchWorkgroups(Math.ceil(K.x*K.y*K.z/64)),r.end()}dispose(){this.lightsBuffer.destroy(),this.viewsBuffer.destroy(),this.clusterCounts.destroy(),this.clusterIndices.destroy(),this.sunAtlas.destroy(),this.localAtlas.destroy(),this.camBuffer.destroy()}},vt={none:0,agx:1,aces:2,neutral:3},yt=`
${Y}
struct P { texel: vec2f, first: f32, radius: f32 }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> params: P;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn karis(c: vec3f) -> f32 { return 1.0 / (1.0 + luma(c)); }
fn tap(uv: vec2f, o: vec2f) -> vec3f { return textureSample(src, samp, uv + o * params.texel).rgb; }

@fragment fn down(in: FsOut) -> @location(0) vec4f {
  let uv = in.uv;
  let a = tap(uv, vec2f(-2.0, 2.0)); let b = tap(uv, vec2f(0.0, 2.0)); let c = tap(uv, vec2f(2.0, 2.0));
  let d = tap(uv, vec2f(-2.0, 0.0)); let e = tap(uv, vec2f(0.0, 0.0)); let f = tap(uv, vec2f(2.0, 0.0));
  let g = tap(uv, vec2f(-2.0, -2.0)); let h = tap(uv, vec2f(0.0, -2.0)); let i = tap(uv, vec2f(2.0, -2.0));
  let j = tap(uv, vec2f(-1.0, 1.0)); let k = tap(uv, vec2f(1.0, 1.0));
  let l = tap(uv, vec2f(-1.0, -1.0)); let m = tap(uv, vec2f(1.0, -1.0));
  var col: vec3f;
  if (params.first > 0.5) {
    // Karis average on the first pass keeps single bright pixels from flickering.
    let g0 = (a + b + d + e) * 0.25; let g1 = (b + c + e + f) * 0.25;
    let g2 = (d + e + g + h) * 0.25; let g3 = (e + f + h + i) * 0.25;
    let g4 = (j + k + l + m) * 0.25;
    let w0 = karis(g0) * 0.125; let w1 = karis(g1) * 0.125; let w2 = karis(g2) * 0.125;
    let w3 = karis(g3) * 0.125; let w4 = karis(g4) * 0.5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  return vec4f(max(col, vec3f(0.0)), 1.0);
}

@fragment fn up(in: FsOut) -> @location(0) vec4f {
  let r = params.radius;
  let uv = in.uv;
  var col = tap(uv, vec2f(0.0, 0.0)) * 4.0;
  col += (tap(uv, vec2f(-r, 0.0)) + tap(uv, vec2f(r, 0.0)) + tap(uv, vec2f(0.0, -r)) + tap(uv, vec2f(0.0, r))) * 2.0;
  col += tap(uv, vec2f(-r, -r)) + tap(uv, vec2f(r, -r)) + tap(uv, vec2f(-r, r)) + tap(uv, vec2f(r, r));
  return vec4f(col / 16.0, 1.0);
}
`,bt=`
${Y}
struct P { exposure: f32, bloom: f32, tonemap: f32, vignette: f32, grain: f32, time: f32, transparent: f32, levels: f32 }
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var bloomTex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> params: P;

fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn agx(c: vec3f) -> vec3f {
  let inset = mat3x3f(
    vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
    vec3f(0.0784335999999992, 0.878468636469772, 0.0784336),
    vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let outset = mat3x3f(
    vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
    vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
    vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  let minEv = -12.47393;
  let maxEv = 4.026069;
  var v = inset * max(c, vec3f(1e-10));
  v = clamp(log2(v), vec3f(minEv), vec3f(maxEv));
  v = (v - minEv) / (maxEv - minEv);
  v = agxContrast(v);
  // a touch more saturation and punch than the base look
  let l = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = l + 1.1 * (v - l);
  v = outset * v;
  return pow(max(v, vec3f(0.0)), vec3f(2.2));
}

fn aces(x: vec3f) -> vec3f {
  return saturate((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
}

fn neutral(c0: vec3f) -> vec3f {
  let startCompression = 0.8 - 0.04;
  let desaturation = 0.15;
  let x = min(c0.r, min(c0.g, c0.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  var c = c0 - offset;
  let peak = max(c.r, max(c.g, c.b));
  if (peak < startCompression) { return c; }
  let d = 1.0 - startCompression;
  let newPeak = 1.0 - d * d / (peak + d - startCompression);
  c *= newPeak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(c, vec3f(newPeak), g);
}

fn toSRGB(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn hash(p: vec2f) -> f32 {
  let q = fract(p * vec2f(123.34, 456.21));
  let r = q + dot(q, q + 45.32);
  return fract(r.x * r.y);
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let src = textureSample(hdr, samp, in.uv);
  let bloom = textureSample(bloomTex, samp, in.uv).rgb / max(params.levels, 1.0);
  var c = mix(src.rgb, bloom, params.bloom) * params.exposure;
  let t = u32(params.tonemap);
  if (t == 1u) { c = agx(c); }
  else if (t == 2u) { c = aces(c * 0.8); }
  else if (t == 3u) { c = neutral(c); }
  let q = in.uv - 0.5;
  c *= mix(1.0, smoothstep(0.95, 0.25, length(q * vec2f(1.0, 0.9))), params.vignette);
  c = saturate(c);
  var out = toSRGB(c);
  let n = hash(in.pos.xy + fract(params.time) * 97.0) - 0.5;
  out += n * (params.grain * 0.06 + 1.0 / 255.0);
  var a = 1.0;
  if (params.transparent > 0.5) {
    a = saturate(src.a + dot(bloom, vec3f(0.3)) * params.bloom * 4.0);
    out = min(saturate(out), vec3f(a));
  }
  return vec4f(out, a);
}
`,xt=class{device;black;exposure=1;toneMapping=`neutral`;bloomEnabled=!0;bloomStrength=.06;bloomRadius=1;vignette=.18;grain=.12;module;compositeModule;downPipeline;upPipeline;compositePipeline;sampler;levels=[];compositeBuf;compositeBG=null;source=null;constructor(e,t,n){this.device=e,this.black=n,this.module=e.createShaderModule({code:yt,label:`lucent bloom`}),this.compositeModule=e.createShaderModule({code:bt,label:`lucent composite`});let r=e.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,texture:{}},{binding:1,visibility:GPUShaderStage.FRAGMENT,sampler:{}},{binding:2,visibility:GPUShaderStage.FRAGMENT,buffer:{}}]}),i=e.createPipelineLayout({bindGroupLayouts:[r]}),a={module:this.module,entryPoint:`vs_fullscreen`};this.downPipeline=e.createRenderPipeline({layout:i,vertex:a,fragment:{module:this.module,entryPoint:`down`,targets:[{format:`rgba16float`}]}}),this.upPipeline=e.createRenderPipeline({layout:i,vertex:a,fragment:{module:this.module,entryPoint:`up`,targets:[{format:`rgba16float`,blend:{color:{srcFactor:`one`,dstFactor:`one`},alpha:{srcFactor:`one`,dstFactor:`one`}}}]}}),this.compositePipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:this.compositeModule,entryPoint:`vs_fullscreen`},fragment:{module:this.compositeModule,entryPoint:`fs`,targets:[{format:t}]}}),this.sampler=e.createSampler({minFilter:`linear`,magFilter:`linear`,addressModeU:`clamp-to-edge`,addressModeV:`clamp-to-edge`}),this.compositeBuf=e.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})}configure(e){e.exposure!==void 0&&(this.exposure=e.exposure),e.toneMapping&&(this.toneMapping=e.toneMapping),e.vignette!==void 0&&(this.vignette=e.vignette),e.grain!==void 0&&(this.grain=e.grain),e.bloom!==void 0&&(typeof e.bloom==`boolean`?this.bloomEnabled=e.bloom:(this.bloomEnabled=!0,e.bloom.strength!==void 0&&(this.bloomStrength=e.bloom.strength),e.bloom.radius!==void 0&&(this.bloomRadius=e.bloom.radius)))}resize(e){for(let e of this.levels)e.tex.destroy(),e.downBuf.destroy(),e.upBuf.destroy();this.levels=[],this.source=e;let t=e.width,n=e.height,r=this.downPipeline.getBindGroupLayout(0);for(let i=0;i<7&&(t=Math.max(1,t>>1),n=Math.max(1,n>>1),!(t<4||n<4));i++){let a=this.device.createTexture({size:[t,n],format:`rgba16float`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}),o=this.device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),s=this.device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),c=i===0?e:this.levels[i-1].tex;this.device.queue.writeBuffer(o,0,new Float32Array([1/c.width,1/c.height,+(i===0),0]));let l=this.device.createBindGroup({layout:r,entries:[{binding:0,resource:c.createView()},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:o}}]}),u={tex:a,view:a.createView(),w:t,h:n,down:l,downBuf:o,upBuf:s};this.levels.push(u)}for(let e=1;e<this.levels.length;e++){let t=this.levels[e];t.up=this.device.createBindGroup({layout:r,entries:[{binding:0,resource:t.view},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:t.upBuf}}]})}this.compositeBG=null}render(e,t,n,r){if(!this.source)return;let i=this.bloomEnabled&&this.levels.length>1;if(i){for(let t of this.levels){let n=e.beginRenderPass({colorAttachments:[{view:t.view,loadOp:`clear`,storeOp:`store`,clearValue:[0,0,0,1]}]});n.setPipeline(this.downPipeline),n.setBindGroup(0,t.down),n.draw(3),n.end()}for(let t=this.levels.length-1;t>=1;t--){let n=this.levels[t];this.device.queue.writeBuffer(n.upBuf,0,new Float32Array([1/n.w,1/n.h,0,this.bloomRadius]));let r=e.beginRenderPass({colorAttachments:[{view:this.levels[t-1].view,loadOp:`load`,storeOp:`store`}]});r.setPipeline(this.upPipeline),r.setBindGroup(0,n.up),r.draw(3),r.end()}}this.compositeBG||=this.device.createBindGroup({layout:this.compositePipeline.getBindGroupLayout(0),entries:[{binding:0,resource:this.source.createView()},{binding:1,resource:(this.levels[0]?.tex??this.black).createView()},{binding:2,resource:this.sampler},{binding:3,resource:{buffer:this.compositeBuf}}]}),this.device.queue.writeBuffer(this.compositeBuf,0,new Float32Array([this.exposure,i?this.bloomStrength:0,vt[this.toneMapping],this.vignette,this.grain,n,+!!r,this.levels.length]));let a=e.beginRenderPass({colorAttachments:[{view:t,loadOp:`clear`,storeOp:`store`,clearValue:[0,0,0,0]}]});a.setPipeline(this.compositePipeline),a.setBindGroup(0,this.compositeBG),a.draw(3),a.end()}dispose(){for(let e of this.levels)e.tex.destroy();this.compositeBuf.destroy()}},St={noise:`
fn lc_mod289_3(x: vec3f) -> vec3f { return x - floor(x * (1.0 / 289.0)) * 289.0; }
fn lc_mod289_4(x: vec4f) -> vec4f { return x - floor(x * (1.0 / 289.0)) * 289.0; }
fn lc_permute(x: vec4f) -> vec4f { return lc_mod289_4(((x * 34.0) + 10.0) * x); }
fn lc_snoise(v: vec3f) -> f32 {
  let C = vec2f(1.0 / 6.0, 1.0 / 3.0);
  let D = vec4f(0.0, 0.5, 1.0, 2.0);
  var i = floor(v + dot(v, C.yyy));
  let x0 = v - i + dot(i, C.xxx);
  let g = step(x0.yzx, x0.xyz);
  let l = 1.0 - g;
  let i1 = min(g.xyz, l.zxy);
  let i2 = max(g.xyz, l.zxy);
  let x1 = x0 - i1 + C.xxx;
  let x2 = x0 - i2 + C.yyy;
  let x3 = x0 - D.yyy;
  i = lc_mod289_3(i);
  let p = lc_permute(lc_permute(lc_permute(
      i.z + vec4f(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4f(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4f(0.0, i1.x, i2.x, 1.0));
  let n_ = 0.142857142857;
  let ns = n_ * D.wyz - D.xzx;
  let j = p - 49.0 * floor(p * ns.z * ns.z);
  let x_ = floor(j * ns.z);
  let y_ = floor(j - 7.0 * x_);
  let x = x_ * ns.x + ns.yyyy;
  let y = y_ * ns.x + ns.yyyy;
  let h = 1.0 - abs(x) - abs(y);
  let b0 = vec4f(x.xy, y.xy);
  let b1 = vec4f(x.zw, y.zw);
  let s0 = floor(b0) * 2.0 + 1.0;
  let s1 = floor(b1) * 2.0 + 1.0;
  let sh = -step(h, vec4f(0.0));
  let a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  let a1 = b1.xzyw + s1.xzyw * sh.zzww;
  var p0 = vec3f(a0.xy, h.x);
  var p1 = vec3f(a0.zw, h.y);
  var p2 = vec3f(a1.xy, h.z);
  var p3 = vec3f(a1.zw, h.w);
  let norm = inverseSqrt(vec4f(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  var m = max(0.5 - vec4f(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), vec4f(0.0));
  m = m * m;
  return 105.0 * dot(m * m, vec4f(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
fn lc_fbm(p: vec3f) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var q = p;
  for (var i = 0; i < 5; i++) {
    sum += amp * lc_snoise(q);
    q = q * 2.02 + vec3f(1.7, 9.2, 3.1);
    amp *= 0.5;
  }
  return sum * 1.6;
}
`,voronoi:`
fn lc_hash33(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn lc_voronoi(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  var d = 8.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let o = vec3f(f32(x), f32(y), f32(z));
        let r = o + lc_hash33(i + o) - f;
        d = min(d, dot(r, r));
      }
    }
  }
  return sqrt(d);
}
`,palette:`
fn lc_palette(t: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
  return a + b * cos(6.28318 * (c * t + d));
}
`},Ct=class{nodes=[];slot(e){let t=this.nodes.indexOf(e);if(t<0){if(this.nodes.length>=8)throw Error(`[lucent] a material can use at most 8 uniforms`);t=this.nodes.push(e)-1}return t}},wt=[``,`x`,`xy`,`xyz`,`xyzw`];function Tt(e,t,n,r,i){let a=[],o=new Map,s=new Set,c=0,l={stage:t,get(e){if(e.leaf)return e.build(l);let t=o.get(e.id);if(t)return t;let n=e.build(l),r=`${i}${c++}`;return a.push(`let ${r}: ${e.type} = ${n};`),o.set(e.id,r),r},input(e){let r=n[e];if(r===void 0)throw Error(`[lucent] "${e}" is not available in ${t===`vertex`?`displacement`:`this slot`}`);return r},uniform(e){return`object.custom[${r.slot(e)}].${wt[e.width]}`},require(e){s.add(e)}},u={};for(let[t,n]of Object.entries(e))u[t]=l.get(n);return{lines:a,outputs:u,libs:s}}function Et(e){return[...new Set(e)].map(e=>St[e]).join(`
`)}function Dt(e,t,n){if(t===n)return e;let r=[``,`f32`,`vec2f`,`vec3f`,`vec4f`][n];return t===1?`${r}(${e})`:n===1?`${e}.x`:t>n?`${e}.${wt[n]}`:t===3&&n===4?`vec4f(${e}, 1.0)`:`${r}(${e}${`, 0.0`.repeat(n-t)})`}var Ot=new WeakMap,kt={position:`p`,normal:`n`,uv:`uv`,time:`frame.cameraPos.w`,instanceIndex:`f32(iid)`,instanceColor:`instances[iid].color.rgb`},At={position:`in.localPos`,normal:`N`,uv:`in.uv`,worldPosition:`in.worldPos`,viewDir:`V`,time:`frame.cameraPos.w`,instanceIndex:`f32(in.iid)`,instanceColor:`in.icolor.rgb`,screenUV:`(in.clip.xy * frame.resolution.zw)`},jt=`
struct VIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec4f,
  @builtin(instance_index) iid: u32,
}
struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(perspective, centroid) worldPos: vec3f,
  @location(1) @interpolate(perspective, centroid) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(perspective, centroid) localPos: vec3f,
  @location(4) @interpolate(flat) iid: u32,
  @location(5) icolor: vec4f,
}
`;function Mt(e){let t=Ot.get(e);if(t&&t.version===e.version)return t;let n=Nt(e);return Ot.set(e,n),n}function Nt(e){let t=new Ct,n=new Set,r=e.nodes,i=``,a=``;if(r.displacement){let e=Tt({d:r.displacement},`vertex`,kt,t,`d`);e.libs.forEach(e=>n.add(e)),i=`
fn lc_displace(p: vec3f, n: vec3f, uv: vec2f, iid: u32) -> f32 {
  ${e.lines.join(`
  `)}
  return ${Dt(e.outputs.d,r.displacement.width,1)};
}`,a=`
  {
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.99);
    let t = normalize(cross(helper, n));
    let b = cross(n, t);
    let e = 0.002;
    let q0 = p + n * lc_displace(p, n, v.uv, v.iid);
    let pt = p + t * e;
    let pb = p + b * e;
    let q1 = pt + n * lc_displace(pt, n, v.uv, v.iid);
    let q2 = pb + n * lc_displace(pb, n, v.uv, v.iid);
    n = normalize(cross(q1 - q0, q2 - q0));
    p = q0;
  }`}let o={color:{width:3},opacity:{width:1},roughness:{width:1},metalness:{width:1},emissive:{width:3}},s={};for(let e of Object.keys(o)){let t=r[e];t&&(s[e]=t)}let c=Tt(s,`fragment`,At,t,`s`);c.libs.forEach(e=>n.add(e));let l=e=>s[e]?Dt(c.outputs[e],s[e].width,o[e].width):null,u=e instanceof L,d=u&&e.flatShading,f=`
${i}

fn lc_world(v: VIn) -> VOut {
  let inst = instances[v.iid];
  let m = object.model * inst.model;
  var p = v.position;
  var n = v.normal;
  ${a}
  let wp = m * vec4f(p, 1.0);
  let nm = mat3x3f(cross(m[1].xyz, m[2].xyz), cross(m[2].xyz, m[0].xyz), cross(m[0].xyz, m[1].xyz));
  var o: VOut;
  o.clip = frame.viewProj * wp;
  o.worldPos = wp.xyz;
  o.normal = normalize(nm * n);
  o.uv = v.uv * object.uvRepeat.xy;
  o.localPos = p;
  o.iid = v.iid;
  o.icolor = inst.color * v.color;
  return o;
}

@vertex fn vs(v: VIn) -> VOut { return lc_world(v); }

@vertex fn vs_shadow(v: VIn) -> @builtin(position) vec4f {
  let o = lc_world(v);
  return shadowCam * vec4f(o.worldPos, 1.0);
}
`,p=`
  {
    ${c.lines.join(`
    `)}
    ${l(`color`)?`s.albedo = ${l(`color`)} * in.icolor.rgb * tex.rgb;`:``}
    ${l(`opacity`)?`s.alpha = ${l(`opacity`)} * in.icolor.a * tex.a;`:``}
    ${l(`roughness`)?`s.rough = ${l(`roughness`)};`:``}
    ${l(`metalness`)?`s.metal = ${l(`metalness`)};`:``}
    ${l(`emissive`)?`s.emissive = ${l(`emissive`)};`:``}
  }`,m=u?`
@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  // Everything that needs derivatives or implicit-lod sampling runs first, in uniform control flow.
  let dp1 = dpdx(in.worldPos);
  let dp2 = dpdy(in.worldPos);
  let duv1 = dpdx(in.uv);
  let duv2 = dpdy(in.uv);
  let tex = textureSample(mapTex, texSampler, in.uv);
  let nrmS = textureSample(normalTex, texSampler, in.uv).xyz;
  let orm = textureSample(ormTex, texSampler, in.uv);
  let emi = textureSample(emissiveTex, texSampler, in.uv).rgb;
  let Nraw = normalize(in.normal);
  let dndx = dpdx(Nraw);
  let dndy = dpdy(Nraw);

  let V = normalize(frame.cameraPos.xyz - in.worldPos);
  var N = select(-Nraw, Nraw, front);
  ${d?`N = normalize(cross(dp1, dp2)); N = select(N, -N, dot(N, V) < 0.0);`:``}
  let Ng = N;
  if (object.params.y > 0.0) {
    var mapN = nrmS * 2.0 - 1.0;
    mapN = vec3f(mapN.xy * object.params.y * vec2f(1.0, -1.0), mapN.z);
    N = lc_perturb(N, dp1, dp2, duv1, duv2, mapN);
  }

  var s: Surf;
  s.albedo = object.color.rgb * in.icolor.rgb * tex.rgb;
  s.alpha = object.color.a * in.icolor.a * tex.a;
  s.rough = object.pbr.x * orm.g;
  s.metal = object.pbr.y * orm.b;
  s.emissive = object.emissive.rgb * emi;
  s.N = N;
  s.ao = mix(1.0, orm.r, object.params.z);
  s.cc = object.pbr.z;
  s.ccRough = object.pbr.w;
  s.specular = object.params.w;
  ${p}
  s.rough = lc_specularAA(clamp(s.rough, 0.0, 1.0), dndx, dndy);

  var col = lc_shade(s, in.worldPos, V, Ng, in.clip.xy, object.mask.x, object.mask.y > 0u, object.params.x);
  if (object.emissive.w > 0.5) { col = lc_fog(col, in.worldPos); }
  return vec4f(col, saturate(s.alpha));
}
`:`
struct Surf { albedo: vec3f, alpha: f32, rough: f32, metal: f32, emissive: vec3f }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let tex = textureSample(mapTex, texSampler, in.uv);
  let V = normalize(frame.cameraPos.xyz - in.worldPos);
  let N = normalize(in.normal);
  var s: Surf;
  s.albedo = object.color.rgb * in.icolor.rgb * tex.rgb;
  s.alpha = object.color.a * in.icolor.a * tex.a;
  s.emissive = vec3f(0.0);
  ${p}
  var col = s.albedo + s.emissive;
  if (object.emissive.w > 0.5) { col = lc_fog(col, in.worldPos); }
  return vec4f(col, saturate(s.alpha));
}
`;return{code:[q,J,Ve,He,Ue,u?We:``,u?Ge:``,Et(n),jt,f,m,`
@fragment fn fs_prepass(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let N = select(-normalize(in.normal), normalize(in.normal), front);
  return vec4f(normalize((frame.view * vec4f(N, 0.0)).xyz), 1.0);
}
`].join(`
`),uniforms:t.nodes,version:e.version}}var Pt=`
${q}
${Y}
struct P { radius: f32, falloff: f32, fullW: f32, fullH: f32 }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var normalTex: texture_2d<f32>;
@group(0) @binding(3) var<uniform> p: P;

const PI = 3.14159265359;

fn viewPos(texel: vec2i) -> vec3f {
  let d = textureLoad(depthTex, texel, 0);
  let uv = (vec2f(texel) + 0.5) / vec2f(p.fullW, p.fullH);
  let v = frame.invProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, d, 1.0);
  return v.xyz / v.w;
}

fn ign(q: vec2f) -> f32 { return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715)))); }

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let full = vec2i(i32(p.fullW), i32(p.fullH));
  let texel = min(vec2i(in.pos.xy * 2.0), full - 1);
  let d = textureLoad(depthTex, texel, 0);
  if (d >= 1.0) { return vec4f(1.0); }
  let P = viewPos(texel);
  let N = normalize(textureLoad(normalTex, texel, 0).xyz);
  let V = normalize(-P);
  // Radius in pixels at this depth.
  let rPx = p.radius * frame.proj[1][1] * 0.5 * p.fullH / max(-P.z, 1e-3);
  if (rPx < 1.5) { return vec4f(1.0); }
  let radiusPx = min(rPx, 160.0);
  let noise = ign(in.pos.xy);
  let jitter = fract(noise * 7.13 + 0.37);
  let slices = 3u;
  let steps = 6u;
  var vis = 0.0;
  for (var s = 0u; s < slices; s++) {
    let phi = (f32(s) + noise) * PI / f32(slices);
    let dir2 = vec2f(cos(phi), sin(phi));
    let dirV = vec3f(dir2.x, -dir2.y, 0.0);
    let orthoDir = dirV - dot(dirV, V) * V;
    let axis = normalize(cross(dirV, V));
    let projN = N - axis * dot(N, axis);
    let projLen = length(projN) + 1e-5;
    let cosN = clamp(dot(projN, V) / projLen, -1.0, 1.0);
    let n = sign(dot(orthoDir, projN)) * acos(cosN);
    for (var side = 0u; side < 2u; side++) {
      let sgn = select(-1.0, 1.0, side == 1u);
      var maxCos = -1.0;
      for (var st = 0u; st < steps; st++) {
        var t = (f32(st) + jitter) / f32(steps);
        t = t * t;
        let off = vec2i(round(dir2 * sgn * max(t * radiusPx, 1.0 + f32(st))));
        let q = texel + off;
        if (any(q < vec2i(0)) || any(q >= full)) { break; }
        let S = viewPos(q);
        let D = S - P;
        let dist2 = dot(D, D);
        let c = dot(D * inverseSqrt(max(dist2, 1e-8)), V);
        let fall = saturate(1.0 - dist2 / (p.radius * p.radius * p.falloff));
        maxCos = max(maxCos, mix(-1.0, c, fall));
      }
      var h = sgn * acos(clamp(maxCos, -1.0, 1.0));
      if (side == 0u) { h = n + max(h - n, -PI * 0.5); } else { h = n + min(h - n, PI * 0.5); }
      vis += projLen * (cosN + 2.0 * h * sin(n) - cos(2.0 * h - n)) * 0.25;
    }
  }
  return vec4f(saturate(vis / f32(slices)));
}
`,Ft=`
${q}
${Y}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var aoHalf: texture_2d<f32>;

fn linZ(texel: vec2i) -> f32 {
  let d = textureLoad(depthTex, texel, 0);
  let v = frame.invProj * vec4f(0.0, 0.0, d, 1.0);
  return -v.z / v.w;
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let full = vec2i(textureDimensions(depthTex));
  let half = vec2i(textureDimensions(aoHalf));
  let texel = vec2i(in.pos.xy);
  let zc = linZ(texel);
  let hc = texel / 2;
  var sum = 0.0;
  var wsum = 0.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let h = clamp(hc + vec2i(i, j), vec2i(0), half - 1);
      let z = linZ(min(h * 2, full - 1));
      let w = exp(-abs(z - zc) / (zc * 0.03 + 1e-3)) * exp(-f32(i * i + j * j) * 0.18);
      sum += textureLoad(aoHalf, h, 0).r * w;
      wsum += w;
    }
  }
  return vec4f(sum / max(wsum, 1e-4));
}
`,It=`
${q}
${J}
${Ue}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let c = corners[i] * frame.bgParams.w * 1.05;
  return frame.viewProj * vec4f(c.x, frame.bgParams.z, c.y, 1.0);
}
@fragment fn fs() -> @location(0) vec4f {
  return vec4f((frame.view * vec4f(0.0, 1.0, 0.0, 0.0)).xyz, 1.0);
}
`,Lt=class{device;renderer;enabled;radius=.6;intensity=1;generation=0;view;white;normal=null;depth=null;half=null;result=null;gtaoPipeline;blurPipeline;groundPipeline;params;gtaoBG=null;blurBG=null;w=0;h=0;constructor(e,t,n){this.device=e,this.renderer=t,this.enabled=n!==!1,typeof n==`object`&&this.configure(n),this.white=e.createTexture({size:[1,1],format:`r16float`,usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}),e.queue.writeTexture({texture:this.white},new Uint16Array([15360]),{bytesPerRow:2},[1,1]),this.view=this.white.createView();let r=e.createShaderModule({code:Pt,label:`lucent gtao`});this.gtaoPipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:r,entryPoint:`vs_fullscreen`},fragment:{module:r,entryPoint:`fs`,targets:[{format:`r16float`}]}});let i=e.createShaderModule({code:Ft,label:`lucent gtao blur`});this.blurPipeline=e.createRenderPipeline({layout:`auto`,vertex:{module:i,entryPoint:`vs_fullscreen`},fragment:{module:i,entryPoint:`fs`,targets:[{format:`r16float`}]}});let a=t.module(It,`lucent ground prepass`);this.groundPipeline=e.createRenderPipeline({layout:e.createPipelineLayout({bindGroupLayouts:[t.frameLayout]}),vertex:{module:a,entryPoint:`vs`},fragment:{module:a,entryPoint:`fs`,targets:[{format:`rgba16float`}]},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`}}),this.params=e.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})}configure(e){typeof e==`boolean`?this.enabled=e:(this.enabled=!0,e.radius!==void 0&&(this.radius=e.radius),e.intensity!==void 0&&(this.intensity=e.intensity)),this.generation++,this.view=this.enabled&&this.result?this.result.createView():this.white?.createView()??this.view}resize(e,t){this.w=e,this.h=t;for(let e of[this.normal,this.depth,this.half,this.result])e?.destroy();let n=GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING;this.normal=this.device.createTexture({size:[e,t],format:`rgba16float`,usage:n,label:`lucent normals`}),this.depth=this.device.createTexture({size:[e,t],format:`depth32float`,usage:n,label:`lucent prepass depth`}),this.half=this.device.createTexture({size:[Math.max(1,e>>1),Math.max(1,t>>1)],format:`r16float`,usage:n}),this.result=this.device.createTexture({size:[e,t],format:`r16float`,usage:n,label:`lucent ao`}),this.gtaoBG=null,this.blurBG=null,this.view=this.enabled?this.result.createView():this.white.createView(),this.generation++}render(e,t,n,r){if(!this.normal||!this.depth||!this.half||!this.result)return;let i=this.renderer.frameGroup,a=e.beginRenderPass({label:`lucent prepass`,colorAttachments:[{view:this.normal.createView(),loadOp:`clear`,storeOp:`store`,clearValue:[0,0,1,0]}],depthStencilAttachment:{view:this.depth.createView(),depthClearValue:1,depthLoadOp:`clear`,depthStoreOp:`store`}});a.setBindGroup(0,i);for(let e of t)r(a,e);n&&(a.setPipeline(this.groundPipeline),a.setBindGroup(0,i),a.draw(6)),a.end(),this.device.queue.writeBuffer(this.params,0,new Float32Array([this.radius,1,this.w,this.h])),this.gtaoBG||(this.gtaoBG=this.device.createBindGroup({layout:this.gtaoPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.renderer.frameUniform}},{binding:1,resource:this.depth.createView()},{binding:2,resource:this.normal.createView()},{binding:3,resource:{buffer:this.params}}]}),this.blurBG=this.device.createBindGroup({layout:this.blurPipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:this.renderer.frameUniform}},{binding:1,resource:this.depth.createView()},{binding:2,resource:this.half.createView()}]}));let o=(t,n,r)=>{let i=e.beginRenderPass({colorAttachments:[{view:t.createView(),loadOp:`clear`,storeOp:`store`,clearValue:[1,1,1,1]}]});i.setPipeline(n),i.setBindGroup(0,r),i.draw(3),i.end()};o(this.half,this.gtaoPipeline,this.gtaoBG),o(this.result,this.blurPipeline,this.blurBG)}dispose(){for(let e of[this.normal,this.depth,this.half,this.result,this.white])e?.destroy();this.params.destroy()}},Rt=512,$=`rgba16float`,zt=`depth24plus`,Bt=class t{device;canvas;context;format;post;textures;ibl;lights;ao;pixelRatio;samples;info={drawCalls:0,triangles:0,pipelines:0,lights:0,shadowViews:0,envBakes:0,cpuMs:0};width=0;height=0;frameBuffer;frameData=new ArrayBuffer(Rt);objectData=new ArrayBuffer(288);frameLayout;shadowFrameLayout;objectLayout;mainLayout;shadowLayout;envLayout;modules=new Map;pipelines=new Map;identityInstance;shadowCmp;envSampler;clampSampler;frameBindGroup=null;frameKey=``;shadowBindGroup=null;shadowKey=``;msaaTex=null;hdrTex=null;depthTex=null;backgroundPipeline;groundPipeline;static async create(e){let n=await Be();return new t(n,e)}constructor(e,t){this.device=e,this.canvas=t.canvas,this.pixelRatio=t.pixelRatio??2,this.samples=t.samples??4;let n=this.canvas.getContext(`webgpu`);if(!n)throw Error(`[lucent] could not get a WebGPU context for the canvas`);this.context=n,this.format=navigator.gpu.getPreferredCanvasFormat(),this.context.configure({device:e,format:this.format,alphaMode:`premultiplied`}),this.textures=new Ye(e),this.post=new xt(e,this.format,this.textures.black),this.post.configure(t),this.ibl=new ut(e),this.lights=new _t(e);let r=GPUShaderStage.FRAGMENT,i=GPUShaderStage.VERTEX|r,a=e=>({binding:e,visibility:r,buffer:{type:`read-only-storage`}});this.frameLayout=e.createBindGroupLayout({label:`lucent frame`,entries:[{binding:0,visibility:i,buffer:{}},a(1),a(2),a(3),a(4),a(5),{binding:6,visibility:r,texture:{sampleType:`depth`,viewDimension:`2d-array`}},{binding:7,visibility:r,texture:{sampleType:`depth`,viewDimension:`2d-array`}},{binding:8,visibility:r,sampler:{type:`comparison`}},{binding:9,visibility:r,texture:{viewDimension:`cube`}},{binding:10,visibility:r,sampler:{}},{binding:11,visibility:r,texture:{}},{binding:12,visibility:r,texture:{}},{binding:13,visibility:r,sampler:{}}]}),this.shadowFrameLayout=e.createBindGroupLayout({label:`lucent shadow frame`,entries:[{binding:0,visibility:i,buffer:{}},{binding:14,visibility:GPUShaderStage.VERTEX,buffer:{hasDynamicOffset:!0,minBindingSize:64}}]}),this.objectLayout=e.createBindGroupLayout({label:`lucent object`,entries:[{binding:0,visibility:i,buffer:{}},{binding:1,visibility:i,buffer:{type:`read-only-storage`}},{binding:2,visibility:r,texture:{}},{binding:3,visibility:r,texture:{}},{binding:4,visibility:r,texture:{}},{binding:5,visibility:r,texture:{}},{binding:6,visibility:r,sampler:{}}]}),this.mainLayout=e.createPipelineLayout({bindGroupLayouts:[this.frameLayout,this.objectLayout]}),this.shadowLayout=e.createPipelineLayout({bindGroupLayouts:[this.shadowFrameLayout,this.objectLayout]}),this.envLayout=e.createPipelineLayout({bindGroupLayouts:[this.frameLayout]}),this.frameBuffer=e.createBuffer({size:Rt,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,label:`lucent frame`}),this.identityInstance=e.createBuffer({size:80,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});let o=new Float32Array(20);o.set(z.create()),o.set([1,1,1,1],16),e.queue.writeBuffer(this.identityInstance,0,o),this.shadowCmp=e.createSampler({compare:`less-equal`,minFilter:`linear`,magFilter:`linear`}),this.envSampler=e.createSampler({minFilter:`linear`,magFilter:`linear`,mipmapFilter:`linear`}),this.clampSampler=e.createSampler({minFilter:`linear`,magFilter:`linear`,addressModeU:`clamp-to-edge`,addressModeV:`clamp-to-edge`}),this.ao=new Lt(e,this,t.ao??!0);let s=e.createShaderModule({code:Ke,label:`lucent background`});this.backgroundPipeline=e.createRenderPipeline({label:`lucent background`,layout:this.envLayout,vertex:{module:s,entryPoint:`vs_fullscreen`},fragment:{module:s,entryPoint:`fs`,targets:[{format:$}]},depthStencil:{format:zt,depthWriteEnabled:!1,depthCompare:`always`},multisample:{count:this.samples}});let c=this.module(qe,`lucent ground`);this.groundPipeline=e.createRenderPipeline({label:`lucent ground`,layout:this.envLayout,vertex:{module:c,entryPoint:`vs`},fragment:{module:c,entryPoint:`fs`,targets:[{format:$,blend:{color:{srcFactor:`src-alpha`,dstFactor:`one-minus-src-alpha`},alpha:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`}}}]},depthStencil:{format:zt,depthWriteEnabled:!0,depthCompare:`less`},multisample:{count:this.samples}})}resize(){let e=Math.min(window.devicePixelRatio||1,this.pixelRatio),t=Math.max(1,Math.round(this.canvas.clientWidth*e)),n=Math.max(1,Math.round(this.canvas.clientHeight*e));t===this.width&&n===this.height&&this.hdrTex||(this.width=t,this.height=n,this.canvas.width=t,this.canvas.height=n,this.msaaTex?.destroy(),this.hdrTex?.destroy(),this.depthTex?.destroy(),this.hdrTex=this.device.createTexture({size:[t,n],format:$,label:`lucent hdr`,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}),this.msaaTex=this.samples>1?this.device.createTexture({size:[t,n],format:$,sampleCount:this.samples,usage:GPUTextureUsage.RENDER_ATTACHMENT}):null,this.depthTex=this.device.createTexture({size:[t,n],format:zt,sampleCount:this.samples,usage:GPUTextureUsage.RENDER_ATTACHMENT}),this.post.resize(this.hdrTex),this.ao.resize(t,n))}ensureFrameBindGroup(){let e=`${this.ibl.generation}|${this.lights.generation}|${this.ao.generation}`;if(this.frameBindGroup&&e===this.frameKey)return;let t=this.lights;this.frameBindGroup=this.device.createBindGroup({layout:this.frameLayout,label:`lucent frame`,entries:[{binding:0,resource:{buffer:this.frameBuffer}},{binding:1,resource:{buffer:t.lightsBuffer}},{binding:2,resource:{buffer:t.viewsBuffer}},{binding:3,resource:{buffer:t.clusterCounts}},{binding:4,resource:{buffer:t.clusterIndices}},{binding:5,resource:{buffer:this.ibl.sh}},{binding:6,resource:t.sunAtlas.createView({dimension:`2d-array`})},{binding:7,resource:t.localAtlas.createView({dimension:`2d-array`})},{binding:8,resource:this.shadowCmp},{binding:9,resource:this.ibl.cube.createView({dimension:`cube`})},{binding:10,resource:this.envSampler},{binding:11,resource:this.ibl.dfg.createView()},{binding:12,resource:this.ao.view},{binding:13,resource:this.clampSampler}]}),this.frameKey=e}ensureShadowBindGroup(){let e=`${this.lights.generation}`;this.shadowBindGroup&&e===this.shadowKey||(this.shadowBindGroup=this.device.createBindGroup({layout:this.shadowFrameLayout,entries:[{binding:0,resource:{buffer:this.frameBuffer}},{binding:14,resource:{buffer:this.lights.camBuffer,size:64}}]}),this.shadowKey=e)}render(t,n,r=0){let i=performance.now();this.resize(),t.updateWorld(),n.parent||n.updateWorld(),n.updateMatrices(this.width/this.height);let a=[],o=[],s=e=>{if(e.visible){e instanceof U?(e.beforeRender?.(),a.push(e)):e instanceof H&&e.intensity>0&&o.push(e);for(let t of e.children)s(t)}};s(t),this.ibl.update(t.environment)&&this.info.envBakes++;let c=a.filter(e=>e.castShadow&&!e.material.transparent);this.lights.prepare(o,n,this.bounds(c)),this.ensureFrameBindGroup(),this.writeFrame(t,n,r);for(let e of a)this.prepareMesh(e);let l=this.device.createCommandEncoder({label:`lucent frame`});if(this.info.drawCalls=0,this.info.triangles=0,this.lights.encodeClusters(l,this.frameBuffer),this.lights.views.length){this.ensureShadowBindGroup();let e=this.lights;e.views.forEach((t,n)=>{let r=t.atlas===`sun`?e.sunAtlas:e.localAtlas,i=l.beginRenderPass({label:`lucent shadow`,colorAttachments:[],depthStencilAttachment:{view:r.createView({dimension:`2d`,baseArrayLayer:t.layer,arrayLayerCount:1}),depthClearValue:1,depthLoadOp:`clear`,depthStoreOp:`store`}});i.setBindGroup(0,this.shadowBindGroup,[n*256]);for(let e of c){let n=this.worldSphere(e);ht(t.planes,n.center,n.radius)&&this.draw(i,e,!0)}i.end()})}let u=[],d=[],f=n.worldPosition;for(let t of a)if(t.material.transparent){let n=z.transformPoint(t.worldMatrix,t.geometry.boundingSphere.center);d.push({m:t,d:e.distance(n,f)})}else u.push(t);u.sort((e,t)=>e.renderOrder-t.renderOrder||e.material.id-t.material.id),d.sort((e,t)=>e.m.renderOrder-t.m.renderOrder||t.d-e.d),this.ao.enabled&&this.ao.render(l,u,t.ground.enabled,(e,t)=>this.draw(e,t,!1,!0));let p=t.background===`transparent`,m=l.beginRenderPass({label:`lucent main`,colorAttachments:[{view:(this.msaaTex??this.hdrTex).createView(),resolveTarget:this.msaaTex?this.hdrTex.createView():void 0,loadOp:`clear`,storeOp:this.msaaTex?`discard`:`store`,clearValue:[0,0,0,0]}],depthStencilAttachment:{view:this.depthTex.createView(),depthClearValue:1,depthLoadOp:`clear`,depthStoreOp:`discard`}});m.setBindGroup(0,this.frameBindGroup),p||(m.setPipeline(this.backgroundPipeline),m.draw(3));for(let e of u)this.draw(m,e,!1);t.ground.enabled&&(m.setPipeline(this.groundPipeline),m.setBindGroup(0,this.frameBindGroup),m.draw(6));for(let{m:e}of d)this.draw(m,e,!1);m.end(),this.post.render(l,this.context.getCurrentTexture().createView(),r,p),this.device.queue.submit([l.finish()]),this.info.pipelines=this.pipelines.size,this.info.lights=o.length,this.info.shadowViews=this.lights.views.length,this.info.cpuMs=performance.now()-i}worldSphere(e){let t=e instanceof W?e.boundingSphere:e.geometry.boundingSphere;return{center:z.transformPoint(e.worldMatrix,t.center),radius:t.radius*z.maxScale(e.worldMatrix)*(e.material.nodes.displacement?1.5:1)}}bounds(t){if(!t.length)return null;let n=[1/0,1/0,1/0],r=[-1/0,-1/0,-1/0];for(let e of t){let t=this.worldSphere(e);for(let e=0;e<3;e++)n[e]=Math.min(n[e],t.center[e]-t.radius),r[e]=Math.max(r[e],t.center[e]+t.radius)}return{center:e.lerp(n,r,.5),radius:Math.max(.25,e.distance(n,r)/2)}}writeFrame(e,t,n){let r=new Float32Array(this.frameData),i=new Uint32Array(this.frameData),a=e.environment;r.set(t.viewProjection,0),r.set(t.view,16),r.set(t.projection,32),r.set(t.inverseViewProjection,48),r.set(z.invert(z.create(),t.projection),64);let o=t.worldPosition;r.set([o[0],o[1],o[2],n],80),r.set([this.width,this.height,1/this.width,1/this.height],84);let s=-a.rotation*Math.PI/180;r.set([a.intensity,Math.cos(s),Math.sin(s),5],88);let c=e.background;c===`environment`?r.set([0,0,0,0],92):c===`transparent`?r.set([0,0,0,2],92):r.set([c.r,c.g,c.b,1],92);let l=e.ground;r.set([e.backgroundBlur??a.backgroundBlur,e.backgroundIntensity,l.y,l.enabled?l.radius:0],96);let u=l.color??a.ground;r.set([u.r,u.g,u.b,l.roughness],100);let d=e.fog.color??a.horizon;r.set([d.r,d.g,d.b,e.fog.density],104);let f=Math.max(t.near,.05),p=Math.min(t.far,300),m=Math.log(p/f);r.set([f,p,K.z/m,-K.z*Math.log(f)/m],108),i.set([K.x,K.y,K.z,K.max],112),i.set([this.lights.dirCount,this.lights.total,+!!this.ao.enabled,0],116),r.set(this.lights.cascades,120),r.set([this.ao.intensity,a.sweep,0,0],124),this.device.queue.writeBuffer(this.frameBuffer,0,this.frameData)}uploadGeometry(e){if(e.gpu&&e.gpu.device===this.device)return(e.gpu.version??0)!==e.version&&(this.device.queue.writeBuffer(e.gpu.vertex,0,e.interleaved()),e.gpu.version=e.version),e.gpu;let t=e.interleaved(),n=this.device.createBuffer({size:t.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});this.device.queue.writeBuffer(n,0,t);let r=e.indices,i=Math.ceil(r.byteLength/4)*4,a=this.device.createBuffer({size:Math.max(4,i),usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});if(r.byteLength%4==0)this.device.queue.writeBuffer(a,0,r);else{let e=new Uint16Array(i/2);e.set(r),this.device.queue.writeBuffer(a,0,e)}return e.gpu={vertex:n,index:a,format:r instanceof Uint32Array?`uint32`:`uint16`,device:this.device,version:e.version},e.gpu}prepareMesh(e){this.uploadGeometry(e.geometry);let t=e.gpu;t||(t={buffer:this.device.createBuffer({size:288,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),bindGroup:null,bindKey:``,instanceBuffer:null,instanceCapacity:0},e.gpu=t),e instanceof W&&e.dirty&&((!t.instanceBuffer||t.instanceCapacity<e.count)&&(t.instanceBuffer?.destroy(),t.instanceBuffer=this.device.createBuffer({size:Math.max(80,e.count*80),usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}),t.instanceCapacity=e.count,t.bindKey=``),this.device.queue.writeBuffer(t.instanceBuffer,0,e.data),e.dirty=!1);let n=e.material,r=n instanceof L?n:null,i=this.textures.get(n.map,this.textures.white),a=this.textures.get(r?.normalMap??null,this.textures.flatNormal),o=this.textures.get(r?.metalRoughnessMap??null,this.textures.white),s=this.textures.get(r?.emissiveMap??null,this.textures.white),c=this.textures.sampler(n.map??r?.normalMap??null),l=`${n.map?.id}:${n.map?.version}|${r?.normalMap?.id}:${r?.normalMap?.version}|${r?.metalRoughnessMap?.id}|${r?.emissiveMap?.id}|${t.instanceCapacity}`;t.bindKey===l&&t.bindGroup||(t.bindGroup=this.device.createBindGroup({layout:this.objectLayout,entries:[{binding:0,resource:{buffer:t.buffer}},{binding:1,resource:{buffer:t.instanceBuffer??this.identityInstance}},{binding:2,resource:i.createView()},{binding:3,resource:a.createView()},{binding:4,resource:o.createView()},{binding:5,resource:s.createView()},{binding:6,resource:c}]}),t.bindKey=l);let u=new Float32Array(this.objectData),d=new Uint32Array(this.objectData);if(u.set(e.worldMatrix,0),u.set([n.color.r,n.color.g,n.color.b,n.opacity],16),r){let e=r.emissive.scale(r.emissiveIntensity);u.set([e.r,e.g,e.b,+!!n.fog],20),u.set([r.roughness,r.metalness,r.clearcoat,r.clearcoatRoughness],24),u.set([r.envIntensity,r.normalMap?r.normalScale:0,+!!r.occlusionFromMetalRoughness,r.specularIntensity],28)}else u.set([0,0,0,+!!n.fog],20),u.fill(0,24,32);let f=n.map?.options.repeat??[1,1];u.set([f[0],f[1],0,0],32),d.set([e.lightMask>>>0,+!!e.receiveShadow,0,0],36),Mt(n).uniforms.forEach((e,t)=>u.set(e.read(),40+t*4)),this.device.queue.writeBuffer(t.buffer,0,this.objectData)}module(e,t=`lucent material`){let n=this.modules.get(e);return n||(n=this.device.createShaderModule({code:e,label:t}),n.getCompilationInfo().then(n=>{for(let r of n.messages)r.type===`error`&&console.error(`[lucent] shader error in ${t} (line ${r.lineNum}): ${r.message}\n${e.split(`
`)[r.lineNum-1]??``}`)}),this.modules.set(e,n)),n}pipeline(e,t,n=!1){let r=Mt(e),i=e.depthWrite??!e.transparent,a=e.side===`double`?`none`:e.side===`back`?`front`:`back`,o=`${t?`S`:n?`P`:`M`}|${a}|${e.transparent?e.blending:`opaque`}|${i}|${r.code}`,s=this.pipelines.get(o);if(s)return s;let c=this.module(r.code),l={module:c,entryPoint:t?`vs_shadow`:`vs`,buffers:[{arrayStride:48,attributes:[{shaderLocation:0,offset:0,format:`float32x3`},{shaderLocation:1,offset:12,format:`float32x3`},{shaderLocation:2,offset:24,format:`float32x2`},{shaderLocation:3,offset:32,format:`float32x4`}]}]};if(t)s=this.device.createRenderPipeline({label:`lucent shadow`,layout:this.shadowLayout,vertex:l,primitive:{topology:`triangle-list`,cullMode:`none`},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`,depthBias:1,depthBiasSlopeScale:1.5}});else if(n)s=this.device.createRenderPipeline({label:`lucent prepass`,layout:this.mainLayout,vertex:l,fragment:{module:c,entryPoint:`fs_prepass`,targets:[{format:`rgba16float`}]},primitive:{topology:`triangle-list`,cullMode:a},depthStencil:{format:`depth32float`,depthWriteEnabled:!0,depthCompare:`less`}});else{let t;e.transparent&&(t=e.blending===`additive`?{color:{srcFactor:`src-alpha`,dstFactor:`one`},alpha:{srcFactor:`zero`,dstFactor:`one`}}:e.blending===`glass`?{color:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`},alpha:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`}}:{color:{srcFactor:`src-alpha`,dstFactor:`one-minus-src-alpha`},alpha:{srcFactor:`one`,dstFactor:`one-minus-src-alpha`}}),s=this.device.createRenderPipeline({label:`lucent ${e.kind}`,layout:this.mainLayout,vertex:l,fragment:{module:c,entryPoint:`fs`,targets:[{format:$,blend:t}]},primitive:{topology:`triangle-list`,cullMode:a},depthStencil:{format:zt,depthWriteEnabled:i,depthCompare:`less`},multisample:{count:this.samples}})}return this.pipelines.set(o,s),s}draw(e,t,n,r=!1){let i=t.gpu,a=t.geometry.gpu;e.setPipeline(this.pipeline(t.material,n,r)),r&&e.setBindGroup(0,this.frameBindGroup),e.setBindGroup(1,i.bindGroup),e.setVertexBuffer(0,a.vertex),e.setIndexBuffer(a.index,a.format);let o=t instanceof W?t.count:1;e.drawIndexed(t.geometry.indices.length,o),this.info.drawCalls++,this.info.triangles+=t.geometry.indices.length/3*o}get frameUniform(){return this.frameBuffer}get frameGroup(){return this.frameBindGroup}dispose(){this.post.dispose(),this.frameBuffer.destroy(),this.lights.dispose(),this.ibl.dispose(),this.ao.dispose(),this.msaaTex?.destroy(),this.hdrTex?.destroy(),this.depthTex?.destroy(),this.context.unconfigure()}};function Vt(t,n,r){let i=z.transformPoint(t.inverseViewProjection,[n,r,0]),a=z.transformPoint(t.inverseViewProjection,[n,r,1]);return{origin:i,direction:e.normalize(e.sub(a,i))}}function Ht(t,n,r){let i=e.sub(n,t.origin),a=e.dot(i,t.direction);return e.dot(i,i)-a*a<=r*r&&a>=-r}function Ut(e,t,n,r,i,a){let o=n[r*3],s=n[r*3+1],c=n[r*3+2],l=n[i*3]-o,u=n[i*3+1]-s,d=n[i*3+2]-c,f=n[a*3]-o,p=n[a*3+1]-s,m=n[a*3+2]-c,h=t[1]*m-t[2]*p,g=t[2]*f-t[0]*m,_=t[0]*p-t[1]*f,v=l*h+u*g+d*_;if(Math.abs(v)<1e-10)return-1;let y=1/v,b=e[0]-o,x=e[1]-s,S=e[2]-c,C=(b*h+x*g+S*_)*y;if(C<0||C>1)return-1;let w=x*d-S*u,T=S*l-b*d,E=b*u-x*l,D=(t[0]*w+t[1]*T+t[2]*E)*y;if(D<0||C+D>1)return-1;let O=(f*w+p*T+m*E)*y;return O>1e-6?O:-1}function Wt(t,n,r){let i=z.invert(z.create(),n);if(!i)return null;let a=z.transformPoint(i,t.origin),o=z.transformDirection(i,t.direction),s=r.geometry;if(!Ht({origin:a,direction:e.normalize(o)},s.boundingSphere.center,s.boundingSphere.radius))return null;let c=1/0,l=s.indices;for(let e=0;e<l.length;e+=3){let t=Ut(a,o,s.positions,l[e],l[e+1],l[e+2]);t>0&&t<c&&(c=t)}if(c===1/0)return null;let u=e.add(a,e.scale(o,c)),d=z.transformPoint(n,u);return{t:e.distance(d,t.origin),point:d}}function Gt(e,t,n=()=>!0){let r=[];return e.traverse(e=>{if(!e.visible)return!1;if(e instanceof U&&n(e)){if(e instanceof W){let n=z.create(),i=e.geometry.boundingSphere;for(let a=0;a<e.count;a++){if(z.multiply(n,e.worldMatrix,e.getMatrixAt(a)),!Ht(t,z.transformPoint(n,i.center),i.radius*z.maxScale(n)))continue;let o=Wt(t,n,e);o&&r.push({object:e,point:o.point,distance:o.t,instance:a})}}else{let n=e.geometry.boundingSphere;if(!Ht(t,z.transformPoint(e.worldMatrix,n.center),n.radius*z.maxScale(e.worldMatrix)*(e.material.nodes.displacement?1.5:1)))return;let i=Wt(t,e.worldMatrix,e);i&&r.push({object:e,point:i.point,distance:i.t,instance:-1})}}}),r.sort((e,t)=>e.distance-t.distance)}var Kt=class extends V{environment;background=`environment`;backgroundBlur=null;backgroundIntensity=1;ground={enabled:!0,y:0,color:null,radius:9,roughness:.85};fog={color:null,density:0};constructor(e=`studio`){super(),this.environment=new it(e)}setEnvironment(e){this.environment.set(e)}setBackground(e){this.background=e===`environment`||e===`transparent`?e:i.from(e)}setGround(e){let t=typeof e==`string`||typeof e==`number`||Array.isArray(e)||e instanceof i?{color:e}:e;typeof t==`boolean`?this.ground.enabled=t:(this.ground.enabled=!0,t.y!==void 0&&(this.ground.y=t.y),t.radius!==void 0&&(this.ground.radius=t.radius),t.roughness!==void 0&&(this.ground.roughness=t.roughness),t.color!==void 0&&(this.ground.color=i.from(t.color)))}setFog(e){this.fog=e?{color:e.color?i.from(e.color):null,density:e.density}:{color:null,density:0}}},qt=class{renderer;scene;camera;controls;sun;time=d(0);frame=d(0);timeScale=1;handlers=new Set;beforeHandlers=new Set;raf=0;running=!1;visible=!0;last=0;elapsed=0;frameCount=0;pointer=null;hovered=null;downAt=null;cleanups=[];sunAuto;constructor(e,n={},r){this.renderer=e;let i=e.canvas;this.scene=new Kt(r??`studio`),n.background&&this.scene.setBackground(n.background),n.backgroundBlur!==void 0&&(this.scene.backgroundBlur=n.backgroundBlur),n.ground!==void 0&&this.scene.setGround(n.ground),n.fog&&this.scene.setFog(n.fog),this.camera=new Le(n.camera?.fov??40),n.camera?.position&&(this.camera.position=[...n.camera.position]),n.camera?.target&&(this.camera.target=[...n.camera.target]);let a=n.sun??!0;if(this.sunAuto=a===!0||typeof a==`object`&&!a.direction&&!a.color&&!a.temperature&&a.intensity===void 0&&a.angle===void 0,a){let e=typeof a==`object`?a:{},t=new je;t.name=`sun`,e.mapSize!==void 0&&(t.shadow.mapSize=e.mapSize),e.cascades!==void 0&&(t.shadow.cascades=e.cascades),e.castShadow!==void 0&&(t.castShadow=e.castShadow),this.sun=t,this.applySun(e),this.scene.add(t)}else this.sun=null;let o=n.controls??!0;this.controls=o?new t(this.camera,i,typeof o==`object`?o:{}):null;let s=e=>{this.pointer={x:e.clientX,y:e.clientY,event:e}},c=e=>this.downAt={x:e.clientX,y:e.clientY},l=e=>{if(!this.downAt||Math.hypot(e.clientX-this.downAt.x,e.clientY-this.downAt.y)>5)return;this.downAt=null;let t=this.pickAt(e.clientX,e.clientY,e=>!!e.onClick);t&&t.object.onClick({...t,event:e})},u=()=>this.pointer=null;if(i.addEventListener(`pointermove`,s),i.addEventListener(`pointerdown`,c),i.addEventListener(`pointerup`,l),i.addEventListener(`pointerleave`,u),this.cleanups.push(()=>{i.removeEventListener(`pointermove`,s),i.removeEventListener(`pointerdown`,c),i.removeEventListener(`pointerup`,l),i.removeEventListener(`pointerleave`,u)}),n.pauseWhenHidden??!0){let e=new IntersectionObserver(e=>{this.visible=e.some(e=>e.isIntersecting)});e.observe(i),this.cleanups.push(()=>e.disconnect())}}applySun(t={}){let n=this.sun;if(!n)return;let r=this.scene.environment,a=t.direction?e.normalize(t.direction):r.sunDirection;n.position=e.scale(a,10),n.color=t.temperature?Ae(t.temperature):t.color?i.from(t.color):r.sunColor,n.intensity=t.intensity??r.sunIntensity,n.angle=t.angle??r.sunAngle}get canvas(){return this.renderer.canvas}add(e,...t){return this.scene.add(e,...t),e}remove(...e){this.scene.remove(...e)}async setEnvironment(e){this.scene.setEnvironment(await Zt(e)),this.sunAuto&&this.applySun()}onBeforeFrame(e){return this.beforeHandlers.add(e),()=>this.beforeHandlers.delete(e)}onFrame(e){return this.handlers.add(e),()=>this.handlers.delete(e)}pickAt(e,t,n){let r=this.canvas.getBoundingClientRect(),i=(e-r.left)/r.width*2-1,a=-((t-r.top)/r.height*2-1);return Gt(this.scene,Vt(this.camera,i,a),n)[0]??null}updateHover(){let e=null;this.pointer&&(e=this.pickAt(this.pointer.x,this.pointer.y,e=>e.interactive));let t=this.hovered,n=t&&e&&t.mesh===e.object&&t.instance===e.instance,r=this.pointer?.event??new PointerEvent(`pointerleave`);n||(t&&t.mesh.onPointerLeave?.({object:t.mesh,point:[0,0,0],distance:0,instance:t.instance,event:r}),e&&e.object.onPointerEnter?.({...e,event:r}),this.hovered=e?{mesh:e.object,instance:e.instance}:null),e&&e.object.onPointerMove?.({...e,event:r}),this.canvas.style.cursor=e&&(e.object.onClick||e.object.onPointerEnter)?`pointer`:``}get playing(){return this.running}renderFrame(e=0){this.tick(this.elapsed+e*this.timeScale,e*this.timeScale)}seek(e){this.tick(Math.max(0,e),0)}step(e=1/60){this.tick(this.elapsed+e,e)}async renderAt(e){this.seek(e),await this.renderer.device.queue.onSubmittedWorkDone()}tick(e,t){this.elapsed=e;let n={time:e,dt:t,frame:this.frameCount++};h(()=>{this.time.value=n.time,this.frame.value=n.frame});for(let e of this.beforeHandlers)e(n);for(let e of this.handlers)e(n);this.scene.traverse(e=>{e.onFrame?.(e,n)}),this.controls?.enabled&&this.controls.update(t),(this.pointer||this.hovered)&&this.updateHover(),this.renderer.render(this.scene,this.camera,n.time)}play(){this.start()}pause(){this.stop()}start(){if(this.running)return;this.running=!0,this.last=performance.now();let e=t=>{if(!this.running)return;this.raf=requestAnimationFrame(e);let n=Math.min(.1,(t-this.last)/1e3);this.last=t,this.visible&&!document.hidden&&this.renderFrame(n)};this.raf=requestAnimationFrame(e)}stop(){this.running=!1,cancelAnimationFrame(this.raf)}dispose(){this.stop();let e=globalThis;e.__lucentApps=e.__lucentApps?.filter(e=>e!==this);for(let e of this.cleanups)e();this.controls?.dispose(),this.scene.dispose(),this.renderer.dispose()}};function Jt(e){let t=typeof e==`string`?document.querySelector(e):e;if(!t)throw Error(`[lucent] no element matches "${e}"`);if(t instanceof HTMLCanvasElement)return t;let n=document.createElement(`canvas`);return n.style.cssText=`display:block;width:100%;height:100%;outline:none`,t.appendChild(n),n}function Yt(e,t){let n=e.parentElement;if(!n)return;let r=document.createElement(`div`);r.className=`lucent-fallback`,r.style.cssText=`position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;font:500 14px/1.5 system-ui,sans-serif;color:#9a98a6;`,r.innerHTML=`<div><div style="font-size:18px;color:#e6e4ee;margin-bottom:6px">WebGPU isn't available here</div>${t}<br>Try a recent Chrome, Edge or Safari.</div>`,getComputedStyle(n).position===`static`&&(n.style.position=`relative`),n.appendChild(r)}var Xt=new Map;async function Zt(e){let t=e=>{let t=Xt.get(e);return t||Xt.set(e,t=Xe(e)),t};if(typeof e==`string`)return e.endsWith(`.hdr`)?{hdri:await t(e)}:e;let{hdri:n,...r}=e;return{...r,hdri:typeof n==`string`?await t(n):n??null}}async function Qt(e,t={}){let n=Jt(e),r=Zt(t.environment??`studio`),i;try{i=await Bt.create({canvas:n,...t})}catch(e){throw(t.fallback??!0)&&Yt(n,e instanceof Re?e.message.replace(`[lucent] WebGPU is not available: `,`Reason: `):String(e)),e}let a=new qt(i,t,await r),o=globalThis;(o.__lucentApps??=[]).push(a);let s=globalThis.__lucentHoldTime===!0;return(t.autoplay??!0)&&!s?a.start():a.seek(0),a}var $t=class{positions;normals;uvs;indices;colors;vertexCount;boundingSphere;version=0;gpu=null;constructor(e,t,n,r,i=null){if(this.positions=e,this.normals=t,this.uvs=n,this.indices=r,this.colors=i,this.vertexCount=e.length/3,t.length!==e.length)throw Error(`[lucent] normals must match positions`);if(i&&i.length!==e.length/3*4)throw Error(`[lucent] colors need 4 values (r, g, b, a) per vertex`);this.boundingSphere=en(e)}changed(){this.boundingSphere=en(this.positions),this.version++}packed=null;interleaved(){let e=this.vertexCount,t=this.positions,n=this.normals,r=this.uvs,i=this.colors,a=this.packed??=new Float32Array(e*12);for(let o=0,s=0,c=0,l=0,u=0;o<e;o++,s+=12,c+=3,l+=2,u+=4)a[s]=t[c],a[s+1]=t[c+1],a[s+2]=t[c+2],a[s+3]=n[c],a[s+4]=n[c+1],a[s+5]=n[c+2],a[s+6]=r[l]??0,a[s+7]=r[l+1]??0,i?(a[s+8]=i[u],a[s+9]=i[u+1],a[s+10]=i[u+2],a[s+11]=i[u+3]):(a[s+8]=1,a[s+9]=1,a[s+10]=1,a[s+11]=1);return a}dispose(){this.gpu?.vertex.destroy(),this.gpu?.index.destroy(),this.gpu=null}};function en(e){let t=[1/0,1/0,1/0],n=[-1/0,-1/0,-1/0];for(let r=0;r<e.length;r+=3)for(let i=0;i<3;i++)t[i]=Math.min(t[i],e[r+i]),n[i]=Math.max(n[i],e[r+i]);if(e.length===0)return{center:[0,0,0],radius:0};let r=[(t[0]+n[0])/2,(t[1]+n[1])/2,(t[2]+n[2])/2],i=0;for(let t=0;t<e.length;t+=3){let n=e[t]-r[0],a=e[t+1]-r[1],o=e[t+2]-r[2];i=Math.max(i,n*n+a*a+o*o)}return{center:r,radius:Math.sqrt(i)}}function tn(e,t){let n=new Float32Array(e.length);for(let r=0;r<t.length;r+=3){let i=t[r]*3,a=t[r+1]*3,o=t[r+2]*3,s=e[a]-e[i],c=e[a+1]-e[i+1],l=e[a+2]-e[i+2],u=e[o]-e[i],d=e[o+1]-e[i+1],f=e[o+2]-e[i+2],p=c*f-l*d,m=l*u-s*f,h=s*d-c*u;for(let e of[i,a,o])n[e]+=p,n[e+1]+=m,n[e+2]+=h}for(let e=0;e<n.length;e+=3){let t=Math.hypot(n[e],n[e+1],n[e+2])||1;n[e]/=t,n[e+1]/=t,n[e+2]/=t}return n}var nn=class{pos=[];nrm=[];uv=[];idx=[];vertex(e,t,n,r){return this.pos.push(e[0],e[1],e[2]),this.nrm.push(t[0],t[1],t[2]),this.uv.push(n,r),this.pos.length/3-1}grid(e,t,n,r=!1){for(let i=0;i<n;i++)for(let n=0;n<t;n++){let a=e+i*(t+1)+n,o=a+1,s=a+t+1,c=s+1;r?this.idx.push(a,o,s,o,c,s):this.idx.push(a,s,o,o,s,c)}}build(){let e=this.pos.length/3>65535?new Uint32Array(this.idx):new Uint16Array(this.idx);return new $t(new Float32Array(this.pos),new Float32Array(this.nrm),new Float32Array(this.uv),e)}};export{Se as A,m as B,fe as C,Ce as D,pe as E,de as F,a as G,v as H,ae as I,e as K,I as L,ye as M,_e as N,ve as O,ue as P,ce as R,De as S,xe as T,d as U,p as V,i as W,Te as _,Ct as a,Oe as b,W as c,Pe as d,Ne as f,z as g,B as h,Qt as i,oe as j,be as k,U as l,ke as m,nn as n,Tt as o,Ae as p,tn as r,ze as s,$t as t,Me as u,L as v,ie as w,R as x,Ee as y,y as z};