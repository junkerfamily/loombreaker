/* Loombreaker: a one-mile canyon run.
 *
 * Everything is simulated in "canyon space": x (across), y (height), s (distance
 * flown). map() bends that onto the winding canyon in the world, so collision
 * maths stays simple however much the canyon twists. Enemies and shots store
 * their distance RELATIVE to the player (ds).
 */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const V3 = THREE.Vector3;

// ---------- tuning ----------
const END = 5400;            // canyon length in units; shown to the player as one mile
const CHECK = END - 1500;    // "retry the final approach" starts here
const FINAL = END - 950;     // lances unlock, obstacles stop
const SPEED = 60, FINAL_SPEED = 46;
const BX = 17, YMIN = 3, YMAX = 27;
const KNOT_Y = 14, KNOT_R = 4.2;
const LEVELS = [
  { name: 'Cadet', dmg: .55, rate: 1.35, fire: 1.6, open: 2.6, shut: 1.1 },
  { name: 'Pilot', dmg: 1,   rate: 1,    fire: 1,   open: 1.9, shut: 1.5 },
  { name: 'Ace',   dmg: 1.35,rate: .72,  fire: .68, open: 1.3, shut: 1.7 },
];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, r, dt) => lerp(a, b, 1 - Math.exp(-r * dt));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const hash = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- canyon path (mirrored in GLSL below) ----------
const env = s => smooth(0, 300, s) * (1 - smooth(END - 1000, END - 450, s));
const cx = s => env(s) * (38 * Math.sin(s * .0042) + 18 * Math.sin(s * .0093 + 1));
const cy = s => env(s) * 8 * Math.sin(s * .0051);
const map = (x, y, s, out = new V3()) => out.set(cx(s) + x, cy(s) + y, -s);
const yawAt = s => -Math.atan((cx(s + 2) - cx(s - 2)) / 4);
const PATH_GLSL = `
  float env(float s){return smoothstep(0.,300.,s)*(1.-smoothstep(${(END-1000).toFixed(1)},${(END-450).toFixed(1)},s));}
  float cxf(float s){return env(s)*(38.*sin(s*.0042)+18.*sin(s*.0093+1.));}
  float cyf(float s){return env(s)*8.*sin(s*.0051);}`;

// ---------- renderer ----------
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' }); }
catch (e) {
  $('title').querySelector('p').textContent = 'This game needs WebGL, and this browser has it turned off. Try turning on hardware acceleration, or another browser.';
  $('levels').remove(); return;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
const FOG = new THREE.Color(0x43286e), FOGD = .0033;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG, FOGD);
const camera = new THREE.PerspectiveCamera(68, 1, .5, 12000);
const composer = new THREE.EffectComposer(renderer);
composer.addPass(new THREE.RenderPass(scene, camera));
const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), .55, .55, .82);
composer.addPass(bloom);
composer.addPass(new THREE.OutputPass());
let quality = Math.min(devicePixelRatio || 1, 1.75);
function resize() {
  const w = innerWidth || 1, h = innerHeight || 1;
  renderer.setPixelRatio(quality); renderer.setSize(w, h, false);
  composer.setPixelRatio(quality); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

scene.add(new THREE.HemisphereLight(0xb9a4ff, 0xff9a5c, 1.5));
const key = new THREE.DirectionalLight(0xfff0d8, 2.2); key.position.set(-40, 80, 60); scene.add(key);

// ---------- sky ----------
const uTime = { value: 0 };
const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uTime, uFog: { value: FOG } },
  vertexShader: `varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec3 d;uniform vec3 uFog;uniform float uTime;
    float h(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
    float n(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
    float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p*=2.1;a*=.5;}return s;}
    void main(){vec3 v=normalize(d);
      vec3 c=mix(uFog,vec3(.012,.018,.07),smoothstep(0.,.62,v.y));
      float m=fbm(v*3.+fbm(v*4.)*1.4);
      c+=vec3(.02,.30,.30)*smoothstep(.48,.85,m)*smoothstep(.05,.4,v.y);
      c+=vec3(.42,.08,.16)*smoothstep(.5,.8,fbm(v*2.4+7.))*smoothstep(-.02,.2,v.y)*(1.-smoothstep(.2,.7,v.y));
      vec3 g=v*170.;vec3 q=floor(g);float st=step(.9965,h(q));
      c+=st*smoothstep(.45,.0,length(fract(g)-.5))*vec3(1.6,1.5,1.3)*smoothstep(.05,.3,v.y);
      gl_FragColor=vec4(c,1.);}`
}));
scene.add(sky);

// ---------- canyon walls: recycled hexagonal columns ----------
const ROWS = 100, ROW = 7.5, PER = 10;
const hexGeo = new THREE.CylinderGeometry(1, 1, 1, 6).toNonIndexed(); hexGeo.computeVertexNormals(); hexGeo.translate(0, -.5, 0);
const rockMat = new THREE.ShaderMaterial({
  uniforms: { uTime, uFog: { value: FOG }, uPulse: { value: 0 } },
  vertexShader: `attribute float seed;varying vec3 w,nn;varying float top,sd;varying vec2 u;
    void main(){mat4 m=modelMatrix*instanceMatrix;vec4 p=m*vec4(position,1.);w=p.xyz;
      nn=normalize(mat3(m)*(normal/vec3(dot(m[0].xyz,m[0].xyz),dot(m[1].xyz,m[1].xyz),dot(m[2].xyz,m[2].xyz))));
      top=(m*vec4(0.,0.,0.,1.)).y-p.y;sd=seed;u=uv;gl_Position=projectionMatrix*viewMatrix*p;}`,
  fragmentShader: `varying vec3 w,nn;varying float top,sd;varying vec2 u;uniform vec3 uFog;uniform float uTime,uPulse;
    void main(){
      vec3 base=mix(vec3(.050,.034,.125),vec3(.115,.060,.200),sd);
      float l=max(dot(nn,normalize(vec3(-.4,.8,.5))),0.);
      vec3 c=base*(.55+1.7*l);
      float side=1.-step(.7,nn.y);
      float band=step(.86,fract(w.y*.21+sd*7.))*side;                      // strata
      c*=1.-.35*band;
      c+=vec3(1.0,.30,.10)*exp(-max(w.y+2.,0.)*.105)*(.35+.65*side)*.62;     // light from the river
      float e=abs(fract(u.x*6.)-.5)*2.;
      float seam=smoothstep(.93,.99,e)*side*exp(-top*.10);
      float rim=smoothstep(.55,.15,top)*side;
      float on=step(.60,sd);
      float pulse=.55+.45*sin(uTime*2.2-w.z*.045+sd*6.);
      c+=vec3(.10,.95,.75)*(rim*1.1+seam*.55)*on*pulse;
      c+=vec3(1.,.35,.15)*uPulse*(rim+seam);
      float dist=length(w-cameraPosition);
      c=mix(uFog,c,exp(-pow(dist*${FOGD},2.)));
      gl_FragColor=vec4(c,1.);}`
});
const rocks = new THREE.InstancedMesh(hexGeo, rockMat, ROWS * PER);
const seeds = new THREE.InstancedBufferAttribute(new Float32Array(ROWS * PER), 1);
rocks.geometry.setAttribute('seed', seeds); rocks.frustumCulled = false; scene.add(rocks);
const rowHeld = new Int32Array(ROWS).fill(-99999);
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new V3(), S = new V3(), EUL = new THREE.Euler();
const STEP_H = [[2, 8], [11, 13], [22, 18], [33, 26], [42, 44]];
function updateRocks(s) {
  const first = Math.floor((s - 50) / ROW);
  for (let r = first; r < first + ROWS; r++) {
    const slot = ((r % ROWS) + ROWS) % ROWS;
    if (rowHeld[slot] === r) continue;
    rowHeld[slot] = r;
    const rs = r * ROW;
    for (let i = 0; i < PER; i++) {
      const side = i < 5 ? -1 : 1, k = i % 5, id = slot * PER + i, h1 = hash(r * 13.7 + i * 3.1), h2 = hash(r * 5.3 + i * 17.9);
      const y = STEP_H[k][0] + h1 * STEP_H[k][1], rad = 5 + h2 * .7;
      P.set(cx(rs) + side * (23.6 + k * 8.2 + (r & 1 ? 2 : 0)), cy(rs) + y, -rs);
      S.set(rad, y + 45, rad);
      if (rs > END + 4) S.setScalar(.0001);
      rocks.setMatrixAt(id, M.compose(P, Q.identity(), S));
      seeds.array[id] = h2;
    }
  }
  rocks.instanceMatrix.needsUpdate = true; seeds.needsUpdate = true;
}

// ---------- the river of light on the canyon floor ----------
const uS = { value: 0 };
const riverGeo = new THREE.PlaneGeometry(1, 1, 8, 180); riverGeo.rotateX(-Math.PI / 2);
const river = new THREE.Mesh(riverGeo, new THREE.ShaderMaterial({
  uniforms: { uTime, uS, uFog: { value: FOG } },
  vertexShader: `uniform float uS;varying vec3 w;varying vec2 q;${PATH_GLSL}
    void main(){float s=uS-50.+(.5-position.z)*760.;s=min(s,${END + 6}.);q=vec2(position.x*64.,s);
      w=vec3(cxf(s)+q.x,cyf(s)-1.5,-s);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
  fragmentShader: `varying vec3 w;varying vec2 q;uniform vec3 uFog;uniform float uTime;
    float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
    void main(){
      vec2 p=vec2(q.x*.16,q.y*.045+uTime*.9);
      float a=n(p+n(p*1.7)*1.6),b=n(p*3.1-uTime*.3);
      float vein=1.-smoothstep(.0,.16,abs(a-.5));
      vec3 c=mix(vec3(.16,.03,.05),vec3(.85,.20,.05),a*a)+vec3(1.5,.72,.22)*vein*(.35+.65*b);
      float island=smoothstep(.62,.68,n(q*vec2(.11,.07)+40.));
      c=mix(c,vec3(.035,.02,.07),island);
      c*=.62*(1.-.55*smoothstep(12.,26.,abs(q.x)));
      float dist=length(w-cameraPosition);
      gl_FragColor=vec4(mix(uFog,c,exp(-pow(dist*${FOGD},2.))),1.);}`
}));
river.frustumCulled = false; scene.add(river);

// ---------- shared bits ----------
const glow = (hex, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), fog: false });
const std = (hex, o = {}) => new THREE.MeshStandardMaterial({ color: hex, roughness: .5, metalness: .15, flatShading: true, ...o });
const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
const dotTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(.25, '#ffffffaa'); r.addColorStop(1, '#fff0');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
const spriteMat = (hex, o = 1) => new THREE.SpriteMaterial({ map: dotTex, color: hex, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const blade = (pts, depth = .18) => {
  const sh = new THREE.Shape(); pts.forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelSize: .06, bevelThickness: .06, bevelSegments: 1 });
  g.translate(0, 0, -depth / 2); return g;
};

// ---------- player ship: the Wren, a stubby forward-swept courier ----------
const ship = new THREE.Group(), hull = new THREE.Group(); ship.add(hull); scene.add(ship);
const flames = [];
{
  const cream = std(0xffe9cc), coral = std(0xff6a47), dark = std(0x3a2a5c), glass = std(0x1fb8a5, { emissive: 0x0d6e66, roughness: .15 });
  const body = add(hull, new THREE.SphereGeometry(1, 14, 10), cream); body.scale.set(.72, .55, 2.3);
  const tail = add(hull, new THREE.CylinderGeometry(.5, .34, .7, 12), dark, 0, 0, 1.95); tail.rotation.x = Math.PI / 2;
  add(hull, new THREE.TorusGeometry(.36, .06, 6, 16), glow(0xffa860, 1.2), 0, 0, 2.3);
  const spine = add(hull, new THREE.SphereGeometry(.3, 10, 8), coral, 0, .42, .75); spine.scale.set(.8, .7, 3.6);
  const nose = add(hull, new THREE.ConeGeometry(.42, 1.5, 10), coral, 0, -.02, -2.5); nose.rotation.x = -Math.PI / 2;
  const can = add(hull, new THREE.SphereGeometry(.46, 12, 8), glass, 0, .38, -.55); can.scale.set(.9, .8, 1.7);
  const wing = blade([[0, .9], [2.9, 2.5], [3.3, 2.1], [2.5, .5], [0, -.9]]);   // shape y points toward the nose
  for (const sx of [-1, 1]) {
    const w = add(hull, wing, coral, sx * .5, -.05, .4); w.rotation.x = -Math.PI / 2; w.scale.x = sx; w.rotation.y = sx * -.14;
    const boom = add(hull, new THREE.CapsuleGeometry(.3, 1.9, 4, 10), dark, sx * 1.15, .02, 1.5); boom.rotation.x = Math.PI / 2;
    const fin = add(hull, blade([[0, 0], [.9, 0], [1.15, 1.1], [.6, 1.1]]), cream, sx * 1.15, .2, 1.5); fin.rotation.y = -Math.PI / 2;
    add(hull, new THREE.TorusGeometry(.27, .07, 6, 14), cream, sx * 1.15, .02, 2.65);
    const f = add(hull, new THREE.ConeGeometry(.22, 1, 10), glow(0x7dffe6, 1.7), sx * 1.15, .02, 3.1); f.rotation.x = Math.PI / 2; flames.push(f);
    const s = new THREE.Sprite(spriteMat(0x4fe8d0, .55)); s.position.set(sx * 1.15, .02, 2.9); s.scale.setScalar(1.8); hull.add(s);
  }
  wing.computeVertexNormals();
  hull.traverse(o => { if (o.isMesh && o.scale.x < 0) o.material = std(0xff6a47, { side: THREE.DoubleSide }); });
}

// ---------- Thornwings: spinning three-bladed seed pods ----------
const thorn = {
  blade: blade([[0, .5], [1.2, 1.15], [2.6, .9], [3.5, -.25], [2.4, .25], [1.1, .2], [0, -.5]], .22),
  core: new THREE.OctahedronGeometry(.85), edge: null,
  dark: std(0x2a1140, { roughness: .35, metalness: .4, emissive: 0x2c0a3a }),
};
thorn.edge = new THREE.EdgesGeometry(thorn.blade, 30);
const KINDS = {
  drifter: { hex: 0xff4fa3, hp: 4, size: 1, pts: 100, r: 2.7 },
  diver:   { hex: 0xff9d2e, hp: 2, size: .85, pts: 150, r: 2.5 },
  curtain: { hex: 0xc07bff, hp: 3, size: .95, pts: 80, r: 2.6 },
  warden:  { hex: 0xff3b4e, hp: 48, size: 1.9, pts: 800, r: 4.4 },
};
for (const k of Object.values(KINDS)) {
  k.core = new THREE.MeshBasicMaterial({ color: new THREE.Color(k.hex).multiplyScalar(1.7) });
  k.line = new THREE.LineBasicMaterial({ color: new THREE.Color(k.hex).multiplyScalar(1.3) });
  k.free = [];
}
const flashMat = glow(0xffffff, 2);
function enemyMesh(kind) {
  const K = KINDS[kind]; let g = K.free.pop();
  if (!g) {
    g = new THREE.Group(); const spin = new THREE.Group(); g.add(spin); g.userData.spin = spin;
    g.userData.core = add(g, thorn.core, K.core);
    for (let i = 0; i < 3; i++) {
      const b = add(spin, thorn.blade, thorn.dark); b.rotation.z = i * Math.PI * 2 / 3;
      b.add(new THREE.LineSegments(thorn.edge, K.line));
    }
    const s = new THREE.Sprite(spriteMat(K.hex, .45)); s.scale.setScalar(5); g.add(s);
    g.scale.setScalar(K.size); scene.add(g);
  }
  g.visible = true; return g;
}

// ---------- pools ----------
const pool = (n, make) => Array.from({ length: n }, () => { const m = make(); m.visible = false; scene.add(m); return { m, on: false }; });
const boltGeo = new THREE.CapsuleGeometry(.13, 3.2, 3, 6).rotateX(Math.PI / 2);
const boltMat = glow(0x8dffe4, 1.9);
const bolts = pool(60, () => new THREE.Mesh(boltGeo, boltMat));
const shotGeo = new THREE.IcosahedronGeometry(.62, 1), shotMat = glow(0xff3f9c, 2);
const shots = pool(90, () => { const m = new THREE.Mesh(shotGeo, shotMat); const s = new THREE.Sprite(spriteMat(0xff4fa3, .6)); s.scale.setScalar(3.6); m.add(s); return m; });
const lances = pool(3, () => {
  const g = new THREE.Group(); add(g, new THREE.CapsuleGeometry(.3, 6, 4, 8).rotateX(Math.PI / 2), glow(0xffd27a, 2.4));
  const s = new THREE.Sprite(spriteMat(0xffb04a, .9)); s.scale.setScalar(7); g.add(s); return g;
});
const rings = pool(14, () => new THREE.Mesh(new THREE.RingGeometry(.86, 1, 40), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })));
const flashes = pool(16, () => new THREE.Sprite(spriteMat(0xffffff)));
const take = p => { const o = p.find(q => !q.on); if (o) { o.on = true; o.m.visible = true; } return o; };
const drop = o => { o.on = false; o.m.visible = false; };

// particles
const PN = 2600, pPos = new Float32Array(PN * 3), pCol = new Float32Array(PN * 3), pSize = new Float32Array(PN);
const pVel = new Float32Array(PN * 3), pLife = new Float32Array(PN), pMax = new Float32Array(PN).fill(1), pBase = new Float32Array(PN);
let pNext = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3)); pGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1));
const points = new THREE.Points(pGeo, new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uH: { value: 600 } },
  vertexShader: `attribute float size;attribute vec3 color;varying vec3 c;uniform float uH;void main(){c=color;vec4 p=modelViewMatrix*vec4(position,1.);gl_PointSize=min(size*uH/max(-p.z,.1),90.);gl_Position=projectionMatrix*p;}`,
  fragmentShader: `varying vec3 c;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(c*1.6,smoothstep(.5,.05,d));}`
}));
points.frustumCulled = false; scene.add(points);
const tmpC = new THREE.Color();
function spark(pos, n, hex, speed, size, life, drift = 0) {
  tmpC.set(hex);
  for (let k = 0; k < n; k++) {
    const i = pNext; pNext = (pNext + 1) % PN;
    const a = rnd(Math.PI * 2), z = rnd(-1, 1), q = Math.sqrt(1 - z * z), v = speed * rnd(.25, 1);
    pPos.set([pos.x, pos.y, pos.z], i * 3);
    pVel.set([Math.cos(a) * q * v, Math.sin(a) * q * v, z * v - drift], i * 3);
    pCol.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
    pBase[i] = size * rnd(.5, 1.3); pLife[i] = pMax[i] = life * rnd(.5, 1.2);
  }
}
function tickParticles(dt) {
  for (let i = 0; i < PN; i++) {
    if (pLife[i] <= 0) { pSize[i] = 0; continue; }
    pLife[i] -= dt; const k = Math.max(pLife[i] / pMax[i], 0), j = i * 3, dr = 1 - 1.1 * dt;
    pPos[j] += pVel[j] * dt; pPos[j + 1] += pVel[j + 1] * dt; pPos[j + 2] += pVel[j + 2] * dt;
    pVel[j] *= dr; pVel[j + 1] *= dr; pSize[i] = pBase[i] * k;
  }
  pGeo.attributes.position.needsUpdate = pGeo.attributes.color.needsUpdate = pGeo.attributes.size.needsUpdate = true;
}
function burst(pos, hex, scale = 1) {
  const fwd = G.speed * .75;
  spark(pos, 34 * Math.min(scale, 2.5), hex, 26 * scale, 1.1 * scale, .9, fwd);
  spark(pos, 14 * Math.min(scale, 2.5), 0xffe2a8, 15 * scale, 1.6 * scale, .6, fwd);
  const r = take(rings); if (r) { r.t = 0; r.life = .5; r.size = 9 * scale; r.v = fwd; r.m.material.color.set(hex); r.m.position.copy(pos); r.m.quaternion.copy(camera.quaternion); }
  const f = take(flashes); if (f) { f.t = 0; f.life = .28; f.size = 15 * scale; f.v = fwd; f.m.material.color.set(0xffe0b0); f.m.position.copy(pos); }
}

// speed streaks
const SN = 70, streakPos = new Float32Array(SN * 6), streaks = [];
const streakGeo = new THREE.BufferGeometry(); streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
const streakMat = new THREE.LineBasicMaterial({ color: 0xffd9b0, transparent: true, opacity: .28, blending: THREE.AdditiveBlending, depthWrite: false });
const streakMesh = new THREE.LineSegments(streakGeo, streakMat); streakMesh.frustumCulled = false; scene.add(streakMesh);
for (let i = 0; i < SN; i++) streaks.push({ x: rnd(-19, 19), y: rnd(0, 34), ds: rnd(-10, 220) });

// ---------- obstacles ----------
const barMat = new THREE.MeshStandardMaterial({ color: 0x35205e, roughness: .4, flatShading: true, emissive: 0x2a0d30 });
const barLine = new THREE.LineBasicMaterial({ color: new THREE.Color(0xff8a5c).multiplyScalar(1.5) });
const barGeo = new THREE.CylinderGeometry(1.7, 1.7, 56, 6), barEdge = new THREE.EdgesGeometry(barGeo, 25);
const bandGeo = new THREE.CylinderGeometry(1.85, 1.85, .7, 6), bandMat = glow(0xff7a4a, 1.2);
const bar = () => {
  const g = new THREE.Group(); add(g, barGeo, barMat); g.add(new THREE.LineSegments(barEdge, barLine));
  for (let i = -3; i <= 3; i++) add(g, bandGeo, bandMat, 0, i * 6, 0);
  return g;
};
const ringGeo = new THREE.TorusGeometry(3.6, .28, 8, 36), ringMat = glow(0xffc04d, 1.3);
let obstacles = [];
function buildObstacles(from) {
  obstacles.forEach(o => scene.remove(o.g)); obstacles = [];
  let s = 520, last = '';
  while (s < FINAL - 60) {
    const p = s / END, r = Math.random();
    let type = p < .22 ? pick(['beam', 'pillar']) : pick(['beam', 'pillar', 'blade', 'pair']);
    if (type === last) type = 'pillar'; last = type;
    if (s > from + 260) {
      if (type === 'pair') { const x = rnd(-5, 5); put('pillar', s, x - 8.5); put('pillar', s, x + 8.5); }
      else put(type, s, type === 'beam' ? pick([7, 12, 18, 22]) : type === 'pillar' ? rnd(-11, 11) : rnd(.7, 1.15) * (r < .5 ? -1 : 1));
      if (Math.random() < .6) put('ring', s + rnd(50, 80), rnd(-12, 12), rnd(8, 22));
    }
    s += rnd(150, 200) - 45 * p;
  }
  put('ring', FINAL + 60, 0, 14);
}
function put(type, s, v, y) {
  const g = type === 'ring' ? new THREE.Mesh(ringGeo, ringMat) : bar(), o = { type, s, v, y, g, done: false, rot: rnd(3) };
  if (type === 'beam') { map(0, v, s, g.position); g.rotation.z = Math.PI / 2; }
  else if (type === 'pillar') map(v, 14, s, g.position);
  else if (type === 'blade') map(0, 14, s, g.position);
  else map(v, y, s, g.position);
  g.visible = false; scene.add(g); obstacles.push(o);
}
const bladeGap = (o, x, y) => Math.abs(x * Math.cos(o.rot) + (y - 14) * Math.sin(o.rot));  // distance from the blade's centre line
const blocked = (o, x, y, pad) => o.type === 'beam' ? Math.abs(y - o.v) < 1.6 + pad
  : o.type === 'pillar' ? Math.abs(x - o.v) < 1.6 + pad : o.type === 'blade' ? bladeGap(o, x, y) < 1.5 + pad : false;

// ---------- the Loom and its Knot ----------
const loom = new THREE.Group(); loom.position.set(0, 0, -END); scene.add(loom);
const petals = []; let core, coreGlow, beacon, loomMat, spindle;
{
  const face = new THREE.Shape(); face.moveTo(-190, -40); face.lineTo(190, -40); face.lineTo(130, 150); face.lineTo(-130, 150);
  const hole = new THREE.Path(); hole.absarc(0, KNOT_Y, 9, 0, Math.PI * 2, true); face.holes.push(hole);
  const wallMat = std(0x2a184d, { emissive: 0x140a28 });
  add(loom, new THREE.ExtrudeGeometry(face, { depth: 14, bevelEnabled: false, curveSegments: 24 }), wallMat, 0, 0, -14);
  const lines = [0xff7a4a, 0x4fe0c4, 0xff7a4a, 0x4fe0c4, 0xff7a4a];
  lines.forEach((c, i) => add(loom, new THREE.TorusGeometry(9.6 + i * i * 2.2 + i * 3, .22 + i * .1, 6, 8 + i * 8), glow(c, 1.1), 0, KNOT_Y, .3));
  for (let i = 0; i < 26; i++) {           // ribs fanning out from the Knot
    const a = i / 26 * Math.PI * 2, len = 34 + hash(i) * 50, r = add(loom, new THREE.CylinderGeometry(1.1, 2.6, len, 6), wallMat, Math.cos(a) * (14 + len / 2), KNOT_Y + Math.sin(a) * (14 + len / 2), 1);
    r.rotation.z = a - Math.PI / 2;
  }
  const well = add(loom, new THREE.CylinderGeometry(9, 9, 22, 24, 1, true), std(0x40205a, { side: THREE.BackSide, emissive: 0x6a1f14 }), 0, KNOT_Y, -12); well.rotation.x = Math.PI / 2;
  add(loom, new THREE.CircleGeometry(9, 24), std(0x2a0d30, { emissive: 0x551a12 }), 0, KNOT_Y, -22);
  const wedge = new THREE.Shape(); wedge.moveTo(0, 0); wedge.absarc(0, 0, 9.4, -Math.PI / 8, Math.PI / 8, false); wedge.lineTo(0, 0);
  const pg = new THREE.ExtrudeGeometry(wedge, { depth: .7, bevelEnabled: false }), pe = new THREE.EdgesGeometry(pg, 20);
  for (let i = 0; i < 8; i++) {
    const arm = new THREE.Group(); arm.position.set(0, KNOT_Y, -3); arm.rotation.z = i * Math.PI / 4; loom.add(arm);
    const p = add(arm, pg, std(0x5a3a94, { metalness: .5 })); p.add(new THREE.LineSegments(pe, new THREE.LineBasicMaterial({ color: new THREE.Color(0x5ff0d0) }))); petals.push(p);
  }
  core = add(loom, new THREE.IcosahedronGeometry(KNOT_R, 0), glow(0xffa23d, 2), 0, KNOT_Y, -9);
  coreGlow = new THREE.Sprite(spriteMat(0xff8a3a, .8)); coreGlow.position.set(0, KNOT_Y, -5); coreGlow.scale.setScalar(26); loom.add(coreGlow);
  beacon = new THREE.Sprite(spriteMat(0xff9a4a, .8)); beacon.position.set(0, KNOT_Y, 8); loom.add(beacon);

  // the spindle: a planet-sized bobbin wound with stolen starlight
  const prof = [[0, -300], [150, -260], [210, 0], [90, 160], [60, 420], [130, 520], [330, 760], [430, 1050], [330, 1340], [130, 1580], [60, 1680], [95, 1900], [30, 2300], [0, 3100]].map(([x, y]) => new THREE.Vector2(x, y));
  loomMat = new THREE.ShaderMaterial({
    uniforms: { uTime, uFog: { value: FOG }, uBreak: { value: 0 } },
    vertexShader: `varying vec3 p,nn;void main(){p=position;nn=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec3 p,nn;uniform vec3 uFog;uniform float uTime,uBreak;
      void main(){float a=atan(p.z,p.x);
        vec3 c=vec3(.05,.03,.11)*(.5+max(dot(nn,normalize(vec3(-.6,.5,.6))),0.)*2.4);
        float t=abs(fract(p.y*.016+a*.955+uTime*.08)-.5)*2.;
        float wound=smoothstep(480.,620.,p.y)*(1.-smoothstep(1450.,1600.,p.y));
        c+=mix(vec3(1.,.42,.14),vec3(.1,.9,.75),step(.0,sin(p.y*.05+a)))*smoothstep(.80,.96,t)*wound*.8;
        c+=vec3(1.6,.7,.25)*uBreak*(.4+smoothstep(.5,.9,t));
        c=mix(uFog,c,smoothstep(-50.,900.,p.y)*.85+uBreak*.15);
        gl_FragColor=vec4(c,1.);}`
  });
  spindle = add(loom, new THREE.LatheGeometry(prof, 48), loomMat, 0, 0, -520);
}
let iris = 0;   // 0 closed, 1 open
function setIris(v) { iris = v; petals.forEach(p => { p.position.x = v * 9.2; }); }

// ---------- audio ----------
const audio = (() => {
  let ac, master, music, engine, engGain, noise, muted = localStorage.getItem('lb-mute') === '1', step = 0, next = 0, level = 0;
  const hz = n => 440 * 2 ** ((n - 69) / 12);
  function init() {
    if (ac) { ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ac = new AC(); master = ac.createGain(); master.gain.value = muted ? 0 : .55;
    const comp = ac.createDynamicsCompressor(); master.connect(comp); comp.connect(ac.destination);
    music = ac.createGain(); music.gain.value = .5; music.connect(master);
    noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = noise; src.loop = true; engine = ac.createBiquadFilter(); engine.type = 'bandpass'; engine.frequency.value = 220; engine.Q.value = .8;
    engGain = ac.createGain(); engGain.gain.value = 0; src.connect(engine); engine.connect(engGain); engGain.connect(master); src.start();
  }
  function tone(f0, f1, dur, type, vol, t = ac.currentTime, out = master) {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + .02);
  }
  function hiss(dur, freq, vol, type = 'lowpass', t = ac.currentTime, out = master) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(freq, t);
    if (type === 'lowpass') f.frequency.exponentialRampToValueAtTime(60, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); s.connect(f); f.connect(g); g.connect(out); s.start(t, rnd(.5)); s.stop(t + dur + .02);
  }
  const roots = [40, 40, 43, 38, 40, 45, 36, 38], arp = [0, 7, 12, 15, 10, 15, 12, 7];
  function tick(playing, intensity, boost) {
    if (!ac) return; level = intensity;
    engGain.gain.setTargetAtTime(playing ? .10 + boost * .1 : 0, ac.currentTime, .15); engine.frequency.setTargetAtTime(220 + boost * 360, ac.currentTime, .2);
    if (!playing) { next = 0; return; }
    if (next < ac.currentTime) next = ac.currentTime + .05;
    while (next < ac.currentTime + .18) {
      const i = step % 16, root = roots[Math.floor(step / 16) % 8];
      if (i % 4 === 0) { tone(120, 42, .2, 'sine', .55, next, music); }
      if (i % 2 === 0 || i === 7 || i === 15) tone(hz(root), hz(root) * .995, .17, 'sawtooth', .11, next, music);
      if (level > .2 && i % 2) hiss(.04, 7000, .07, 'highpass', next, music);
      if (level > .35) tone(hz(root + 24 + arp[(i * 3) % 8]), hz(root + 24 + arp[(i * 3) % 8]), .13, 'triangle', .10, next, music);
      if (i % 8 === 4) hiss(.13, 2400, .16, 'bandpass', next, music);
      if (level > .8 && i % 8 === 0) tone(hz(root + 36), hz(root + 35), .5, 'square', .035, next, music);
      step++; next += 60 / (128 + level * 18) / 4;
    }
  }
  const fx = {
    bolt: () => tone(1250, 380, .09, 'triangle', .10), shot: () => tone(420, 160, .18, 'sawtooth', .05), tick: () => tone(1900, 1300, .04, 'square', .04),
    boom: () => { hiss(.5, 1600, .42); tone(170, 38, .4, 'sine', .4); }, hurt: () => { hiss(.28, 900, .5); tone(240, 60, .3, 'square', .13); },
    ring: () => [0, .07, .14].forEach((d, i) => tone(hz(76 + i * 5), hz(76 + i * 5), .25, 'sine', .16, ac.currentTime + d)),
    lance: () => { tone(200, 1500, .35, 'sawtooth', .15); hiss(.5, 3000, .25); }, ready: () => [0, .12].forEach(d => tone(hz(83), hz(83), .12, 'triangle', .16, ac.currentTime + d)),
    clank: () => { tone(520, 90, .35, 'square', .13); hiss(.25, 2500, .25); },
    end: () => { hiss(3.4, 2600, .8); tone(90, 24, 3, 'sine', .7); },
  };
  return { init, tick, play: n => { if (ac && !muted) fx[n](); }, suspend: () => ac && ac.suspend(),
    toggle() { muted = !muted; localStorage.setItem('lb-mute', muted ? '1' : '0'); if (master) master.gain.value = muted ? 0 : .55; return muted; } };
})();

// ---------- game state ----------
const G = { mode: 'title', level: 1, speed: SPEED, s: 0, t: 0, x: 0, y: 14, vx: 0, vy: 0, aimX: 0, aimY: 14, shield: 100, boost: 1, lances: 3,
  score: 0, chain: 0, chainT: 0, kills: 0, fireT: 0, lanceT: 0, inv: 0, shake: 0, hurt: 0, waveT: 3, irisT: 0, wardens: 0, endT: 0, shown: 0, said: {}, startS: 0 };
const input = { keys: new Set(), fire: false, boost: false, px: 0, py: 0, pointer: false, touch: false };
let enemies = [];
const L = () => LEVELS[G.level];
const mult = () => 1 + Math.min(Math.floor(G.chain / 4), 4);

let commsT = 0, cueT = 0;
function say(id, who, text) { if (G.said[id]) return; G.said[id] = 1; $('comms').children[0].textContent = who; $('comms').children[1].textContent = text; $('comms').style.opacity = 1; commsT = 4.6; }
function cue(text, t = 1.6) { $('cue').textContent = text; $('cue').style.opacity = 1; cueT = t; }
const show = id => ['title', 'pause', 'result'].forEach(k => $(k).classList.toggle('hidden', k !== id));

function clearField() {
  enemies.forEach(e => { e.m.visible = false; KINDS[e.kind].free.push(e.m); }); enemies = [];
  [bolts, shots, lances, rings, flashes].forEach(p => p.forEach(drop)); pLife.fill(0);
}
function start(from = 0) {
  clearField(); buildObstacles(from);
  Object.assign(G, { mode: 'play', s: from, t: 0, x: 0, y: 14, vx: 0, vy: 0, aimX: 0, aimY: 14, shield: 100, boost: 1, lances: 3, score: 0, chain: 0, chainT: 0, kills: 0,
    fireT: 0, lanceT: 0, inv: 1.5, shake: 0, hurt: 0, waveT: from ? 1.5 : 3.2, irisT: 0, wardens: from ? 1 : 0, endT: 0, shown: 0, said: {}, startS: from, speed: SPEED });
  loomMat.uniforms.uBreak.value = 0; rockMat.uniforms.uPulse.value = 0; spindle.scale.setScalar(1); core.visible = coreGlow.visible = beacon.visible = true; ship.visible = true; $('white').style.opacity = 0;
  camPos.set(0, 20, -from + 26); camLook.set(0, 14, -from - 40);
  show(null); $('hud').classList.remove('hidden'); $('near').style.opacity = $('far').style.opacity = 1; document.body.classList.add('playing');
  if (document.activeElement) document.activeElement.blur();
  audio.init();
  if (!from) { say('go', 'Marrow, control', 'One mile to the Knot. Stay low, stay quick.'); }
  else say('go', 'Marrow, control', 'Back on your line. The Knot is dead ahead.');
}
function finish(won, reason) {
  G.mode = 'over'; document.body.classList.remove('playing'); $('hud').classList.add('hidden');
  const keyB = 'lb-best-' + G.level, best = +(localStorage.getItem(keyB) || 0), record = G.score > best;
  if (record) localStorage.setItem(keyB, G.score);
  $('rTitle').textContent = won ? 'The Loom is broken' : 'Run lost';
  $('rText').textContent = won ? 'The thread snapped, and every sun it was pulling on fell back into place.' : reason;
  $('rStats').textContent = `${G.score.toLocaleString()} points · ${G.kills} Thornwings down · ${L().name}` + (record ? ' · new best' : best ? ` · best ${best.toLocaleString()}` : '');
  $('retry').classList.toggle('hidden', won || G.s < CHECK);
  show('result'); $('again').focus();
}
function toMenu() { G.mode = 'title'; G.s = 0; clearField(); buildObstacles(0); document.body.classList.remove('playing'); $('hud').classList.add('hidden'); ship.visible = true; $('white').style.opacity = 0; spindle.scale.setScalar(1); loomMat.uniforms.uBreak.value = 0; rockMat.uniforms.uPulse.value = 0; core.visible = coreGlow.visible = beacon.visible = true; show('title'); bestLine(); }
function bestLine() { const b = LEVELS.map((l, i) => [l.name, +(localStorage.getItem('lb-best-' + i) || 0)]).filter(q => q[1]); $('best').textContent = b.length ? 'Best runs: ' + b.map(q => `${q[0]} ${q[1].toLocaleString()}`).join(' · ') : ''; }
function pause(on) {
  if (on && G.mode === 'play') { G.mode = 'pause'; show('pause'); document.body.classList.remove('playing'); $('resume').focus(); }
  else if (!on && G.mode === 'pause') { G.mode = 'play'; show(null); document.body.classList.add('playing'); $('resume').blur(); audio.init(); }
}

// ---------- waves ----------
function spawn(kind, o) {
  const K = KINDS[kind];
  enemies.push(Object.assign({ kind, m: enemyMesh(kind), hp: K.hp, r: K.r, x: 0, y: 14, ds: 260, hx: 0, hy: 14, hd: 75, t: 0, life: 9, ph: rnd(6), amp: 4, fire: rnd(1, 2.2), flash: 0 }, o));
}
function wave() {
  const p = G.s / END;
  if (G.s > END - 420) return;
  if (p > .48 && G.wardens === 0 || G.s > FINAL + 40 && G.wardens === 1) {
    G.wardens++; spawn('warden', { y: 46, ds: 160, hx: 0, hy: 17, hd: 78, life: 22, amp: 9, fire: 1.6 });
    cue('Warden ahead'); say('w' + G.wardens, 'Juno, wing', 'Big one dropping in. Keep shooting the core.'); return;
  }
  const roll = Math.random(), x = rnd(-7, 7), y = rnd(10, 20);
  if (p < .14 || roll < .3) for (let i = -1; i <= 1; i++) spawn('drifter', { x: x + i * 7, y: 48, ds: 200 + Math.abs(i) * 14, hx: x + i * 7, hy: y - Math.abs(i) * 2.5, hd: 78 + Math.abs(i) * 8, amp: 3 });
  else if (roll < .5) { for (const i of [-1, 1]) spawn('drifter', { x: i * 14, y: 30, ds: -25, hx: i * 8, hy: y, hd: 66, amp: 6, life: 10 }); say('rear', 'Juno, wing', 'Two coming over your shoulder!'); }
  else if (roll < .76) { const n = p > .55 ? 4 : 3; for (let i = 0; i < n; i++) spawn('diver', { x: rnd(-14, 14), y: rnd(8, 24), ds: 290 + i * 48, life: 99 }); say('dive', 'Juno, wing', 'Divers! Shoot them or get out of their way.'); }
  else { const v = Math.random() < .5; for (let i = -2; i <= 2; i++) spawn('curtain', { x: v ? i * 6.6 : x, y: v ? 40 : 14 + i * 5, ds: 240, hx: v ? i * 6.6 : x * .5, hy: v ? y : 14 + i * 5, hd: 95, amp: 0, life: 99 }); say('wall', 'Marrow, control', 'They are making a wall. Punch a hole in it.'); }
}
function enemyShoot(e, spread = 0) {
  const o = take(shots); if (!o) return; const close = 66, tt = Math.max(e.ds / close, .3), lead = G.level * .4;
  o.x = e.x; o.y = e.y; o.ds = e.ds - 2; o.vd = -close;
  o.vx = (G.x + G.vx * tt * lead + rnd(-1.5, 1.5) - e.x) / tt + spread; o.vy = (G.y + G.vy * tt * lead + rnd(-1.5, 1.5) - e.y) / tt;
  audio.play('shot');
}
function kill(e, scored = true) {
  const K = KINDS[e.kind]; e.dead = true; burst(e.m.position, K.hex, e.kind === 'warden' ? 2.4 : 1.1); audio.play('boom'); G.shake = Math.max(G.shake, e.kind === 'warden' ? .9 : .25);
  if (scored) { G.kills++; G.chain++; G.chainT = 4; G.score += K.pts * mult(); if (e.kind === 'warden') { G.shield = Math.min(100, G.shield + 25); cue('Warden down'); } }
}
function hurt(n, why) {
  if (G.inv > 0 || G.mode !== 'play') return;
  G.shield -= n * L().dmg; G.inv = .8; G.hurt = 1; G.shake = 1; G.chain = 0; audio.play('hurt'); spark(ship.position, 26, 0xffb070, 18, .8, .6, G.speed);
  if (G.shield < 35) say('low', 'Juno, wing', 'You are trailing sparks! Grab a gold ring.');
  if (G.shield <= 0) { G.shield = 0; G.mode = 'dying'; G.endT = 0; G.why = why; ship.visible = false; burst(ship.position, 0xff7a59, 2.2); audio.play('boom'); $('near').style.opacity = $('far').style.opacity = 0; }
}
function fireLance() {
  if (G.mode !== 'play' || G.lanceT > 0 || G.lances < 1) return;
  if (G.s < FINAL) { cue('Lances unlock on the final approach', 1.2); return; }
  const o = take(lances); if (!o) return;
  G.lances--; G.lanceT = 1.1; G.shake = .5; o.x0 = G.x; o.y0 = G.y - .5; o.tx = G.aimX; o.ty = G.aimY; o.ds = 4; audio.play('lance');
}

// ---------- per-frame simulation ----------
const tv = new V3(), tv2 = new V3(), camPos = new V3(0, 20, 26), camLook = new V3(0, 14, -40);
function steer(dt) {
  const k = input.keys, dx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0), dy = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
  if (dx || dy) { input.pointer = false; G.aimX += dx * 32 * dt; G.aimY += dy * 27 * dt; }
  else if (input.pointer) {                       // pointer position maps straight onto the canyon's cross-section
    const px = clamp((input.px / innerWidth * 2 - 1) / .8, -1, 1), py = clamp((1 - input.py / innerHeight * 2) / .75, -1, 1);
    G.aimX = damp(G.aimX, px * (BX + 2), 18, dt); G.aimY = damp(G.aimY, 14 + py * 14, 18, dt);
  }
  G.aimX = clamp(G.aimX, -BX - 2, BX + 2); G.aimY = clamp(G.aimY, YMIN - 1, YMAX + 2);
}
function tickPlay(dt) {
  const k = input.keys; G.t += dt;
  steer(dt);
  const wantBoost = (input.boost || k.has('ShiftLeft') || k.has('ShiftRight')) && G.boost > 0 && !G.spent;
  if (wantBoost) { G.boost -= dt / 2.4; if (G.boost <= 0) { G.boost = 0; G.spent = true; } } else { G.boost = Math.min(1, G.boost + dt / 6); if (G.boost > .3) G.spent = false; }
  G.boosting = wantBoost;
  const cruise = lerp(SPEED, FINAL_SPEED, smooth(FINAL, FINAL + 150, G.s));
  G.speed = damp(G.speed, cruise * (wantBoost ? 1.55 : 1), 3, dt);
  const prev = G.s; G.s += G.speed * dt;
  const ox = G.x, oy = G.y;
  G.x = damp(G.x, clamp(G.aimX, -BX, BX), 4.6, dt); G.y = damp(G.y, clamp(G.aimY, YMIN, YMAX), 4.6, dt);
  G.vx = (G.x - ox) / dt; G.vy = (G.y - oy) / dt;
  G.inv = Math.max(0, G.inv - dt); G.fireT -= dt; G.lanceT -= dt; G.chainT -= dt; if (G.chainT <= 0) G.chain = 0;

  // guns: twin bolts that converge on the aim point, with a gentle nudge toward whatever is under the reticle
  if ((input.fire || k.has('Space') || input.touch) && G.fireT <= 0) {
    G.fireT = .115; let tx = G.aimX, ty = G.aimY, bd = 4.2, target = null;
    for (const e of enemies) if (e.ds > 8 && e.ds < 170) { const d = Math.hypot(e.x - G.aimX, e.y - G.aimY); if (d < bd + e.r * .5) { bd = d; target = e; } }
    for (const sx of [-1, 1]) { const b = take(bolts); if (b) Object.assign(b, { x0: G.x + sx * 1.6, y0: G.y, tx: tx + sx * .5, ty, ds: 3, target }); }
    audio.play('bolt');
  }
  for (const b of bolts) if (b.on) {
    const pd = b.ds; b.ds += 250 * dt; const e0 = b.target; if (e0 && !e0.dead) { b.tx = damp(b.tx, e0.x, 14, dt); b.ty = damp(b.ty, e0.y, 14, dt); }
    const u = Math.min(b.ds / 62, 1); b.x = lerp(b.x0, b.tx, u); b.y = lerp(b.y0, b.ty, u);
    if (b.ds > 230 || G.s + b.ds > END) { drop(b); continue; }
    for (const e of enemies) if (!e.dead && e.ds > pd - 3 && e.ds < b.ds + 3 && Math.hypot(e.x - b.x, e.y - b.y) < e.r) {
      drop(b); e.hp--; e.flash = .07; audio.play('tick'); spark(e.m.position, 4, 0x9dffe8, 14, .6, .3, G.speed); if (e.hp <= 0) kill(e); break;
    }
    if (b.on) for (const o of obstacles) if (o.s > prev + pd && o.s <= G.s + b.ds && blocked(o, b.x, b.y, 0)) { map(b.x, b.y, o.s, tv); spark(tv, 3, 0x9dffe8, 10, .5, .25); drop(b); break; }
    if (b.on) { map(b.x, b.y, G.s + b.ds, b.m.position); b.m.lookAt(map(lerp(b.x0, b.tx, Math.min((b.ds + 5) / 62, 1)), lerp(b.y0, b.ty, Math.min((b.ds + 5) / 62, 1)), G.s + b.ds + 5, tv)); }
  }

  // enemies
  G.waveT -= dt;
  if (G.waveT <= 0) { if (enemies.length < 7) wave(); const p = G.s / END; G.waveT = lerp(6.2, 4, p) * L().rate * rnd(.85, 1.15); }
  for (const e of enemies) {
    if (e.dead) continue;
    e.t += dt; e.flash -= dt;
    const leaving = e.t > e.life;
    if (e.kind === 'diver') {
      e.ds -= (34 + 8 * G.level) * dt * (e.ds < 130 ? 1.7 : 1);
      if (e.ds > 35) { e.x = damp(e.x, G.x, .9, dt); e.y = damp(e.y, G.y, .9, dt); }
    } else if (e.kind === 'curtain') {
      e.ds = e.t < 2 ? damp(e.ds, e.hd, 1.8, dt) : e.ds - 24 * dt; e.x = damp(e.x, e.hx, 2.4, dt); e.y = damp(e.y, e.hy, 2.4, dt);
    } else if (leaving) { e.y += (14 + (e.t - e.life) * 30) * dt; e.ds += 30 * dt; }
    else {
      const w = e.kind === 'warden' ? .9 : 1.25;
      e.ds = damp(e.ds, e.hd, 1.5, dt);
      e.x = damp(e.x, clamp(e.hx + Math.sin(e.t * w + e.ph) * e.amp, -15, 15), 2.2, dt); e.y = damp(e.y, clamp(e.hy + Math.cos(e.t * w * .8 + e.ph) * e.amp * .6, 5, 26), 2.2, dt);
      e.fire -= dt;
      if (e.fire <= 0 && e.t > 1 && e.ds > 30 && G.s < END - 130) {
        if (e.kind === 'warden') { for (const a of [-9, 0, 9]) enemyShoot(e, a); e.fire = 1.35 * L().fire; } else { enemyShoot(e); e.fire = rnd(1.5, 2.6) * L().fire; }
      }
    }
    if (Math.abs(e.ds) < 3 && Math.hypot(e.x - G.x, e.y - G.y) < e.r + .8) { if (G.inv <= 0) { kill(e, false); hurt(24, 'A Thornwing took you head-on.'); } }
    if (e.ds < -30 && e.t > 2 || e.y > 70) e.dead = 'gone';
    if (G.s + e.ds > END - 6) e.ds = END - 6 - G.s;
  }
  enemies = enemies.filter(e => { if (!e.dead) return true; e.m.visible = false; KINDS[e.kind].free.push(e.m); return false; });

  for (const o of shots) if (o.on) {
    const pd = o.ds; o.ds += o.vd * dt; o.x += o.vx * dt; o.y += o.vy * dt;
    if (pd > 0 && o.ds < 1.5 && o.ds > -2.5 && Math.hypot(o.x - G.x, o.y - G.y) < 1.75) { drop(o); hurt(12, 'Thornwing fire tore through your shield.'); continue; }
    if (o.ds < -14) { drop(o); continue; }
    map(o.x, o.y, G.s + o.ds, o.m.position);
  }

  // obstacles and gold rings
  for (const o of obstacles) {
    const d = o.s - G.s; o.g.visible = d > -20 && d < 620; if (!o.g.visible) continue;
    if (o.type === 'blade') { o.rot += o.v * dt; o.g.rotation.z = o.rot; }
    if (o.type === 'ring') { o.g.rotation.y = Math.sin(G.t * 2) * .25; if (o.done) o.g.visible = false; }
    if (!o.done && prev < o.s && G.s >= o.s) {
      if (o.type === 'ring') { if (Math.hypot(G.x - o.v, G.y - o.y) < 4.4) { o.done = true; G.shield = Math.min(100, G.shield + 15); G.score += 50 * mult(); audio.play('ring'); spark(ship.position, 24, 0xffc860, 14, .7, .6, G.speed); } }
      else if (blocked(o, G.x, G.y, .75)) { o.done = true; hurt(22, 'You clipped the stonework at full speed.'); }
    }
  }

  // the Knot: petals breathe open and shut
  const cyc = L().open + L().shut; G.irisT = (G.irisT + dt) % cyc;
  const near = G.s > FINAL - 100, openT = G.irisT; setIris(near ? smooth(0, .3, openT) * (1 - smooth(L().open, L().open + .3, openT)) : .25);
  const onKnot = Math.hypot(G.aimX, G.aimY - KNOT_Y) < 3.3, armed = G.s > FINAL && G.lances > 0;
  $('near').classList.toggle('lock', armed && onKnot && iris > .6);
  if (G.s > FINAL && !G.said.unlock) { cue('Lances live. Aim for the Knot', 2.6); audio.play('ready'); say('unlock', 'Marrow, control', 'Wait for the petals to open, then press E.'); G.said.unlock = 1; }
  for (const o of lances) if (o.on) {
    o.ds += 300 * dt; const u = Math.min(o.ds / 70, 1), x = lerp(o.x0, o.tx, u), y = lerp(o.y0, o.ty, u); map(x, y, G.s + o.ds, o.m.position); spark(o.m.position, 2, 0xffb04a, 5, 1, .4);
    for (const e of enemies) if (!e.dead && Math.abs(e.ds - o.ds) < 8 && Math.hypot(e.x - x, e.y - y) < e.r + 1) kill(e);
    if (G.s + o.ds >= END) {
      drop(o); map(x, y, END - 2, tv);
      if (Math.hypot(x, y - KNOT_Y) < KNOT_R + .9 && iris > .5) { win(); return; }
      burst(tv, 0xffb04a, 1.6); audio.play('clank');
      cue(Math.hypot(x, y - KNOT_Y) < 9 && iris <= .5 ? 'Petals were shut' : 'Wide of the Knot', 1.4);
      if (!G.lances && !lances.some(q => q.on)) say('dry', 'Juno, wing', 'That was the last lance...');
    }
  }
  if (G.s > END * .25) say('q', 'Marrow, control', 'Quarter mile down. They know you are here.');
  if (G.s > END * .7) say('q3', 'Juno, wing', 'I can see it. That light at the end is the Knot.');
  if (G.s > END - 9) { G.shield = 0; G.mode = 'dying'; G.endT = 0; G.why = 'You reached the end of the mile with the Knot still burning.'; ship.visible = false; burst(ship.position, 0xff7a59, 2.6); audio.play('boom'); $('near').style.opacity = $('far').style.opacity = 0; }
}

function win() {
  G.mode = 'win'; G.endT = 0; G.score += 5000 + G.lances * 1000 + Math.round(G.shield) * 20; G.winS = G.s;
  enemies.forEach(e => burst(e.m.position, KINDS[e.kind].hex, 1)); enemies.forEach(e => { e.m.visible = false; KINDS[e.kind].free.push(e.m); }); enemies = []; shots.forEach(drop); bolts.forEach(drop);
  audio.play('end'); G.shake = 1; $('hud').classList.add('hidden'); document.body.classList.remove('playing'); core.visible = false; tv.set(0, KNOT_Y, -END); burst(tv, 0xffb04a, 5);
}
function tickWin(dt) {
  const t = G.endT += dt; G.speed = damp(G.speed, 90, 1.5, dt);
  G.x = damp(G.x, 14, 1, dt); G.y += (12 + t * 34) * dt; G.s += Math.max(0, 40 - t * 22) * dt;
  G.vy = 22; G.vx = 4; setIris(1); beacon.material.opacity = 1;
  rockMat.uniforms.uPulse.value = Math.min(1.6, t * .6); loomMat.uniforms.uBreak.value = smooth(.6, 3.6, t) * 2.2;
  if (Math.random() < dt * 16) { const h = rnd(60, 250 + t * 380); tv.set(rnd(-260, 260), h, -END + rnd(-220, 10)); const f = G.speed; G.speed = 0; burst(tv, pick([0xffb04a, 0x5ff0d0, 0xff7a59]), rnd(5, 13)); G.speed = f; if (Math.random() < .4) audio.play('boom'); }
  G.shake = Math.max(G.shake, .45);
  if (t > 3.6) { const q = (t - 3.6) / 1.2; spindle.scale.set(1 + q * .5, 1 + q * .1, 1 + q * .5); $('white').style.opacity = clamp(q * 1.1, 0, 1); }
  if (t > 5.2) { spindle.scale.setScalar(.0001); core.visible = coreGlow.visible = beacon.visible = false; loomMat.uniforms.uBreak.value = 0; $('white').style.opacity = .12; finish(true); }
}

function tickFx(dt) {
  tickParticles(dt);
  for (const r of rings) if (r.on) { r.t += dt; const u = r.t / r.life; if (u >= 1) { drop(r); continue; } r.m.position.z -= r.v * dt; r.m.scale.setScalar(r.size * (.15 + .85 * Math.sqrt(u))); r.m.material.opacity = (1 - u) * .8; }
  for (const f of flashes) if (f.on) { f.t += dt; const u = f.t / f.life; if (u >= 1) { drop(f); continue; } f.m.position.z -= f.v * dt; f.m.scale.setScalar(f.size * (1 - u * .5)); f.m.material.opacity = (1 - u) ** 2; }
  for (const e of enemies) {
    map(e.x, e.y, G.s + e.ds, e.m.position); e.m.rotation.y = yawAt(G.s + e.ds); e.m.userData.spin.rotation.z += dt * (e.kind === 'diver' ? 11 : e.kind === 'warden' ? 2 : 4.5);
    e.m.userData.core.material = e.flash > 0 ? flashMat : KINDS[e.kind].core; e.m.userData.core.rotation.y += dt * 3;
  }
  const len = G.boosting ? 13 : 5; streakMat.opacity = G.boosting ? .5 : .2;
  streaks.forEach((q, i) => {
    q.ds -= G.speed * dt * 1.15; if (q.ds < -14) { q.ds = rnd(160, 230); q.x = rnd(-19, 19); q.y = rnd(0, 34); }
    map(q.x, q.y, G.s + q.ds, tv).toArray(streakPos, i * 6); map(q.x, q.y, G.s + q.ds + len, tv).toArray(streakPos, i * 6 + 3);
  });
  streakGeo.attributes.position.needsUpdate = true;
}

function tickView(dt) {
  map(G.x, G.y, G.s, ship.position); ship.rotation.y = yawAt(G.s);
  hull.rotation.z = damp(hull.rotation.z, clamp(-G.vx * .035, -1, 1), 8, dt); hull.rotation.x = damp(hull.rotation.x, clamp(G.vy * .022, -.5, .8), 8, dt); hull.rotation.y = damp(hull.rotation.y, clamp(-G.vx * .014, -.4, .4), 8, dt);
  hull.visible = G.inv <= 0 || G.t < 1.6 || Math.sin(G.inv * 45) > -.3;
  flames.forEach(f => { const l = (G.boosting ? 3 : 1.4) * rnd(.85, 1.15); f.scale.set(1, l, 1); f.position.z = 2.65 + l / 2; });
  if (G.mode === 'title') {                        // slow drift beside the ship
    const a = uTime.value * .12; tv.set(ship.position.x + Math.sin(a) * 5 - 5.5, ship.position.y + 2.4, ship.position.z + 11); camPos.lerp(tv, 1 - Math.exp(-4 * dt)); map(1, 18, G.s + 60, tv2); camLook.lerp(tv2, 1 - Math.exp(-4 * dt));
  } else if (G.mode === 'win') {
    tv.set(-10, 34, -(G.winS - 60)); camPos.lerp(tv, 1 - Math.exp(-1.4 * dt)); tv2.set(0, 60 + G.endT * 70, -END); camLook.lerp(tv2, 1 - Math.exp(-1.6 * dt));
  } else if (G.mode === 'play') {
    map(G.x * (camera.aspect < 1 ? .9 : .74), 14 + (G.y - 14) * .74 + 3.6, G.s - 14, tv); camPos.x = damp(camPos.x, tv.x, 9, dt); camPos.y = damp(camPos.y, tv.y, 9, dt); camPos.z = damp(camPos.z, tv.z, 14, dt);
    camPos.z = Math.abs(camPos.z - tv.z) < 12 ? tv.z + (G.boosting ? 1.5 : 0) : camPos.z;
    map(G.x * .42, 14 + (G.y - 14) * .5, G.s + 55, camLook);
  }
  G.shake = Math.max(0, G.shake - dt * 1.8); const k = (calm ? .15 : .75) * G.shake * G.shake;
  camera.position.copy(camPos); camera.position.x += rnd(-k, k); camera.position.y += rnd(-k, k);
  camera.lookAt(camLook); if (G.mode === 'play') camera.rotateZ(clamp(-G.vx * .0035, -.09, .09));
  const base = camera.aspect < 1 ? 82 : 66, fov = damp(camera.fov, base + (G.mode === 'play' && G.boosting ? (calm ? 3 : 13) : 0), 5, dt);
  if (Math.abs(fov - camera.fov) > .01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  sky.position.copy(camera.position); uS.value = G.s; updateRocks(G.s);
  const dist = END - G.s; beacon.scale.setScalar(clamp(dist * .035, 4, 130)); if (G.mode !== 'win') beacon.material.opacity = clamp((dist - 150) / 900, 0, .75) * (.8 + .2 * Math.sin(uTime.value * 4));
  core.rotation.y += dt; core.rotation.x += dt * .6; coreGlow.material.opacity = .25 + iris * .6;
}

function project(x, y, s, el) { map(x, y, s, tv).project(camera); el.style.transform = `translate(${((tv.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - tv.y) / 2 * innerHeight).toFixed(1)}px)`; }
const hudEl = { miles: $('miles'), prog: $('progress').firstChild, sh: $('shield').firstChild, bo: $('boost').firstChild, sc: $('score').firstChild, mu: $('mult'), pips: [...$('pips').children] };
function tickHud(dt) {
  if (commsT > 0 && (commsT -= dt) <= 0) $('comms').style.opacity = 0;
  if (cueT > 0 && (cueT -= dt) <= 0) $('cue').style.opacity = 0;
  G.hurt = Math.max(0, G.hurt - dt * 1.9); $('hurt').style.opacity = G.mode === 'play' || G.mode === 'dying' ? Math.max(G.hurt, G.shield < 30 ? .28 + .12 * Math.sin(G.t * 6) : 0) : 0;
  if (G.mode !== 'play') return;
  const s = G.s + Math.min(END - G.s - 4, 80); project(G.aimX, G.aimY, s, $('near')); project(G.aimX, G.aimY, G.s + Math.min(END - G.s, 260), $('far'));
  const live = G.s > FINAL; $('knot').style.opacity = live ? 1 : 0;
  if (live) {                                    // bracket on the weak point: mint and wide when open, pink and tight when shut
    project(0, KNOT_Y, END, $('knot')); const px = clamp(9.5 * innerHeight / (Math.tan(camera.fov * Math.PI / 360) * (END + camera.position.z)), 34, 400);
    $('knot').style.setProperty('--d', px + 'px'); $('knot').classList.toggle('open', iris > .5); $('knot').firstChild.textContent = iris > .5 ? 'Open' : 'Shut';
  }
  const m = Math.max(0, 1 - G.s / END).toFixed(2); if (m !== G.lastM) hudEl.miles.innerHTML = `${G.lastM = m}<small>miles to go</small>`;
  hudEl.prog.style.transform = `scaleX(${G.s / END})`; hudEl.sh.style.transform = `scaleX(${G.shield / 100})`; hudEl.sh.style.background = G.shield < 30 ? 'var(--pink)' : 'var(--teal)'; hudEl.bo.style.transform = `scaleX(${G.boost})`;
  G.shown = G.score - G.shown < 2 ? G.score : Math.ceil(lerp(G.shown, G.score, .2)); hudEl.sc.textContent = G.shown.toLocaleString(); hudEl.mu.textContent = mult() > 1 ? `${mult()}× chain` : '';
  hudEl.pips.forEach((p, i) => p.classList.toggle('off', i >= G.lances)); $('lances').style.opacity = G.s > FINAL ? 1 : .45;
}

function step(dt) {
  if (G.mode === 'pause') { audio.tick(false, 0, 0); return; }
  uTime.value += dt;
  if (G.mode === 'title') { G.s = (G.s + 26 * dt) % (END * .6); G.speed = 26; G.x = damp(G.x, Math.sin(uTime.value * .5) * 3, 2, dt); G.y = 15 + Math.sin(uTime.value * .8) * 1.2; G.vx = Math.cos(uTime.value * .5) * 5; G.vy = 0; G.boosting = false; obstacles.forEach(o => { const d = o.s - G.s; o.g.visible = o.type !== 'ring' && d > 60 && d < 600; }); }
  else if (G.mode === 'play') tickPlay(dt);
  else if (G.mode === 'win') tickWin(dt);
  else if (G.mode === 'dying') { G.endT += dt; G.speed = damp(G.speed, 0, 3, dt); if (G.endT > 1.7) finish(false, G.why); }
  tickView(dt); tickFx(dt); tickHud(dt);
  audio.tick(G.mode === 'play', G.s / END, G.boosting ? 1 : 0);
}

// ---------- input ----------
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey) return;
  if (G.mode === 'play' && (e.code === 'Space' || e.code.startsWith('Arrow'))) e.preventDefault();
  if (e.repeat) return; input.keys.add(e.code);
  if (e.code === 'KeyE' || e.code === 'KeyF') fireLance();
  if (e.code === 'KeyP' || e.code === 'Escape') pause(G.mode === 'play');
  if (e.code === 'KeyM') { const m = audio.toggle(); cue(m ? 'Sound off' : 'Sound on', .9); }
});
addEventListener('keyup', e => input.keys.delete(e.code));
const track = e => { input.px = e.clientX; input.py = e.clientY - (e.pointerType === 'touch' ? 70 : 0); input.pointer = true; };
$('view').addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') { input.touch = true; document.body.classList.add('touching'); track(e); } else if (e.button === 2) fireLance(); else { input.touch = false; input.fire = true; track(e); }
});
addEventListener('pointermove', e => { if (e.pointerType !== 'touch' || e.target === $('view')) track(e); });
addEventListener('pointerup', e => { if (e.pointerType !== 'touch') input.fire = false; });
addEventListener('contextmenu', e => e.preventDefault());
$('tLance').addEventListener('pointerdown', fireLance);
$('tBoost').addEventListener('pointerdown', () => input.boost = true);
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('tBoost').addEventListener(ev, () => input.boost = false);
addEventListener('blur', () => { input.keys.clear(); input.fire = input.boost = false; pause(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
$('levels').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { G.level = +b.dataset.d; start(0); } });
$('resume').onclick = () => pause(false); $('quit').onclick = toMenu; $('menu').onclick = toMenu;
$('again').onclick = () => start(0); $('retry').onclick = () => start(CHECK);
if (matchMedia('(pointer: coarse)').matches) { input.touch = true; document.body.classList.add('touching'); $('help').innerHTML = '<b>Drag</b> to fly. Your guns fire on their own. Use the <b>Boost</b> and <b>Lance</b> buttons.'; }

// ---------- loop ----------
let last = 0, slow = 0;
function draw() { points.material.uniforms.uH.value = renderer.domElement.height * .75; composer.render(); }
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000; last = now; if (raw <= 0) return;
  // drop resolution if the machine can't keep up
  if (raw > .024 && raw < .2) { if (++slow > 90 && quality > .8) { quality = Math.max(.8, quality * .8); slow = 0; resize(); } } else slow = Math.max(0, slow - .5);
  step(Math.min(raw, .05)); draw();
}
resize(); buildObstacles(0); bestLine(); requestAnimationFrame(frame);
window.LB = { G, input, step, draw, start, fireLance, pause, END, FINAL, CHECK, enemies: () => enemies, obstacles: () => obstacles, shots, iris: () => iris, blocked };   // for debugging and tests
})();
