/**
 * "Welcome to 2027": stardust gathers into 2026, is swept into a vortex and lands as 2027 while the sun comes up.
 * Raw WebGL, outside React. Every position is worked out on the graphics card, so a frame costs the page almost nothing.
 */

export interface Scene {
  /** Pointer in CSS pixels from the canvas's top left. */
  move(x: number, y: number): void;
  burst(x: number, y: number): void;
  leave(): void;
  destroy(): void;
}

interface Options {
  coarse: boolean;
  cores: number;
  /** Where the number sits, in CSS pixels, so the words can be placed around it. */
  onLayout: (top: number, bottom: number) => void;
  onReveal: () => void;
}

export const GATHER_S = 1.5, TURN_AT = 2.2, TURN_S = 1.9, REVEAL_AT = TURN_AT + TURN_S * 0.86, LEAVE_S = 1.15;
const WAKE = 8, BURSTS = 6, SPARKS = 240;

const SKY_V = 'attribute vec2 q;void main(){gl_Position=vec4(q,0.,1.);}';
const SKY_F = `
precision highp float;
uniform vec2 res; uniform float t,sun,flash,leave;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){
  vec2 u=(gl_FragCoord.xy*2.-res)/res.y;
  float wide=min(1.,res.x/res.y);
  vec2 s=vec2(0.,-.86+sun*.05);                         // where the sun breaks the horizon
  float R=3.4, d=length(u-vec2(0.,-.86-R))-R;            // distance above the curved horizon
  float up=max(d,0.);
  float side=exp(-u.x*u.x/(.25+wide*1.3));
  vec3 c=vec3(.018,.016,.055);
  float mist=.5+.5*sin(u.x*1.7+t*.07+sin(u.y*2.3-t*.05)*1.4)*sin(u.y*1.9-t*.04+u.x*.8);
  c+=vec3(.16,.06,.34)*mist*(.25+.35*sun)*exp(-abs(u.y+.1)*.9);
  c+=vec3(.36,.15,.82)*exp(-up*2.4)*side*(.18+.62*sun);
  c+=vec3(1.,.42,.22)*exp(-up*7.5)*side*sun*.50;
  c+=vec3(1.,.72,.38)*exp(-up*30.)*side*sun*.55;
  vec2 v=u-s; float l=length(v), a=atan(v.y,v.x);
  float ray=pow(.5+.5*sin(a*13.+t*.11)*sin(a*29.-t*.07),2.);
  c+=vec3(1.,.72,.66)*ray*exp(-l*1.1)*sun*.24*step(0.,d);
  c+=vec3(1.,.74,.42)*sun*.013/(l*l+.016);
  if(d<0.) c=c*exp(d*9.)*.55*vec3(.75,.6,1.)+vec3(.010,.008,.030);
  c+=mix(vec3(.72,.60,1.),vec3(1.,.86,.66),side*sun)*exp(-abs(d)*170.)*side*(.12+.85*sun);
  c+=vec3(.86,.76,1.)*flash*(.16+.75*exp(-dot(u-vec2(0.,.1),u-vec2(0.,.1))*1.1));
  c*=1.-.32*dot(u/vec2(max(1.,res.x/res.y),1.),u/vec2(max(1.,res.x/res.y),1.))*.7;
  c+=vec3(.80,.70,1.)*leave*leave*.55;
  c+=(hash(gl_FragCoord.xy)-.5)/160.;                    // breaks up the bands in dark gradients
  gl_FragColor=vec4(c,1.);
}`;

const DUST_V = `
precision highp float;
attribute vec3 a; attribute vec3 b; attribute vec4 r;      // in 2026, in 2027, and four dice (the last is 1 for loose stars)
uniform float t,gather,turn,leave,ring,aspect,px,cy,reach;
uniform vec3 wake[${WAKE}];
varying vec4 col;
void main(){
  float loose=r.w;
  float e=clamp(turn*1.38-r.x*.38,0.,1.); e=e*e*(3.-2.*e);
  vec3 p=mix(a,b,e);
  float s=sin(3.14159*e);
  vec2 q=p.xy-vec2(0.,cy);
  float an=(e*6.28318+s*(.5+r.z*1.3))*(loose>.5?.0:1.)+s*loose*.5;   // one full turn, the inner stars ahead
  q=mat2(cos(an),sin(an),-sin(an),cos(an))*q*(1.+s*(loose>.5?.25:r.z*r.z*2.1-.62));
  q.y*=1.-s*.42*(1.-loose);
  p=vec3(q+vec2(0.,cy),p.z+s*(r.x-.35)*1.1);
  float g=clamp(gather*1.6-r.y*.6,0.,1.); g=1.-pow(1.-g,3.);
  float w0=r.x*6.28318+(1.-g)*2.4;
  if(loose<.5) p=mix(vec3(cos(w0)*(1.1+r.z*2.2)*max(1.,aspect),sin(w0)*(1.+r.z*1.6),-1.6+r.y),p,g);
  else { p.x+=sin(t*.05+r.x*40.)*.05; p.y+=mod(t*.012*(1.+r.y)+r.x,.3)-.15; }
  p+=vec3(sin(t*.9+r.x*50.),cos(t*.7+r.y*50.),sin(t*.5+r.z*50.))*.0035;
  float heat=0.;
  for(int i=0;i<${WAKE};i++){
    vec2 d=p.xy-wake[i].xy; float f=wake[i].z*exp(-dot(d,d)/(reach*reach));
    p.xy+=(d/(length(d)+.02)*.085+vec2(-d.y,d.x)/(length(d)+.02)*.05)*f; p.z+=f*.10*(r.z-.3); heat+=f;
  }
  float far=length(p.xy-vec2(0.,cy));
  float wave=exp(-pow((far-ring)*5.,2.))*step(.001,ring)*exp(-ring*.9);
  p.xy+=normalize(p.xy-vec2(0.,cy)+.0001)*wave*.10;
  p.z+=leave*leave*(1.1+r.x*2.2); p.xy*=1.+leave*(.15+r.y*.5);
  float k=1.8/max(.05,1.8-p.z);
  gl_Position=vec4(p.x*k/aspect,p.y*k,0.,1.);
  float big=step(.93,r.z);
  gl_PointSize=min(90.,px*k*(loose>.5?(1.+r.y*r.y*2.6):(1.5+r.y*1.5+big*5.+e*.45))*(1.+heat*.5+wave*.8));
  vec3 cool=mix(vec3(.50,.36,.98),vec3(.80,.72,1.),r.z);
  float h=clamp((b.y-cy)*1.5+.5,0.,1.);
  vec3 dawn=mix(vec3(1.,.64,.30),mix(vec3(1.,.84,.80),vec3(.82,.72,1.),h),smoothstep(0.,.6,h));
  vec3 c=mix(cool*.75,mix(dawn,vec3(1.),step(.8,r.x)*.6),loose>.5?0.:e);
  c=mix(c,vec3(1.,.90,.80),clamp(heat*.35+wave*.8+s*.25,0.,1.));
  float tw=.72+.28*sin(t*(1.+r.y*2.4)+r.x*90.);
  float al=loose>.5?(.2+.55*r.y)*tw:(big>.5?.20+.12*e:.66+.34*e)*tw*(.2+.8*g);
  al*=smoothstep(1.75,1.2,p.z)*(loose>.5?min(1.,t*.8):1.);
  col=vec4(c,al);
}`;

const SPARK_V = `
precision highp float;
attribute vec4 r; attribute float n;                       // direction dice, and which burst it belongs to
uniform vec4 bursts[${BURSTS}]; uniform float t,aspect,px,leave;
varying vec4 col;
void main(){
  vec4 o=bursts[int(n)];
  float age=t-o.z, life=1.5+r.z*.9, k=clamp(age/life,0.,1.);
  float an=r.x*6.28318, el=r.y*2.-1., fl=sqrt(1.-el*el);
  float out_=(1.-exp(-age*2.9))*.44*(.72+r.w*.34);
  vec2 p=o.xy+vec2(cos(an)*fl,sin(an)*fl)*out_-vec2(0.,age*age*.085);
  bool on=age>0.&&age<life;
  gl_Position=on?vec4(p.x/aspect,p.y,0.,1.):vec4(9.,9.,0.,1.);
  gl_PointSize=px*(1.4+r.w*2.4)*(1.-k*.55);
  vec3 c=o.w<.33?vec3(.80,.66,1.):o.w<.66?vec3(1.,.78,.50):vec3(1.,.58,.84);
  float tw=k>.45?.55+.45*sin(t*38.+r.x*90.):1.;
  col=vec4(mix(vec3(1.),c,min(1.,k*5.)),(1.-k)*(1.-k)*tw*.95*(1.-leave));
}`;

const DOT_F = `
precision mediump float; varying vec4 col;
void main(){ float d=length(gl_PointCoord-.5)*2.; float a=exp(-d*d*3.6)-.027; gl_FragColor=vec4(col.rgb*max(a,0.)*col.a,1.); }`;

const ease = (x: number) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

interface Box { w: number; h: number; cy: number; rows: number }

/** The number runs across a wide screen and stacks as 20 over 27 on a tall one, where it can then be twice the size. World height is 2. */
export function numberBox(width: number, height: number): Box {
  const aspect = width / height;
  if (aspect < 0.8) {
    const cy = 0.17, clear = 2 * (1 - cy - 232 / height);   // always 116px above it for the header and "Welcome to"
    const h = Math.min(0.98, aspect * 2 * 0.78 * 1.28, clear);
    return { w: h / 1.28, h, cy, rows: 2 };
  }
  const w = Math.min(aspect * 2 * 0.74, 2.15);
  const h = Math.min(w / 2.95, 0.74);
  return { w: h * 2.95, h, cy: 0.13, rows: 1 };
}

/** Random points inside the drawn digits, scaled to fill the box. */
function sampleNumber(year: string, box: Box, count: number, family: string): Float32Array | null {
  const c = document.createElement('canvas'); c.width = 900; c.height = 720;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.font = `800 300px ${family}`; g.textBaseline = 'alphabetic'; g.textAlign = 'center';
  const lines = box.rows === 2 ? [year.slice(0, 2), year.slice(2)] : [year];
  lines.forEach((l, i) => g.fillText(l, 450, 290 + i * 262));
  const d = g.getImageData(0, 0, 900, 720).data;
  const on: number[] = [];
  let x0 = 900, x1 = 0, y0 = 720, y1 = 0;
  for (let y = 0; y < 720; y += 2) for (let x = 0; x < 900; x += 2) if (d[(y * 900 + x) * 4 + 3] > 128) {
    on.push(x, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (!on.length) return null;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const k = Math.floor(Math.random() * (on.length / 2)) * 2;
    out[i * 3] = ((on[k] + Math.random() * 2 - x0) / (x1 - x0) - 0.5) * box.w;
    out[i * 3 + 1] = box.cy + (0.5 - (on[k + 1] + Math.random() * 2 - y0) / (y1 - y0)) * box.h;
    out[i * 3 + 2] = (Math.random() - 0.5) * 0.06;
  }
  return out;
}

function program(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
  const p = gl.createProgram();
  if (!p) return null;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s);
  }
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
}

/** Returns null when the browser cannot do it: the caller then shows the still version. */
export function createScene(canvas: HTMLCanvasElement, opts: Options): Scene | null {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const sky = program(gl, SKY_V, SKY_F), dust = program(gl, DUST_V, DOT_F), spark = program(gl, SPARK_V, DOT_F);
  if (!sky || !dust || !spark) return null;

  const modest = opts.coarse || opts.cores <= 4;
  const DIGITS = modest ? 9000 : 17000, STARS = modest ? 900 : 2200, TOTAL = DIGITS + STARS;
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const u = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
  const uniforms = (p: WebGLProgram, names: string[]) => Object.fromEntries(names.map((n) => [n, u(p, n)]));
  const S = uniforms(sky, ['res', 't', 'sun', 'flash', 'leave']);
  const D = uniforms(dust, ['t', 'gather', 'turn', 'leave', 'ring', 'aspect', 'px', 'cy', 'reach', 'wake']);
  const K = uniforms(spark, ['t', 'aspect', 'px', 'leave', 'bursts']);
  const buffers = Array.from({ length: 6 }, () => gl.createBuffer());
  const fill = (i: number, data: Float32Array) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); };
  const use = (p: WebGLProgram, name: string, i: number, size: number) => {
    const at = gl.getAttribLocation(p, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i]); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
  };

  // Loose stars are spread evenly through the list, so drawing only part of it on a slow device thins everything alike.
  const loose = new Uint8Array(TOTAL);
  for (let i = 0; i < STARS; i++) loose[Math.floor((i * TOTAL) / STARS)] = 1;
  const dice = new Float32Array(TOTAL * 4);
  for (let i = 0; i < TOTAL; i++) { for (let j = 0; j < 3; j++) dice[i * 4 + j] = Math.random(); dice[i * 4 + 3] = loose[i]; }
  const sparkDice = new Float32Array(BURSTS * SPARKS * 4).map(() => Math.random());
  const sparkOf = new Float32Array(BURSTS * SPARKS).map((_, i) => Math.floor(i / SPARKS));
  fill(0, new Float32Array([-1, -1, 3, -1, -1, 3])); fill(3, dice); fill(4, sparkDice); fill(5, sparkOf);

  let w = 0, h = 0, aspect = 1, dpr = 1, maxDpr = Math.min(window.devicePixelRatio || 1, opts.coarse ? 2 : 1.75), share = 1;
  let box: Box = { w: 1, h: 1, cy: 0, rows: 1 };
  let raf = 0, prev = 0, t = 0, leaveAt = -1, revealed = false, dead = false, slow = 0, seen = 0, nextAuto = REVEAL_AT + 0.05, autos = 0;
  const wake = new Float32Array(WAKE * 3), bursts = new Float32Array(BURSTS * 4).fill(-99);
  let wakeAt = 0, lastX = 9, lastY = 9, burstAt = 0;

  function resize() {
    const r = canvas.getBoundingClientRect();
    const nw = Math.max(1, Math.round(r.width)), nh = Math.max(1, Math.round(r.height));
    if (nw === w && nh === h && dpr === maxDpr) return;
    const reshaped = nw !== w || nh !== h;
    w = nw; h = nh; dpr = maxDpr; aspect = w / h;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    gl!.viewport(0, 0, canvas.width, canvas.height);
    if (!reshaped) return;
    box = numberBox(w, h);
    for (const [slot, year] of [[1, '2026'], [2, '2027']] as const) {
      const pts = sampleNumber(year, box, DIGITS, family);
      const all = new Float32Array(TOTAL * 3);
      for (let i = 0, k = 0; i < TOTAL; i++) {
        if (loose[i] || !pts) {
          // Same dice for both years, so a star is not teleported when the year turns.
          all[i * 3] = (((dice[i * 4] * 7919) % 1) * 2 - 1) * (aspect * 1.25 + 0.2);
          all[i * 3 + 1] = (((dice[i * 4 + 1] * 7919) % 1) * 2 - 1) * 1.25;
          all[i * 3 + 2] = -1.3 * ((dice[i * 4 + 2] * 7919) % 1);
        } else { all.set(pts.subarray(k * 3, k * 3 + 3), i * 3); k++; }
      }
      fill(slot, all);
    }
    opts.onLayout(((1 - box.cy - box.h / 2) / 2) * h, ((1 - box.cy + box.h / 2) / 2) * h);
  }

  const world = (x: number, y: number): [number, number] => [((x / w) * 2 - 1) * aspect, 1 - (y / h) * 2];
  function addBurst(x: number, y: number, at = t) {
    bursts.set([x, y, at, Math.random()], burstAt * 4);
    burstAt = (burstAt + 1) % BURSTS;
  }

  function frame(now: number) {
    if (dead) return;
    const raw = prev ? now - prev : 16;
    prev = now;
    const dt = Math.min(0.05, raw / 1000);
    t += dt;

    // Too slow for this machine: fewer pixels first, then fewer stars.
    if (raw < 250) { slow += raw; seen++; }
    if (seen >= 45) {
      if (slow / seen > 26) { if (maxDpr > 1) { maxDpr = 1; resize(); } else share = Math.max(0.35, share * 0.6); }
      slow = 0; seen = 0;
    }

    const turn = Math.min(1, Math.max(0, (t - TURN_AT) / TURN_S));
    const leave = leaveAt < 0 ? 0 : Math.min(1, (t - leaveAt) / LEAVE_S);
    const since = t - REVEAL_AT;
    if (since > 0 && !revealed) { revealed = true; opts.onReveal(); }
    if (t > nextAuto && leaveAt < 0) {
      // Three to greet the year, then one now and then, always beside or above the number.
      const side = autos % 2 ? 1 : -1;
      addBurst(side * aspect * (0.38 + Math.random() * 0.4), 0.42 + Math.random() * 0.4);
      autos++; nextAuto = t + (autos < 4 ? 0.3 : 2.6 + Math.random() * 1.6);
    }
    for (let i = 0; i < WAKE; i++) wake[i * 3 + 2] *= Math.exp(-dt * 2.6);

    gl!.disable(gl!.BLEND);
    gl!.useProgram(sky); use(sky!, 'q', 0, 2);
    gl!.uniform2f(S.res, canvas.width, canvas.height); gl!.uniform1f(S.t, t);
    gl!.uniform1f(S.sun, 0.06 * ease(t / 1.5) + 0.94 * ease((t - TURN_AT - 0.5) / 2.6));
    gl!.uniform1f(S.flash, since > -0.25 ? Math.exp(-Math.max(0, since) * 3.4) * ease((since + 0.25) / 0.25) * 0.8 : 0);
    gl!.uniform1f(S.leave, leave);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);

    gl!.enable(gl!.BLEND); gl!.blendFunc(gl!.ONE, gl!.ONE);
    const px = dpr * Math.max(0.85, Math.min(1.5, h / 800)) * (share < 1 ? 1.25 : 1);
    gl!.useProgram(dust); use(dust!, 'a', 1, 3); use(dust!, 'b', 2, 3); use(dust!, 'r', 3, 4);
    gl!.uniform1f(D.t, t); gl!.uniform1f(D.gather, Math.min(1, t / GATHER_S)); gl!.uniform1f(D.turn, turn); gl!.uniform1f(D.leave, leave);
    gl!.uniform1f(D.ring, since > 0 && since < 3 ? since * 1.5 : 0); gl!.uniform1f(D.aspect, aspect); gl!.uniform1f(D.px, px * 1.55);
    gl!.uniform1f(D.cy, box.cy); gl!.uniform1f(D.reach, Math.max(0.13, Math.min(0.24, aspect * 0.16))); gl!.uniform3fv(D.wake, wake);
    gl!.drawArrays(gl!.POINTS, 0, Math.floor(TOTAL * share));

    gl!.useProgram(spark); use(spark!, 'r', 4, 4); use(spark!, 'n', 5, 1);
    gl!.uniform1f(K.t, t); gl!.uniform1f(K.aspect, aspect); gl!.uniform1f(K.px, px * 1.9); gl!.uniform1f(K.leave, leave); gl!.uniform4fv(K.bursts, bursts);
    gl!.drawArrays(gl!.POINTS, 0, BURSTS * SPARKS);

    if (leave < 1) raf = requestAnimationFrame(frame);
  }

  resize();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(canvas);
  raf = requestAnimationFrame(frame);

  return {
    move(x, y) {
      const [a, b] = world(x, y);
      // A new point in the wake only once the pointer has travelled: a resting hand keeps pressing where it is.
      if (Math.hypot(a - lastX, b - lastY) > 0.05) { wakeAt = (wakeAt + 1) % WAKE; lastX = a; lastY = b; }
      wake.set([a, b, 1], wakeAt * 3);
    },
    burst(x, y) { const [a, b] = world(x, y); addBurst(a, b); },
    leave() { if (leaveAt < 0) leaveAt = t; },
    destroy() {
      dead = true; cancelAnimationFrame(raf); observer?.disconnect();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
