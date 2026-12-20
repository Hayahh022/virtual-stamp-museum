/* Stamp Museum — self-contained WebGL2 philatelic museum. Stamp data lives in artworks.js. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const PI = Math.PI, TAU = PI * 2;
const A = 15.5, B = 12.5, H = 10, EYE = 1.62;        // oval half-widths, wall height, eye height
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TOUCH = matchMedia('(pointer: coarse)').matches;
const STAMPS = (window.STAMPS || window.ARTWORKS || []).slice().sort((a, b) => a.number - b.number);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

/* ---------- seeded random so placeholders & layout stay deterministic ---------- */
let seed = 7;
const rnd = (a = 1, b) => { seed = (seed * 16807) % 2147483647; const r = seed / 2147483647; return b === undefined ? r * a : a + r * (b - a); };

const canvas = $('gl');
const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
if (!gl) {
  $('note').textContent = 'This browser cannot draw the 3D museum. Please open it in an up-to-date Chrome, Safari, Edge or Firefox.';
  $('enter').hidden = true; return;
}

/* ================= shaders ================= */
function program(vs, fs) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(t); gl.shaderSource(sh, '#version 300 es\nprecision highp float;\n' + s); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(p, sh);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
const meshProg = program(`
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec2 aT; layout(location=3) in vec3 aL;
uniform mat4 uVP, uM; out vec3 vP, vN, vL; out vec2 vT;
void main(){ vec4 w=uM*vec4(aP,1.); vP=w.xyz; vN=mat3(uM)*aN; vT=aT; vL=aL; gl_Position=uVP*w; }`, `
in vec3 vP, vN, vL; in vec2 vT; uniform sampler2D uTex; uniform vec3 uEye; uniform float uShine, uGlow; out vec4 o;
void main(){
  vec4 t=texture(uTex,vT); vec3 c=t.rgb*mix(vL,vec3(1.),uGlow);
  if(uShine>0.){ vec3 N=normalize(vN), V=normalize(uEye-vP), R=reflect(-V,N);
    float s=pow(max(dot(R,normalize(vec3(.3,.8,.5))),0.),14.)+.7*pow(max(dot(R,normalize(vec3(-.7,.4,-.4))),0.),22.);
    c+=vec3(1.,.78,.42)*s*uShine*(.35+vL.r*.5); }
  float d=length(uEye-vP); c=mix(c,vec3(.18,.15,.13),smoothstep(16.,46.,d)*.24);
  o=vec4(c,t.a); }`);
const spriteProg = program(`
layout(location=0) in vec3 aP; layout(location=1) in vec4 aC; layout(location=2) in float aS;
uniform mat4 uVP; uniform float uH, uTime, uDrift; out vec4 vC;
void main(){ vec3 p=aP; float k=aP.x*12.9+aP.z*7.3;
  p+=uDrift*vec3(sin(uTime*.21+k)*.35, sin(uTime*.13+k*2.)*.4, cos(uTime*.17+k)*.35);
  gl_Position=uVP*vec4(p,1.); gl_PointSize=min(aS*uH/max(gl_Position.w,.3),256.); vC=aC; }`, `
in vec4 vC; out vec4 o;
void main(){ float d=length(gl_PointCoord-.5)*2.; float a=max(0.,1.-d); o=vec4(vC.rgb*a*a*vC.a,0.); }`);

/* ================= textures ================= */
const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
function texture(source, repeat) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const w = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return t;
}
function draw(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); return c; }
const fill = (g, c, w, h) => { g.fillStyle = c; g.fillRect(0, 0, w, h); };
function grain(g, w, h, n, a) { for (let i = 0; i < n; i++) { g.fillStyle = rnd() > .5 ? `rgba(255,235,200,${a})` : `rgba(0,0,0,${a})`; g.fillRect(rnd(w), rnd(h), rnd(1, 3), rnd(1, 3)); } }

/* ================= materials and geometry ================= */
const mats = [];
function material(tex, o = {}) {
  const m = { tex, v: [], shine: o.shine || 0, glow: o.glow || 0, blend: !!o.blend, count: 0 };
  mats.push(m); return m;
}
const lights = [];
const light = (p, color, power, range, dir, cone) => lights.push({ p, color, power, range, dir, cone });
function bake(p, n) {
  const up = Math.max(0, n[1]), low = Math.max(0, -n[1]), c = [.42 + up * .03 + low * .16, .39 + up * .02 + low * .15, .34 + up * .01 + low * .12];
  for (const l of lights) {
    const dx = l.p[0] - p[0], dy = l.p[1] - p[1], dz = l.p[2] - p[2], d = Math.hypot(dx, dy, dz) || .001;
    if (d > l.range) continue;
    let k = Math.pow(1 - d / l.range, 1.6) * l.power;
    k *= .3 + .7 * Math.max(0, (n[0] * dx + n[1] * dy + n[2] * dz) / d);
    if (l.dir) { const s = -(dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2]) / d; k *= clamp((s - l.cone) / (1 - l.cone) * 2.2, 0, 1); }
    c[0] += l.color[0] * k; c[1] += l.color[1] * k; c[2] += l.color[2] * k;
  }
  return c;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function vert(m, p, n, t, l) { l = l || bake(p, n); m.v.push(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], l[0], l[1], l[2]); }
function tri(m, a, b, c, ta, tb, tc, na, nb, nc, lit) {
  let n = na || norm(cross(sub(b, a), sub(c, a)));
  vert(m, a, n, ta, lit); vert(m, b, nb || n, tb, lit); vert(m, c, nc || n, tc, lit);
}
/* quad a(bottom-left) b(bottom-right) c(top-right) d(top-left), optionally subdivided for smoother light */
function quad(m, a, b, c, d, o = {}) {
  const [u0, v0, u1, v1] = o.uv || [0, 0, 1, 1], nu = o.nu || 1, nv = o.nv || 1;
  const n = o.n || norm(cross(sub(b, a), sub(d, a)));
  const P = (s, t) => [0, 1, 2].map(i => lerp(lerp(a[i], b[i], s), lerp(d[i], c[i], s), t));
  const T = (s, t) => [lerp(u0, u1, s), lerp(v1, v0, t)];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const s = i / nu, S = (i + 1) / nu, t = j / nv, V = (j + 1) / nv;
    tri(m, P(s, t), P(S, t), P(S, V), T(s, t), T(S, t), T(S, V), n, n, n, o.lit);
    tri(m, P(s, t), P(S, V), P(s, V), T(s, t), T(S, V), T(s, V), n, n, n, o.lit);
  }
}
/* a local frame: origin, right vector r (horizontal), forward-facing normal f */
function frameAt(o, f) {
  const r = [f[2], 0, -f[0]];
  return (x, y, z) => [o[0] + r[0] * x + f[0] * z, o[1] + y, o[2] + r[2] * x + f[2] * z];
}
/* general 3D oriented frame with arbitrary normal f and world-ish up hint */
function frame3D(o, f, upHint = [0, 1, 0]) {
  const fwd = norm(f);
  let r = cross(fwd, upHint);
  if (Math.hypot(...r) < 1e-4) r = cross(fwd, [0, 0, 1]);
  r = norm(r);
  const u = norm(cross(r, fwd));
  return {
    P: (x, y, z) => [
      o[0] + r[0] * x + u[0] * y + fwd[0] * z,
      o[1] + r[1] * x + u[1] * y + fwd[1] * z,
      o[2] + r[2] * x + u[2] * y + fwd[2] * z
    ],
    r, u, fwd
  };
}
function box(m, P, x0, x1, y0, y1, z0, z1, s = 1) {
  const q = (a, b, c, d) => quad(m, a, b, c, d, { uv: [0, 0, s, s], nu: 2, nv: 2 });
  q(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1));
  q(P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0));
  q(P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1));
  q(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0));
  q(P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0));
  q(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1));
}
/* surface of revolution from [radius, height] pairs */
function lathe(m, x, y, z, prof, seg = 16, flute = 0, sx = 1, sz = 1) {
  for (let j = 0; j < prof.length - 1; j++) {
    const [r0, h0] = prof[j], [r1, h1] = prof[j + 1];
    for (let i = 0; i < seg; i++) {
      const at = (k, r, h) => { const a = k / seg * TAU, f = 1 - flute * (k % 2); return [x + Math.cos(a) * r * f * sx, y + h, z + Math.sin(a) * r * f * sz]; };
      const nn = k => { const a = k / seg * TAU, dr = r1 - r0, dh = h1 - h0, l = Math.hypot(dr, dh) || 1; return [Math.cos(a) * dh / l, -dr / l, Math.sin(a) * dh / l]; };
      const u = i / seg * 3, U = (i + 1) / seg * 3;
      tri(m, at(i, r0, h0), at(i + 1, r1, h1), at(i + 1, r0, h0), [u, h0], [U, h1], [U, h0], nn(i), nn(i + 1), nn(i + 1));
      tri(m, at(i, r0, h0), at(i, r1, h1), at(i + 1, r1, h1), [u, h0], [u, h1], [U, h1], nn(i), nn(i), nn(i + 1));
    }
  }
}
const ball = (m, x, y, z, r, seg = 14, sx = 1, sy = 1, sz = 1) => {
  const prof = []; for (let i = 0; i <= 8; i++) { const a = -PI / 2 + i / 8 * PI; prof.push([Math.cos(a) * r, Math.sin(a) * r * sy]); }
  lathe(m, x, y, z, prof, seg, 0, sx, sz);
};

/* ================= oval helpers ================= */
const oval = (t, k = 1) => [A * k * Math.cos(t), B * k * Math.sin(t)];
const inward = t => { const x = -Math.cos(t) / A, z = -Math.sin(t) / B, l = Math.hypot(x, z); return [x / l, 0, z / l]; };
function alongWall(t, s) { // move s metres along the wall from angle t
  const n = 60, d = s / n;
  for (let i = 0; i < n; i++) t += d / Math.hypot(A * Math.sin(t), B * Math.cos(t));
  return t;
}
function wallArcLength() {
  const n = 720; let s = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n * TAU;
    s += (TAU / n) * Math.hypot(A * Math.sin(t), B * Math.cos(t));
  }
  return s;
}

/* ================= collisions ================= */
const circles = [], rects = [];
function blocked(x, z) {
  if ((x * x) / ((A - .75) ** 2) + (z * z) / ((B - .75) ** 2) > 1) return true;
  for (const c of circles) if (Math.hypot(x - c[0], z - c[1]) < c[2] + .28) return true;
  for (const r of rects) if (Math.abs(x - r[0]) < r[2] + .28 && Math.abs(z - r[1]) < r[3] + .28) return true;
  return false;
}

/* ================= perforated stamp artwork renderer ================= */
function drawPerforatedStamp(g, w, h, stamp, innerDraw) {
  // Dark archival mount backing behind perforated teeth
  fill(g, '#16110e', w, h);
  const pad = Math.round(Math.min(w, h) * 0.045);
  const sx = pad, sy = pad, sw = w - pad * 2, sh = h - pad * 2;
  const toothR = Math.max(5, Math.round(Math.min(sw, sh) * 0.014));
  const pitch = toothR * 3.1;

  // Stamp paper body with serrated/perforated edge cutout
  g.save();
  g.beginPath();
  g.rect(sx, sy, sw, sh);
  const nx = Math.max(6, Math.floor(sw / pitch));
  const ny = Math.max(6, Math.floor(sh / pitch));
  for (let i = 0; i <= nx; i++) {
    const px = sx + (sw * i) / nx;
    g.moveTo(px + toothR, sy); g.arc(px, sy, toothR, 0, TAU, true);
    g.moveTo(px + toothR, sy + sh); g.arc(px, sy + sh, toothR, 0, TAU, true);
  }
  for (let j = 1; j < ny; j++) {
    const py = sy + (sh * j) / ny;
    g.moveTo(sx + toothR, py); g.arc(sx, py, toothR, 0, TAU, true);
    g.moveTo(sx + sw + toothR, py); g.arc(sx + sw, py, toothR, 0, TAU, true);
  }
  g.clip('evenodd');

  // Cream/ivory stamp paper stock
  fill(g, '#f3ebd8', w, h);
  grain(g, w, h, 3500, 0.045);

  const margin = Math.round(Math.min(sw, sh) * 0.075);
  const ix = sx + margin, iy = sy + margin, iw = sw - margin * 2, ih = sh - margin * 2;

  // Engraved outer border rule
  g.strokeStyle = '#3a2a1d';
  g.lineWidth = Math.max(2, Math.round(Math.min(sw, sh) * 0.005));
  g.strokeRect(ix - 4, iy - 4, iw + 8, ih + 8);

  // Inner vignette artwork
  g.save();
  g.beginPath();
  g.rect(ix, iy, iw, ih);
  g.clip();
  innerDraw(g, ix, iy, iw, ih);
  g.restore();

  // Philatelic typography overlay (denomination, year, archive code)
  const fsSmall = Math.max(13, Math.round(Math.min(sw, sh) * 0.036));
  const fsDenom = Math.max(18, Math.round(Math.min(sw, sh) * 0.068));

  // Top banner strip
  g.fillStyle = 'rgba(243, 235, 216, 0.88)';
  g.fillRect(ix, iy, iw, fsSmall * 1.65);
  g.fillStyle = '#241810';
  g.font = `700 ${fsSmall}px Cinzel, Georgia, serif`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText(`POSTAGE · ${stamp.era}`, ix + fsSmall * 0.5, iy + fsSmall * 0.85);
  g.textAlign = 'right';
  g.fillText(`${stamp.year}`, ix + iw - fsSmall * 0.5, iy + fsSmall * 0.85);

  // Denomination badge in corner
  const bw = fsDenom * 2.1, bh = fsDenom * 1.35;
  const bx = ix + iw - bw - fsSmall * 0.45, by = iy + ih - bh - fsSmall * 0.45;
  g.fillStyle = 'rgba(24, 17, 13, 0.86)';
  g.fillRect(bx, by, bw, bh);
  g.strokeStyle = '#e7cf96';
  g.lineWidth = 2;
  g.strokeRect(bx + 3, by + 3, bw - 6, bh - 6);
  g.fillStyle = '#f7e6bd';
  g.font = `700 ${fsDenom}px Cinzel, Georgia, serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(stamp.denomination || '15c', bx + bw / 2, by + bh / 2 + 1);

  // Subtle wavy postal cancellation postmark
  g.save();
  g.translate(ix + iw * 0.28, iy + ih * 0.72);
  g.rotate(-0.24);
  g.strokeStyle = 'rgba(28, 24, 22, 0.34)';
  g.lineWidth = Math.max(2, Math.round(fsSmall * 0.14));
  g.beginPath();
  g.arc(0, 0, fsDenom * 1.15, 0, TAU);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, fsDenom * 0.82, 0, TAU);
  g.stroke();
  for (let wv = -1; wv <= 1; wv++) {
    g.beginPath();
    const wy = wv * fsSmall * 0.55;
    g.moveTo(fsDenom * 1.25, wy);
    g.quadraticCurveTo(fsDenom * 1.85, wy - 8, fsDenom * 2.45, wy);
    g.quadraticCurveTo(fsDenom * 3.05, wy + 8, fsDenom * 3.65, wy);
    g.stroke();
  }
  g.restore();

  g.restore();
}

/* Wrap an uploaded real stamp image with perforated stamp edges too, or render placeholder */
function buildStampCanvas(stamp, loadedImg) {
  const r = (loadedImg && loadedImg.naturalWidth && loadedImg.naturalHeight)
    ? (loadedImg.naturalWidth / loadedImg.naturalHeight)
    : (stamp.ratio || 1);
  const W = r >= 1 ? 1024 : Math.max(512, Math.round(1024 * r));
  const Hh = r >= 1 ? Math.max(512, Math.round(1024 / r)) : 1024;

  if (loadedImg && loadedImg.naturalWidth) {
    // Preserve the scanned stamp image cleanly without altering its borders, perforations, or postmarks
    return draw(loadedImg.naturalWidth, loadedImg.naturalHeight, (g, w, h) => {
      g.drawImage(loadedImg, 0, 0, w, h);
    });
  }

  seed = 313 + stamp.number * 7919;
  const palettes = [
    ['#1d3557', '#457b9d', '#e63946', '#f1faee'],
    ['#2b2d42', '#8d99ae', '#d90429', '#edf2f4'],
    ['#1b4332', '#2d6a4f', '#d4a373', '#fefae0'],
    ['#3d1e26', '#7f293b', '#e09f3e', '#fff3b0'],
    ['#102a43', '#334e68', '#f0b429', '#f0f4f8'],
    ['#4a2511', '#8c4a27', '#dda15e', '#fefae0'],
    ['#231942', '#5e548e', '#e0b1cb', '#f8edeb']
  ];
  const pal = palettes[stamp.number % palettes.length];
  const motif = stamp.number % 6;

  return draw(W, Hh, (g, w, h) => {
    drawPerforatedStamp(g, w, h, stamp, (cg, ix, iy, iw, ih) => {
      const gr = cg.createLinearGradient(ix, iy, ix + iw, iy + ih);
      gr.addColorStop(0, pal[0]);
      gr.addColorStop(0.65, pal[1]);
      gr.addColorStop(1, pal[2]);
      cg.fillStyle = gr;
      cg.fillRect(ix, iy, iw, ih);

      const cx = ix + iw * 0.5, cy = iy + ih * 0.52, S = Math.min(iw, ih);

      // Fine intaglio engraving lines across background
      cg.strokeStyle = 'rgba(255, 248, 230, 0.12)';
      cg.lineWidth = 1.5;
      for (let y = iy; y < iy + ih; y += 7) {
        cg.beginPath(); cg.moveTo(ix, y); cg.lineTo(ix + iw, y); cg.stroke();
      }

      if (motif === 0) {
        // Commemorative medallion & orbital rings
        cg.strokeStyle = pal[3]; cg.lineWidth = 4;
        cg.beginPath(); cg.arc(cx, cy, S * 0.3, 0, TAU); cg.stroke();
        cg.beginPath(); cg.ellipse(cx, cy, S * 0.42, S * 0.16, -0.35, 0, TAU); cg.stroke();
        cg.fillStyle = pal[2]; cg.beginPath(); cg.arc(cx, cy, S * 0.18, 0, TAU); cg.fill();
      } else if (motif === 1) {
        // Mountain & sun engraving
        cg.fillStyle = pal[3]; cg.beginPath(); cg.arc(ix + iw * 0.72, iy + ih * 0.34, S * 0.13, 0, TAU); cg.fill();
        cg.fillStyle = pal[0]; cg.beginPath();
        cg.moveTo(ix, iy + ih); cg.lineTo(ix + iw * 0.34, iy + ih * 0.42); cg.lineTo(ix + iw * 0.62, iy + ih * 0.74);
        cg.lineTo(ix + iw * 0.82, iy + ih * 0.48); cg.lineTo(ix + iw, iy + ih); cg.fill();
      } else if (motif === 2) {
        // Geometric 1970s modernist stripes & chevron
        cg.fillStyle = pal[3];
        for (let k = -2; k <= 2; k++) {
          cg.fillRect(cx + k * S * 0.14 - S * 0.03, iy + ih * 0.18, S * 0.06, ih * 0.64);
        }
        cg.fillStyle = pal[2];
        cg.beginPath(); cg.moveTo(cx, cy - S * 0.22); cg.lineTo(cx + S * 0.24, cy); cg.lineTo(cx, cy + S * 0.22); cg.lineTo(cx - S * 0.24, cy); cg.fill();
      } else if (motif === 3) {
        // Botanical / floral commemorative emblem
        for (let i = 0; i < 8; i++) {
          cg.save(); cg.translate(cx, cy); cg.rotate(i * PI / 4);
          cg.fillStyle = i % 2 ? pal[3] : pal[2];
          cg.beginPath(); cg.ellipse(0, -S * 0.17, S * 0.06, S * 0.15, 0, 0, TAU); cg.fill();
          cg.restore();
        }
        cg.fillStyle = pal[0]; cg.beginPath(); cg.arc(cx, cy, S * 0.08, 0, TAU); cg.fill();
      } else if (motif === 4) {
        // Maritime / aviation horizon bars
        cg.fillStyle = pal[3];
        for (let r = 0; r < 5; r++) {
          const yy = cy + r * S * 0.075;
          cg.fillRect(ix + iw * 0.12, yy, iw * 0.76, S * 0.03);
        }
        cg.fillStyle = pal[2];
        cg.beginPath(); cg.moveTo(ix + iw * 0.22, cy - S * 0.06); cg.lineTo(ix + iw * 0.78, cy - S * 0.22); cg.lineTo(ix + iw * 0.64, cy - S * 0.02); cg.fill();
      } else {
        // Classical portrait cameo frame
        cg.fillStyle = pal[3]; cg.beginPath(); cg.ellipse(cx, cy, S * 0.22, S * 0.28, 0, 0, TAU); cg.fill();
        cg.fillStyle = pal[0]; cg.beginPath(); cg.arc(cx, cy - S * 0.05, S * 0.09, 0, TAU); cg.fill();
        cg.beginPath(); cg.ellipse(cx, cy + S * 0.14, S * 0.14, S * 0.1, 0, PI, TAU); cg.fill();
      }

      // Subtle archive placeholder tag
      cg.fillStyle = 'rgba(255, 245, 220, 0.72)';
      cg.font = `italic ${Math.max(12, Math.round(S * 0.042))}px Georgia, serif`;
      cg.textAlign = 'left';
      cg.fillText(`#${String(stamp.number).padStart(2, '0')} · placeholder`, ix + 10, iy + ih - 12);
    });
  });
}

/* ================= text boards & signs ================= */
function lines(g, text, maxW) { const out = []; let l = ''; for (const word of text.split(/\s+/)) { const t = l ? l + ' ' + word : word; if (g.measureText(t).width > maxW && l) { out.push(l); l = word; } else l = t; } if (l) out.push(l); return out; }
function fitText(g, text, x, y, maxW, size, font) { do { g.font = font.replace('#', size); size -= 2; } while (g.measureText(text).width > maxW && size > 14); g.fillText(text, x, y); }
function signCanvas(title, small, w = 1024, h = 256) {
  return draw(w, h, g => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#362417'); gr.addColorStop(1, '#140d09'); fill(g, gr, w, h);
    g.strokeStyle = '#c8a765'; g.lineWidth = 10; g.strokeRect(10, 10, w - 20, h - 20); g.lineWidth = 3; g.strokeRect(28, 28, w - 56, h - 56);
    g.fillStyle = '#eed599'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fitText(g, title.toUpperCase(), w / 2, small ? h * .42 : h / 2, w - 110, Math.round(h * .34), '700 #px Cinzel, Georgia, serif');
    if (small) { g.fillStyle = '#d6c296'; fitText(g, small, w / 2, h * .73, w - 120, Math.round(h * .2), 'italic 500 #px "Cormorant Garamond", Georgia, serif'); }
  });
}

/* ================= build the museum ================= */
const artObjs = [];
const glows = [], motes = [];
const glowAt = (x, y, z, size, r, g, b, a) => glows.push(x, y, z, r, g, b, a, size);
let dynArm, dynFly;

function build() {
  seed = 7;
  const T = {};
  const solid = c => texture(draw(8, 8, g => fill(g, c, 8, 8)));
  const metal = stops => texture(draw(256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); stops.forEach((c, i) => gr.addColorStop(i / (stops.length - 1), c)); fill(g, gr, w, h); grain(g, w, h, 4000, .09);
  }), true);
  // Warm chestnut-brown herringbone parquet floor with golden light reflection
  T.floor = texture(draw(512, 512, (g, w, h) => {
    fill(g, '#3b2010', w, h);
    const U = 32, L = 4;
    const cols = ['#7a4723', '#875029', '#693c1d', '#91582e', '#744321'];
    const plank = (x, y, pw, ph, k) => {
      for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) {
        g.fillStyle = cols[k]; g.fillRect(x * U + dx, y * U + dy, pw * U, ph * U);
        g.strokeStyle = 'rgba(28,13,4,.58)'; g.lineWidth = 1.5; g.strokeRect(x * U + dx, y * U + dy, pw * U, ph * U);
        g.strokeStyle = 'rgba(45,22,8,.22)'; g.lineWidth = 1;
        for (let n = 1; n < 4; n++) {
          g.beginPath();
          if (pw > ph) { g.moveTo(x * U + dx + 4, (y + n / 4) * U + dy); g.lineTo((x + pw) * U + dx - 4, (y + n / 4) * U + dy + (n - 2) * 2); }
          else { g.moveTo((x + n / 4) * U + dx, y * U + dy + 4); g.lineTo((x + n / 4) * U + dx + (n - 2) * 2, (y + ph) * U + dy - 4); }
          g.stroke();
        }
      }
    };
    for (let i = -16; i < 32; i++) for (let j = -2; j < 4; j++) {
      const x = i + j * 2 * L, y = i;
      if (x < -8 || x > 24 || y < -4 || y > 19) continue;
      plank(x, y, L, 1, ((i % 16 + 16) % 8 + (j & 1)) % 5);
      plank(x + L, y - L + 1, 1, L, ((i % 16 + 16) % 8 + 2) % 5);
    }
    grain(g, w, h, 4200, .055);
  }), true);

  // Deep embossed charcoal-olive botanical relief wall (magnolia flowers, stems & leaves)
  T.wall = texture(draw(512, 512, (g, w, h) => {
    fill(g, '#212a23', w, h);
    grain(g, w, h, 5000, .04);
    const drawMagnoliaSprig = (ox, oy, scale, rot) => {
      g.save();
      g.translate(ox, oy);
      g.rotate(rot);
      g.scale(scale, scale);

      const pass = (col, lw, dx, dy) => {
        g.save();
        g.translate(dx, dy);
        g.strokeStyle = col;
        g.fillStyle = col;
        g.lineWidth = lw;
        g.lineCap = 'round';
        g.lineJoin = 'round';

        // Winding stem
        g.beginPath();
        g.moveTo(-110, 120);
        g.bezierCurveTo(-50, 40, 20, 10, 85, -75);
        g.stroke();

        // Leaves along stem
        for (const [lx, ly, la, ll, lwLeaf] of [
          [-52, 56, -0.7, 46, 18],
          [14, -12, 0.55, 52, 20],
          [56, -42, -0.4, 42, 16],
          [-84, 96, 0.85, 38, 15]
        ]) {
          g.save();
          g.translate(lx, ly);
          g.rotate(la);
          g.beginPath();
          g.moveTo(0, 0);
          g.quadraticCurveTo(ll * 0.5, -lwLeaf, ll, 0);
          g.quadraticCurveTo(ll * 0.5, lwLeaf, 0, 0);
          g.fill();
          g.stroke();
          g.restore();
        }

        // Open magnolia blossom
        const bx = 62, by = -48;
        for (let p = 0; p < 7; p++) {
          const pa = -2.2 + p * 0.58;
          g.save();
          g.translate(bx, by);
          g.rotate(pa);
          g.beginPath();
          g.moveTo(0, 0);
          g.bezierCurveTo(18, -28, 38, -26, 44, -4);
          g.bezierCurveTo(36, 12, 14, 10, 0, 0);
          g.fill();
          g.stroke();
          g.restore();
        }
        // Flower center stamens
        g.beginPath();
        g.arc(bx + 12, by - 6, 7, 0, TAU);
        g.fill();
        g.restore();
      };

      // Deep embossed shadow + tonal relief highlight
      pass('rgba(10, 14, 11, 0.55)', 3.2, 2.2, 2.5);
      pass('rgba(62, 78, 65, 0.24)', 1.8, -1.4, -1.6);
      pass('rgba(34, 44, 36, 0.35)', 2.0, 0, 0);
      g.restore();
    };

    for (const dx of [-512, 0, 512]) {
      for (const dy of [-512, 0, 512]) {
        drawMagnoliaSprig(145 + dx, 150 + dy, 1.05, 0.15);
        drawMagnoliaSprig(395 + dx, 370 + dy, 1.12, -2.6);
      }
    }
  }), true);

  // Chestnut-walnut & antique cream / sage-olive architectural trim
  T.walnut = texture(draw(256, 256, (g, w, h) => {
    fill(g, '#52341e', w, h);
    for (let i = 0; i < 240; i++) {
      g.strokeStyle = rnd() > .5 ? 'rgba(24,12,4,.32)' : 'rgba(155,108,60,.2)';
      g.lineWidth = rnd(1, 4);
      const x = rnd(w);
      g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rnd(-16, 16), 85, x + rnd(-16, 16), 170, x, 256); g.stroke();
    }
  }), true);
  T.cream = texture(draw(128, 128, (g, w, h) => {
    fill(g, '#e6dcc6', w, h);
    grain(g, w, h, 1400, .035);
  }), true);
  T.sagePanel = texture(draw(256, 256, (g, w, h) => {
    fill(g, '#536556', w, h);
    grain(g, w, h, 2600, .04);
  }), true);

  // Brass-bronze metallic finishes
  T.gold = metal(['#d4ae62', '#9b7334', '#ebd08e', '#8e672c', '#d4ae62']);
  T.frame = metal(['#b88b45', '#6e4d22', '#d6ad66', '#5e401a', '#b88b45']);
  T.oldGold = metal(['#8f6931', '#543b18', '#a87f3e', '#473012', '#8f6931']);
  T.bronze = metal(['#7d582b', '#473015', '#966d39', '#3b2711', '#7d582b']);
  T.darkIron = metal(['#282c32', '#15171b', '#3a3f47', '#111316', '#282c32']);
  T.velvet = metal(['#6e2130', '#872c3e', '#551723', '#782535', '#6e2130']);
  T.maroon = metal(['#6b202e', '#82293b', '#521621', '#742333', '#6b202e']);

  // Semi-translucent ivory lacy curtain texture with delicate floral lace motif & ruffles
  T.drape = texture(draw(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0.0, 'rgba(255, 246, 220, 0.88)');
    gr.addColorStop(0.18, 'rgba(252, 241, 212, 0.56)');
    gr.addColorStop(0.5, 'rgba(255, 245, 218, 0.68)');
    gr.addColorStop(0.82, 'rgba(250, 238, 208, 0.54)');
    gr.addColorStop(1.0, 'rgba(255, 246, 220, 0.88)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);

    // Fine lace mesh & floral embroidery filigree
    g.strokeStyle = 'rgba(255, 248, 230, 0.42)';
    g.lineWidth = 1.2;
    for (let x = 8; x < w; x += 16) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
    }
    for (let y = 12; y < h; y += 28) {
      for (let x = 24; x < w - 16; x += 48) {
        g.beginPath();
        g.arc(x, y, 7, 0, TAU);
        g.stroke();
        for (let k = 0; k < 5; k++) {
          const a = k * TAU / 5;
          g.beginPath();
          g.arc(x + Math.cos(a) * 10, y + Math.sin(a) * 10, 4, 0, TAU);
          g.stroke();
        }
      }
    }
  }), true);

  T.marble = texture(draw(256, 256, (g, w, h) => {
    fill(g, '#e2d8c2', w, h);
    for (let i = 0; i < 40; i++) {
      g.strokeStyle = `rgba(125,112,92,${rnd(.12, .32)})`;
      g.lineWidth = rnd(1, 3);
      g.beginPath(); let x = rnd(w), y = rnd(h); g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += rnd(-30, 30); y += rnd(10, 40); g.lineTo(x, y); }
      g.stroke();
    }
  }), true);
  T.crystal = texture(draw(64, 64, g => { const gr = g.createLinearGradient(0, 0, 64, 64); ['#ffffff', '#bfcdd0', '#fff6dc', '#a9b7bd', '#ffffff'].forEach((c, i) => gr.addColorStop(i / 4, c)); fill(g, gr, 64, 64); }), true);

  // Cream & gold scrolling plaster frieze
  T.frieze = texture(draw(256, 128, (g, w, h) => {
    fill(g, '#e6dcc6', w, h);
    const scroll = (ox, oy, col, lw) => {
      g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round';
      g.beginPath(); g.moveTo(ox, oy + 64); g.bezierCurveTo(ox + 40, oy + 6, ox + 90, oy + 24, ox + 80, oy + 60); g.bezierCurveTo(ox + 72, oy + 82, ox + 46, oy + 64, ox + 62, oy + 50); g.stroke();
      g.beginPath(); g.moveTo(ox + 128, oy + 64); g.bezierCurveTo(ox + 168, oy + 122, ox + 218, oy + 104, ox + 208, oy + 68); g.bezierCurveTo(ox + 200, oy + 46, ox + 174, oy + 64, ox + 190, oy + 78); g.stroke();
      g.beginPath(); g.moveTo(ox + 80, oy + 60); g.quadraticCurveTo(ox + 100, oy + 90, ox + 128, oy + 64); g.moveTo(ox + 208, oy + 68); g.quadraticCurveTo(ox + 232, oy + 36, ox + 256, oy + 64); g.stroke();
    };
    scroll(2, 3, 'rgba(110,92,58,.35)', 8); scroll(0, 0, '#b58f45', 6); scroll(-1, -2, '#fbf4e2', 2);
    for (const y of [8, 114]) { g.fillStyle = '#b58f45'; g.fillRect(0, y, w, 5); for (let x = 8; x < w; x += 16) { g.beginPath(); g.arc(x, y + (y < 60 ? 14 : -9), 4, 0, TAU); g.fill(); } }
  }), true);

  // Sage-green recessed coffer panel with cream & antique gold moulding
  T.coffer = texture(draw(256, 256, (g, w, h) => {
    fill(g, '#e8dec7', w, h);
    const rect = (m, c, lw) => { g.strokeStyle = c; g.lineWidth = lw; g.strokeRect(m, m, w - 2 * m, h - 2 * m); };
    g.fillStyle = '#536556'; g.fillRect(30, 30, w - 60, h - 60);
    rect(30, 'rgba(40,54,44,.5)', 8); rect(24, '#b58f45', 5); rect(14, '#f5ecda', 6); rect(44, '#c7a45c', 3);
    g.fillStyle = '#c7a45c';
    for (const [x, y] of [[46, 46], [210, 46], [46, 210], [210, 210]]) for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(x + Math.cos(i * PI / 2) * 9, y + Math.sin(i * PI / 2) * 9, 9, 5, i * PI / 2, 0, TAU); g.fill(); }
    for (let i = 0; i < 8; i++) { g.save(); g.translate(128, 128); g.rotate(i * PI / 4); g.fillStyle = i % 2 ? '#c7a45c' : '#e8dec7'; g.beginPath(); g.ellipse(0, -30, 11, i % 2 ? 22 : 34, 0, 0, TAU); g.fill(); g.restore(); }
    g.fillStyle = '#b58f45'; g.beginPath(); g.arc(128, 128, 13, 0, TAU); g.fill();
  }));

  T.medallion = texture(draw(1024, 1024, (g) => {
    const c = 512, disc = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(c, c, r, 0, TAU); g.fill(); };
    const petals = (n, r, len, wid, col, off = 0) => { for (let i = 0; i < n; i++) { g.save(); g.translate(c, c); g.rotate(i / n * TAU + off); g.fillStyle = col; g.strokeStyle = 'rgba(130,105,60,.45)'; g.lineWidth = 3; g.beginPath(); g.ellipse(0, -r, wid, len, 0, 0, TAU); g.fill(); g.stroke(); g.restore(); } };
    disc(512, '#e8dec7'); disc(470, '#b58f45'); disc(456, '#536556'); disc(330, '#c7a45c'); disc(318, '#efe5ce');
    petals(32, 392, 46, 20, '#e5dac2'); petals(32, 392, 28, 8, '#b58f45', PI / 32); petals(16, 232, 82, 36, '#f5ecda'); petals(16, 232, 52, 14, '#c7a45c');
    disc(166, '#b58f45'); disc(156, '#536556'); petals(12, 90, 62, 26, '#efe5ce'); petals(12, 90, 36, 9, '#b58f45'); disc(52, '#b58f45'); disc(34, '#e6c882');
  }));

  // Warm golden sunlight streaming through arched fanlight & mullioned windows
  T.window = texture(draw(256, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.0, '#fff3cf');
    gr.addColorStop(0.45, '#ffe39e');
    gr.addColorStop(0.85, '#f2c872');
    gr.addColorStop(1.0, '#cfa254');
    fill(g, gr, w, h);

    // Soft golden sun glow bloom
    const bloom = g.createRadialGradient(w * 0.5, h * 0.25, 10, w * 0.5, h * 0.35, h * 0.65);
    bloom.addColorStop(0, 'rgba(255, 250, 224, 0.85)');
    bloom.addColorStop(1, 'rgba(255, 215, 125, 0)');
    g.fillStyle = bloom;
    g.fillRect(0, 0, w, h);

    // Cream/gold window muntins and radiating fanlight spokes
    g.strokeStyle = '#efe5ce';
    g.lineWidth = 7;
    for (const x of [4, 86, 170, 252]) {
      g.beginPath(); g.moveTo(x, x === 4 || x === 252 ? 0 : 128); g.lineTo(x, h); g.stroke();
    }
    for (let y = 128; y < h; y += 76) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    for (let i = 1; i < 6; i++) {
      g.beginPath(); g.moveTo(128, 128); g.lineTo(128 - Math.cos(i * PI / 6) * 180, 128 - Math.sin(i * PI / 6) * 180); g.stroke();
    }
    g.beginPath(); g.arc(128, 128, 64, PI, 0); g.stroke();
  }));

  // Warm golden sunpool cast on the floor by the windows
  T.sunpool = texture(draw(128, 128, g => {
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255, 222, 145, 0.38)');
    gr.addColorStop(.55, 'rgba(255, 205, 115, 0.18)');
    gr.addColorStop(1, 'rgba(255, 205, 115, 0)');
    fill(g, gr, 128, 128);
  }));

  T.shadow = texture(draw(128, 128, g => {
    const gr = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,.62)');
    gr.addColorStop(.6, 'rgba(0,0,0,.35)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    fill(g, gr, 128, 128);
  }));

  const floor = material(T.floor, { shine: .12 }), wall = material(T.wall), walnut = material(T.walnut, { shine: .08 }),
    cream = material(T.cream), gold = material(T.gold, { shine: .65 }), bronze = material(T.bronze, { shine: .45 }),
    darkIron = material(T.darkIron, { shine: .35 }),
    velvet = material(T.velvet), maroon = material(T.maroon, { shine: .1 }), drape = material(T.drape, { glow: .28, blend: true }),
    marble = material(T.marble, { shine: .12 }), frieze = material(T.frieze), coffer = material(T.coffer), medallion = material(T.medallion),
    brass = material(T.gold, { shine: 1, glow: .12 }), crystal = material(T.crystal, { shine: 1.4, glow: .5 }),
    glass = material(T.window, { glow: .82 }), flame = material(solid('#ffe2a0'), { glow: 1 }),
    shadow = material(T.shadow, { blend: true }), sunpool = material(T.sunpool, { blend: true, glow: 1 });
  const frameGold = material(T.frame, { shine: .85 }), oldGold = material(T.oldGold, { shine: .6 }),
    frameWalnut = material(T.walnut, { shine: .25 }), frameBronze = material(T.bronze, { shine: .55 }),
    lightboxGlow = material(solid('#fff3d6'), { glow: 0.95 });

  const WINDOWS = [PI * 1.25, PI * 1.75, PI * .25], DOOR_T = PI * .75;
  const sconceAt = [alongWall(DOOR_T, -2.2), alongWall(DOOR_T, 2.2)];
  for (const wT of WINDOWS) {
    sconceAt.push(alongWall(wT, -2.7), alongWall(wT, 2.7));
  }

  /* ---- 1. Randomly positioned, physically proportioned salon wall frames (35 stamps) ---- */
  const wallStamps = STAMPS.filter(s => (s.displayType || 'wall') === 'wall');
  const hangingStamps = STAMPS.filter(s => s.displayType === 'hanging');

  // Parse real physical dimensions (in mm) from stamp.size (e.g., "44 × 33 mm") so frames reflect true relative proportions
  const parsePhysicalSize = (st, baseScale) => {
    const ratio = st.ratio || 1;
    const m = String(st.size || '').match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i);
    if (m) {
      const mmW = parseFloat(m[1]), mmH = parseFloat(m[2]);
      // Scale physical mm to gallery metres (1 mm -> 0.036 m for wall frames, keeping comfortable viewing size)
      let w = mmW * baseScale;
      let h = mmH * baseScale;
      // Ensure aspect ratio matches the exact cropped scan ratio without distortion
      const geomMean = Math.sqrt(w * h);
      w = geomMean * Math.sqrt(ratio);
      h = geomMean / Math.sqrt(ratio);
      return { w, h };
    }
    const maxDim = 1.45;
    let w = ratio >= 1 ? maxDim : maxDim * ratio;
    let h = ratio >= 1 ? maxDim / ratio : maxDim;
    return { w, h };
  };

  // Helper to check if an angle t is too close to the entrance door or arched windows
  const angleDist = (a, b) => Math.abs(wrap(a - b));
  const isArchitecturalOpening = t => {
    if (angleDist(t, DOOR_T) < 0.23) return true;
    for (const wT of WINDOWS) if (angleDist(t, wT) < 0.27) return true;
    return false;
  };

  // Deterministic pseudo-random helper dedicated to layout so frame placements are natural & reproducible
  let layoutSeed = 19741989;
  const lrnd = (a = 1, b) => {
    layoutSeed = (layoutSeed * 16807) % 2147483647;
    const r = layoutSeed / 2147483647;
    return b === undefined ? r * a : a + r * (b - a);
  };

  /* Even layout: two rows in each wall bay between candles, one equal gap everywhere. */
  const PAD = .4, CANDLE = .23, HMAX = 1.75;
  const openings = [[PI * .25, 2.7], [DOOR_T, 2.2], [PI * 1.25, 2.7], [PI * 1.75, 2.7]];
  const total = wallArcLength();
  const arcTo = t => { let s = 0; const d = t / 720; for (let i = 0; i < 720; i++) { const u = (i + .5) * d; s += d * Math.hypot(A * Math.sin(u), B * Math.cos(u)); } return s; };
  const bays = openings.map(([c, off], i) => {
    const [nc, noff] = openings[(i + 1) % 4];
    const len = (arcTo(nc) - arcTo(c) + total) % total - off - noff - 2 * CANDLE;
    return { start: alongWall(c, off + CANDLE), len };
  });
  const slots = bays.flatMap(b => [{ ...b, row: 1, list: [] }, { ...b, row: -1, list: [] }]);
  const ratio = st => st.ratio || 1;
  const sumR = l => l.reduce((a, s) => a + ratio(s), 0);
  const GAP = (2 * bays.reduce((a, b) => a + b.len, 0) - HMAX * sumR(wallStamps) - PAD * wallStamps.length) / (wallStamps.length + slots.length);
  const heightFor = (s, l) => (s.len - (l.length + 1) * GAP - PAD * l.length) / sumR(l);
  for (const st of [...wallStamps].sort((a, b) => ratio(b) - ratio(a))) {
    let best = slots[0], bh = -Infinity;
    for (const s of slots) { const h = heightFor(s, [...s.list, st]); if (h > bh) { bh = h; best = s; } }
    best.list.push(st);
  }
  // swap or move frames until every row has a near equal frame height
  const cost = () => slots.reduce((a, s) => a + (heightFor(s, s.list) - HMAX) ** 2, 0);
  for (let better = true, c = cost(); better;) {
    better = false;
    for (const a of slots) for (const b of slots) if (a !== b) for (let i = 0; i < a.list.length; i++) for (let j = -1; j < b.list.length; j++) {
      const A0 = [...a.list], B0 = [...b.list], [x] = a.list.splice(i, 1);
      if (j >= 0) a.list.push(b.list.splice(j, 1)[0]);
      b.list.push(x);
      const n = a.list.length ? cost() : Infinity;
      if (n < c - 1e-6) { c = n; better = true; } else { a.list = A0; b.list = B0; }
    }
  }
  const VGAP = Math.min(GAP, 1.3);
  let idx = 0;
  for (const s of slots) {
    s.list.sort((a, b) => a.number - b.number);
    const H = heightFor(s, s.list);
    const gap = (s.len - s.list.reduce((a, st) => a + H * ratio(st) + PAD, 0)) / (s.list.length + 1);
    const y = s.row > 0 ? 4.1 + (HMAX + PAD + VGAP) / 2 : 1.62 + .19 + H / 2;
    let at = gap;
    for (const st of s.list) {
      const w = H * ratio(st), h = H;
      const t = alongWall(s.start, at + (w + PAD) / 2);
      at += w + PAD + gap;
      const p = oval(t), n = inward(t);
      artObjs.push({ art: st, displayType: 'wall', t, n, pos: [p[0] + n[0] * 0.2, y, p[1] + n[2] * 0.2], w, h, fw: w / 2 + .2, fh: h / 2 + .2, frameStyle: idx % 4 });
      if (idx++ % 3 === 0) light([p[0] + n[0] * 2.2, y + 1.8, p[1] + n[2] * 2.2], [1, .86, .62], .55, 6.2, norm([-n[0] * 2, -1.8, -n[2] * 2]), .55);
    }
  }

  /* ---- 2. Suspended overhead hanging stamps (15 stamps, William H. Gross Stamp Gallery inspired) ---- */
  hangingStamps.forEach((st, idx) => {
    let { w, h } = parsePhysicalSize(st, 0.036);
    const big = Math.max(w, h), k = clamp(big, .85, 1.72) / big;
    w *= k; h *= k;
    // one evenly spaced ring at one height, so hanging frames never touch
    const [hx, hz] = oval((idx + .5) / hangingStamps.length * TAU, .5), hy = 6.9;

    // Orient hanging lightbox slightly tilted downward toward the walkway so visitors can admire & click it easily
    const toCenter = norm([-hx, 0, -hz]);
    const yawJitter = lrnd(-0.45, 0.45);
    const cosY = Math.cos(yawJitter), sinY = Math.sin(yawJitter);
    const horizDir = [
      toCenter[0] * cosY - toCenter[2] * sinY,
      0,
      toCenter[0] * sinY + toCenter[2] * cosY
    ];
    const tiltDown = -0.34; // angled slightly toward the viewer below
    const frontNormal = norm([horizDir[0], tiltDown, horizDir[2]]);

    const o = {
      art: st,
      displayType: 'hanging',
      t: Math.atan2(hz / B, hx / A),
      n: frontNormal,
      pos: [hx, hy, hz],
      w,
      h,
      fw: w / 2 + 0.14,
      fh: h / 2 + 0.14
    };
    artObjs.push(o);
    light([hx, hy - 0.6, hz], [1, .92, .76], .42, 5.5);
  });

  // Sort artObjs back into stamp number order (1..50) for directory, tour, and prev/next navigation
  artObjs.sort((a, b) => a.art.number - b.art.number);

  for (const t of sconceAt) { const p = oval(t), n = inward(t); light([p[0] + n[0] * .6, 3.7, p[1] + n[2] * .6], [1, .76, .46], .5, 4.6); }
  for (const t of WINDOWS) { const p = oval(t), n = inward(t); light([p[0] + n[0] * 2.2, 4.6, p[1] + n[2] * 2.2], [1, .92, .74], .5, 8); }
  light([0, 6.3, 0], [1, .86, .62], .8, 20);
  light([0, 9.2, 0], [1, .84, .56], .5, 10);
  for (let i = 0; i < 4; i++) { const p = oval(i * PI / 2 + PI / 4, .55); light([p[0], 6, p[1]], [1, .86, .64], .25, 12); }

  /* ---- floor ---- */
  const SEG = 192, RINGS = 38;
  for (let i = 0; i < SEG; i++) {
    const t = i / SEG * TAU, u = (i + 1) / SEG * TAU;
    for (let j = 0; j < RINGS; j++) {
      const P = (a, k) => { const p = oval(a, k / RINGS); return [p[0], 0, p[1]]; };
      const uv = p => [p[0] / 3, p[2] / 3], a = P(t, j), b = P(u, j), c = P(u, j + 1), d = P(t, j + 1), up = [0, 1, 0];
      tri(floor, a, c, d, uv(a), uv(c), uv(d), up, up, up); if (j) tri(floor, a, b, c, uv(a), uv(b), uv(c), up, up, up);
    }
  }

  /* ---- walls ---- */
  const onWall = (a, y, out) => { const p = oval(a), n = inward(a); return [p[0] + n[0] * out, y, p[1] + n[2] * out]; };
  const strip = (m, t0, t1, y0, y1, out, o = {}) => {
    const n = o.seg || Math.max(1, Math.round((t1 - t0) / TAU * SEG)), nv = o.nv || 1;
    for (let i = 0; i < n; i++) {
      const t = lerp(t0, t1, i / n), u = lerp(t0, t1, (i + 1) / n), nn = inward((t + u) / 2), su = o.su || 1, sv = o.sv || 1;
      quad(m, onWall(t, y0, out), onWall(u, y0, out), onWall(u, y1, out), onWall(t, y1, out), { n: nn, nv, uv: [i * su, o.v0 ?? y0 * sv, (i + 1) * su, o.v1 ?? y1 * sv], lit: o.lit });
      if (out > .02 && !o.flat) {
        quad(m, onWall(t, y1, out), onWall(u, y1, out), onWall(u, y1, 0), onWall(t, y1, 0), { n: [0, 1, 0], lit: o.lit });
        quad(m, onWall(t, y0, 0), onWall(u, y0, 0), onWall(u, y0, out), onWall(t, y0, out), { n: [0, -1, 0], lit: o.lit });
      }
    }
  };
  const moulding = (t0, t1, y0, y1, w = .07, out = .05) => {
    strip(cream, t0, t1, y0, y0 + w, out, { seg: 12 }); strip(cream, t0, t1, y1 - w, y1, out, { seg: 12 });
    for (const [a, b] of [[t0, alongWall(t0, w)], [alongWall(t1, -w), t1]]) strip(cream, a, b, y0 + w, y1 - w, out, { seg: 1, nv: 8 });
    strip(gold, alongWall(t0, .14), alongWall(t1, -.14), y0 + .14, y0 + .17, .03, { seg: 12, flat: true });
    strip(gold, alongWall(t0, .14), alongWall(t1, -.14), y1 - .17, y1 - .14, .03, { seg: 12, flat: true });
  };
  const whole = (m, y0, y1, out, o = {}) => strip(m, 0, TAU, y0, y1, out, { seg: SEG, ...o });
  whole(wall, 1.5, 8.6, 0, { nv: 30, su: 40 / SEG, sv: .48 });
  const sagePanelMat = material(T.sagePanel);
  whole(sagePanelMat, 0, 1.34, .05, { nv: 5, su: 72 / SEG, sv: .6 });
  whole(walnut, 0, .16, .12); whole(cream, 1.26, 1.36, .12); whole(gold, 1.36, 1.41, .11); whole(cream, 1.41, 1.56, .14);
  for (let i = 0; i < 56; i++) {
    const t = i / 56 * TAU, t0 = alongWall(t, .16), t1 = alongWall((i + 1) / 56 * TAU, -.16);
    strip(cream, t0, t1, .3, .37, .1, { seg: 3 }); strip(cream, t0, t1, 1.08, 1.15, .1, { seg: 3 });
    strip(cream, t0, alongWall(t0, .07), .37, 1.08, .1, { seg: 1, nv: 3 }); strip(cream, alongWall(t1, -.07), t1, .37, 1.08, .1, { seg: 1, nv: 3 });
  }
  // Clean upper wall band (y = 6.58 to 8.6): keep smooth botanical wall surface below cornice/frieze crown
  whole(gold, 8.6, 8.68, .14); whole(frieze, 8.68, 9.38, .1, { su: 56 / SEG, v0: 1, v1: 0 }); whole(gold, 9.38, 9.46, .16);
  whole(cream, 9.46, 9.62, .24);
  for (let i = 0; i < 220; i++) { const t = i / 220 * TAU, p = oval(t), P = frameAt([p[0], 0, p[1]], inward(t)); box(cream, P, -.09, .09, 9.62, 9.78, .2, .38); }
  whole(cream, 9.62, 9.78, .2); whole(gold, 9.78, 9.84, .42); whole(cream, 9.84, 9.94, .46); whole(cream, 9.94, H, .54);

  /* ---- ceiling: shallow dome + overhead rigging grid for suspended stamps ---- */
  const domeY = k => H + 2.2 * (1 - k * k);
  const C = (a, k, drop = 0) => { const p = oval(a, k); return [p[0], domeY(k) - drop, p[1]]; };
  const down = [0, -1, 0];
  const ring = (m, k0, k1, o = {}) => {
    const n = o.seg || SEG, rows = o.rows || 1, per = o.panels ? n / o.panels : 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) {
      const t = i / n * TAU, u = (i + 1) / n * TAU, a = lerp(k0, k1, j / rows), b = lerp(k0, k1, (j + 1) / rows), drop = o.drop || 0;
      const uv = per ? [(i % per) / per, j / rows, (i % per + 1) / per, (j + 1) / rows] : [i * 40 / n, j, (i + 1) * 40 / n, j + 1];
      quad(m, C(t, a, drop), C(u, a, drop), C(u, b, drop), C(t, b, drop), { n: down, uv });
    }
  };
  const rib = (m, k, width, drop) => {
    ring(m, k + width, k - width, { drop });
    for (let i = 0; i < SEG; i++) { const t = i / SEG * TAU, u = (i + 1) / SEG * TAU; for (const e of [k + width, k - width]) quad(m, C(t, e, drop), C(u, e, drop), C(u, e), C(t, e)); }
  };
  ring(cream, 1, .9, { rows: 2 }); rib(gold, .955, .004, .05); rib(cream, .9, .012, .16); rib(gold, .878, .004, .09);
  ring(coffer, .872, .655, { panels: 24, rows: 3 });
  rib(cream, .64, .014, .2); rib(gold, .616, .005, .12); rib(gold, .662, .004, .08);
  ring(coffer, .608, .408, { panels: 16, rows: 3 });
  rib(cream, .39, .016, .22); rib(gold, .362, .006, .14); rib(gold, .416, .004, .08);
  for (const [panels, k0, k1] of [[24, .872, .655], [16, .608, .408]]) for (let i = 0; i < panels; i++) {
    const t = i / panels * TAU, d = .007 / k0 * 1.4;
    for (let j = 0; j < 3; j++) { const a = lerp(k0, k1, j / 3), b = lerp(k0, k1, (j + 1) / 3); quad(cream, C(t - d, a, .1), C(t + d, a, .1), C(t + d, b, .1), C(t - d, b, .1), { n: down }); for (const s of [-d, d]) quad(gold, C(t + s, a, .1), C(t + s, b, .1), C(t + s, b), C(t + s, a)); }
    const q = C(t, k0 - .006, .12); ball(gold, q[0], q[1], q[2], .12, 8, 1, .5, 1);
  }
  for (let i = 0; i < SEG; i++) for (let j = 0; j < 4; j++) {
    const t = i / SEG * TAU, u = (i + 1) / SEG * TAU, a = .356 * (1 - j / 4), b = .356 * (1 - (j + 1) / 4);
    const uv = (s, k) => [.5 + Math.cos(s) * k / .356 * .5, .5 + Math.sin(s) * k / .356 * .5];
    tri(medallion, C(t, a, .03), C(u, a, .03), C(u, b, .03), uv(t, a), uv(u, a), uv(u, b), down, down, down, [.9, .88, .8]);
    if (b) tri(medallion, C(t, a, .03), C(u, b, .03), C(t, b, .03), uv(t, a), uv(u, b), uv(t, b), down, down, down, [.9, .88, .8]);
  }

  // Hanging stamps are suspended on gold cords straight from the ceiling (see makeHangingStamp)
  const ceilY = (x, z) => domeY(Math.hypot(x / A, z / B));

  /* ---- tall arched windows with curtains ---- */
  for (const t of WINDOWS) {
    const p = oval(t), P = frameAt([p[0], 0, p[1]], inward(t));
    const R = 1.25, spring = 5.3, sill = 1.56, top = x => spring + Math.sqrt(Math.max(0, R * R - x * x));
    for (let i = 0; i < 24; i++) {
      const a = -R + i * R / 12, b = a + R / 12, V = y => 1 - (y - sill) / (spring + R - sill);
      const c = [P(a, sill, .14), P(b, sill, .14), P(b, top(b), .14), P(a, top(a), .14)], uv = [[(a + R) / (2 * R), 1 - V(sill)], [(b + R) / (2 * R), 1 - V(sill)], [(b + R) / (2 * R), 1 - V(top(b))], [(a + R) / (2 * R), 1 - V(top(a))]].map(([u, v]) => [u, 1 - v]);
      const n = inward(t);
      tri(glass, c[0], c[1], c[2], uv[0], uv[1], uv[2], n, n, n); tri(glass, c[0], c[2], c[3], uv[0], uv[2], uv[3], n, n, n);
    }
    for (let i = 0; i < 24; i++) {
      const q = (k, r) => { const a = PI - k / 24 * PI; return P(Math.cos(a) * r, spring + Math.sin(a) * r, .2); };
      quad(cream, q(i, R + .2), q(i + 1, R + .2), q(i + 1, R), q(i, R)); quad(gold, q(i, R + .25), q(i + 1, R + .25), q(i + 1, R + .2), q(i, R + .2));
    }
    box(cream, P, -R - .2, -R, sill, spring, .1, .21); box(cream, P, R, R + .2, sill, spring, .1, .21); box(cream, P, -R - .35, R + .35, sill - .12, sill + .04, .08, .36);
    // Warm golden light ray glow streaming past the window
    glowAt(P(0, 3.8, 1.35)[0], P(0, 3.8, 1.35)[1], P(0, 3.8, 1.35)[2], 3.4, 1.0, 0.84, 0.42, 0.28);
    // Scalloped header & dark-bronze tie-top rosettes along the top rod (inspired by Photo 1)
    for (let rIdx = -2; rIdx <= 2; rIdx++) {
      const rx = rIdx * 0.95;
      const ry = 7.12 + 0.08 * Math.cos(rIdx * 0.9);
      const rq = P(rx, ry, .45);
      ball(bronze, rq[0], rq[1], rq[2], 0.095, 10, 1.15, 0.85, 0.65);
    }
    for (const s of [-1, 1]) {
      // Gathered lacy curtain body with ruffled wave modulation & mid-height tie-back
      const fold = (k, y) => {
        const tie = 1 - .56 * Math.exp(-((y - 2.75) ** 2) * .9);
        const ruffle = 0.065 * Math.sin(k * 2.4 + y * 3.1);
        return P(s * (2.08 - k * .088 * tie) + ruffle, y, .42 + (k % 2) * .12);
      };
      for (let k = 0; k < 10; k++) for (let j = 0; j < 22; j++) {
        const y = .04 + j * .315, Y = y + .315, a = s < 0 ? k : k + 1, b = s < 0 ? k + 1 : k;
        quad(drape, fold(a, y), fold(b, y), fold(b, Y), fold(a, Y), { lit: [1.08, 0.96, 0.72] });
      }
      // Delicate ribbon tie-back gathering the lace curtain
      box(gold, P, s * 1.62 - .22, s * 1.62 + .22, 2.70, 2.82, .38, .58);
    }
    box(gold, P, -2.25, 2.25, 7.06, 7.13, .4, .48);
    for (const s of [-2.3, 2.3]) { const q = P(s, 7.1, .44); ball(gold, q[0], q[1], q[2], .1, 10); }
    for (let k = 0; k < 28; k++) {
      const a = -2.2 + k * 4.4 / 28, b = a + 4.4 / 28, hem = x => 6.66 - .24 * Math.abs(Math.sin((x + 2.2) / 4.4 * PI * 4)), z = x => .5 + .05 * Math.sin(x * 19);
      quad(drape, P(a, hem(a), z(a)), P(b, hem(b), z(b)), P(b, 7.08, .46), P(a, 7.08, .46));
      quad(gold, P(a, hem(a) - .035, z(a)), P(b, hem(b) - .035, z(b)), P(b, hem(b), z(b)), P(a, hem(a), z(a)));
    }
    quad(sunpool, P(-2.4, .014, 5.6), P(2.4, .014, 5.6), P(2.4, .014, .2), P(-2.4, .014, .2), { lit: [1, 1, 1] });
  }

  /* ---- build all 50 stamps (35 brass-bronze wall frames + 15 suspended hanging displays) ---- */
  const brassBronzeMat = material(T.frame, { shine: .88 });
  const brassBronzeGroove = material(T.oldGold, { shine: .65 });
  for (const o of artObjs) {
    if (o.displayType === 'hanging') {
      makeHangingStamp(o, { bronze: brassBronzeMat, lightboxGlow, cord: material(T.gold, { shine: .9 }), ceilY });
    } else {
      makeWallStamp(o, {
        gold: brassBronzeMat,
        groove: brassBronzeGroove,
        bronze: brassBronzeMat,
        shadow,
        walnut
      });
    }
  }

  /* ---- subtle directional gallery plaques (no thematic categories) ---- */
  for (const [ang, title, subText] of [
    [PI, 'THE WORLD IN STAMPS', 'An International Collection · c. 1930s–1980s'],
    [0, 'REGIONAL COLLECTIONS', 'Gulf · South Asia · Europe · Beyond']
  ]) {
    const p = oval(ang), P = frameAt([p[0], 0, p[1]], inward(ang));
    const m = material(texture(signCanvas(title, subText)), { glow: .3 });
    box(gold, P, -1.5, 1.5, 7.15, 7.95, .08, .2);
    quad(m, P(-1.43, 7.19, .21), P(1.43, 7.19, .21), P(1.43, 7.91, .21), P(-1.43, 7.91, .21), { lit: [1.05, .97, .82] });
  }

  /* ---- entrance doorway with maroon velvet curtains ---- */
  {
    const p = oval(DOOR_T), P = frameAt([p[0], 0, p[1]], inward(DOOR_T));
    quad(material(solid('#100a07'), { glow: 1 }), P(-1.3, 0, .16), P(1.3, 0, .16), P(1.3, 4.3, .16), P(-1.3, 4.3, .16));
    box(walnut, P, -1.55, -1.3, 0, 4.4, .1, .34); box(walnut, P, 1.3, 1.55, 0, 4.4, .1, .34); box(cream, P, -1.65, 1.65, 4.3, 4.6, .1, .36);
    box(gold, P, -1.72, 1.72, 4.6, 4.7, .1, .42);
    for (const s of [-1, 1]) {
      const fold = (k, y) => { const tie = 1 - .55 * Math.exp(-((y - 1.45) ** 2) * 1.6); return P(s * (1.27 - k * .088 * tie), y, .3 + (k % 2) * .09); };
      for (let k = 0; k < 9; k++) for (let j = 0; j < 15; j++) {
        const y = j * .29, Y = y + .29, a = s < 0 ? k : k + 1, b = s < 0 ? k + 1 : k;
        quad(velvet, fold(a, y), fold(b, y), fold(b, Y), fold(a, Y));
      }
      box(gold, P, s * .82 - .14, s * .82 + .14, 1.4, 1.5, .3, .45);
    }
    const m = material(texture(signCanvas('Stamp Museum', 'exit · thank you for visiting')), { glow: .35 });
    box(gold, P, -1.6, 1.6, 4.86, 5.76, .05, .18);
    quad(m, P(-1.54, 4.91, .2), P(1.54, 4.91, .2), P(1.54, 5.71, .2), P(-1.54, 5.71, .2), { lit: [1.05, .97, .82] });
  }

  /* ---- wall sconces ---- */
  for (const t of sconceAt) {
    const p = oval(t), n = inward(t), P = frameAt([p[0], 0, p[1]], n);
    box(gold, P, -.08, .08, 3.0, 3.55, .04, .1); box(gold, P, -.02, .02, 3.12, 3.17, .1, .34);
    for (const s of [-.19, .19]) {
      box(gold, P, Math.min(0, s), Math.max(0, s), 3.12, 3.15, .31, .34);
      const q = P(s, 3.17, .33); lathe(gold, q[0], q[1], q[2], [[0, 0], [.08, .05], [.04, .08]], 8);
      lathe(cream, q[0], q[1], q[2], [[.025, .08], [.025, .3]], 8); ball(flame, q[0], q[1] + .36, q[2], .035, 8, 1, 1.8, 1);
      glowAt(q[0], q[1] + .37, q[2], .8, 1, .68, .3, .4);
    }
  }

  /* ---- centre: dais & museum plaques ---- */
  lathe(marble, 0, 0, 0, [[1.75, 0], [1.75, .16], [1.45, .18], [1.45, .3], [0, .3]], 48);
  lathe(walnut, 0, .3, 0, [[.82, 0], [.82, .08], [.66, .16], [.66, .86], [.8, .96], [.8, 1.04], [0, 1.04]], 32);
  lathe(gold, 0, .3, 0, [[.83, .02], [.86, .05], [.83, .08]], 32); lathe(gold, 0, .3, 0, [[.8, .97], [.84, 1.0], [.8, 1.03]], 32);
  lathe(bronze, 0, 1.34, 0, [[0, 0], [.3, 0], [.07, .1], [.05, .42], [0, .42]], 20);
  circles.push([0, 0, 1.75]); floorShadow(shadow, 0, 0, 2.6, 2.6);
  const nameMat = material(texture(signCanvas('The World in Stamps', 'International Collection · c. 1930s–1980s', 1024, 360)), { glow: .4 });
  for (const a of [.75, -.25, .25, -.75].map(k => k * PI)) {
    const n = [Math.sin(a), 0, Math.cos(a)], P = frameAt([0, 0, 0], n);
    box(gold, P, -.55, .55, .55, 1.0, .66, .715);
    quad(nameMat, P(-.53, .59, .72), P(.53, .59, .72), P(.53, .96, .72), P(-.53, .96, .72), { lit: [1, .92, .78] });
  }

  /* ---- four maroon velvet benches ---- */
  const tube = (m, pts, r, seg = 6) => {
    const rings = pts.map((p, i) => {
      const d = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
      const a = norm(cross(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), b = cross(d, a), rr = Array.isArray(r) ? lerp(r[0], r[1], i / (pts.length - 1)) : r;
      return Array.from({ length: seg + 1 }, (_, k) => { const q = k / seg * TAU, c = Math.cos(q), s = Math.sin(q), n = [a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s]; return [[p[0] + n[0] * rr, p[1] + n[1] * rr, p[2] + n[2] * rr], n]; });
    });
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < seg; k++) {
      const [a, na] = rings[i][k], [b, nb] = rings[i][k + 1], [c, nc] = rings[i + 1][k + 1], [d, nd] = rings[i + 1][k];
      tri(m, a, b, c, [0, 0], [1, 0], [1, 1], na, nb, nc); tri(m, a, c, d, [0, 0], [1, 1], [0, 1], na, nc, nd);
    }
  };
  for (const [x, z, f] of [[4.9, 0, [1, 0, 0]], [-4.9, 0, [-1, 0, 0]], [0, 4.1, [0, 0, 1]], [0, -4.1, [0, 0, -1]]]) {
    const P = frameAt([x, 0, z], f);
    const top = (u, v) => .46 + .17 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 8)), .5) * Math.pow(Math.max(0, 1 - v ** 4), .5);
    const pt = (i, j) => { const u = i / 12 - 1, v = j / 5 - 1; return P(u * 1.06, top(u, v), v * .34); };
    for (let i = 0; i < 24; i++) for (let j = 0; j < 10; j++) quad(maroon, pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j), pt(i, j), { uv: [i / 12, j / 5, (i + 1) / 12, (j + 1) / 5] });
    for (let k = -3; k <= 3; k++) for (const v of [-.35, .35]) { const q = P(k * .27 + (v > 0 ? .06 : -.06), top(k * .27 / 1.06, v) + .004, v * .34); ball(gold, q[0], q[1], q[2], .018, 6); }
    box(walnut, P, -1.08, 1.08, .34, .46, -.35, .35); box(gold, P, -1.09, 1.09, .385, .405, -.36, .36);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const X = sx * .96, Z = sz * .27;
      tube(walnut, [P(X, .38, Z), P(X + sx * .08, .29, Z + sz * .05), P(X + sx * .05, .18, Z + sz * .02), P(X - sx * .01, .08, Z - sz * .01), P(X + sx * .06, .02, Z + sz * .03)], [.075, .032]);
      const q = P(X + sx * .06, .025, Z + sz * .03); ball(gold, q[0], q[1], q[2], .04, 8, 1, .7, 1);
    }
    const side = Math.abs(f[0]) > 0;
    rects.push([x, z, side ? .37 : 1.1, side ? 1.1 : .37]); floorShadow(shadow, x, z, side ? .8 : 1.55, side ? 1.55 : .8);
  }

  /* ---- the chandelier ---- */
  const drop = (x, y, z, r, len) => {
    const mid = y - len * .62, tip = [x, y, z], end = [x, y - len, z], q = [[x + r, mid, z], [x, mid, z + r], [x - r, mid, z], [x, mid, z - r]];
    for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; tri(crystal, tip, b, a, [.5, 0], [1, .6], [0, .6]); tri(crystal, end, a, b, [.5, 1], [0, .6], [1, .6]); }
  };
  const swag = (a, b, sag, n, r) => { for (let i = 1; i < n; i++) { const k = i / n, p = [lerp(a[0], b[0], k), lerp(a[1], b[1], k) - sag * 4 * k * (1 - k), lerp(a[2], b[2], k)]; drop(p[0], p[1] + r, p[2], r, r * 2); } };
  const domeTop = domeY(0);
  for (let y = 9.0; y < domeTop - .1; y += .2) { const k = Math.round(y * 5) % 2; box(brass, frameAt([0, 0, 0], k ? [0, 0, 1] : [1, 0, 0]), -.075, .075, y, y + .16, -.02, .02); }
  lathe(brass, 0, domeTop - .28, 0, [[0, 0], [.14, .04], [.42, .2], [.5, .28], [0, .28]], 24);
  lathe(brass, 0, 6.2, 0, [[0, 0], [.1, .04], [.36, .26], [.3, .42], [.1, .54], [.08, .9], [.2, 1.08], [.09, 1.3], [.07, 1.9], [.24, 2.1], [.07, 2.3], [.05, 2.8], [0, 2.84]], 20);
  lathe(crystal, 0, 8.55, 0, [[.06, 0], [.22, .12], [.06, .26]], 8);
  const tiers = [{ n: 12, r: 1.75, hub: 6.5, end: 6.75 }, { n: 8, r: 1.05, hub: 7.45, end: 7.85 }];
  for (const tier of tiers) {
    const tips = [];
    for (let i = 0; i < tier.n; i++) {
      const a = (i + (tier.n === 8 ? .5 : 0)) / tier.n * TAU, at = (r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
      const p0 = [.12, tier.hub], p1 = [tier.r * .45, tier.hub - .75], p2 = [tier.r * .95, tier.hub - .5], p3 = [tier.r, tier.end];
      const bez = k => [0, 1].map(j => (1 - k) ** 3 * p0[j] + 3 * (1 - k) ** 2 * k * p1[j] + 3 * (1 - k) * k * k * p2[j] + k ** 3 * p3[j]);
      tube(brass, Array.from({ length: 13 }, (_, s) => at(...bez(s / 12))), .028);
      const curl = Array.from({ length: 9 }, (_, s) => { const q = s / 8 * PI * 1.5; return at(tier.r * .34 + Math.cos(q) * .14 * (1 - s / 14), tier.hub - .26 + Math.sin(q) * .14); });
      tube(brass, curl, .016);
      const e = at(tier.r, tier.end); tips.push(e);
      lathe(brass, e[0], e[1], e[2], [[0, -.04], [.05, 0], [.14, .07], [.13, .09], [.03, .09]], 10);
      lathe(cream, e[0], e[1] + .08, e[2], [[.028, 0], [.028, .26], [0, .27]], 8);
      ball(flame, e[0], e[1] + .42, e[2], .04, 8, 1, 1.9, 1);
      glowAt(e[0], e[1] + .43, e[2], .62, 1, .76, .38, .5);
      for (let k = 0; k < 4; k++) { const q = k / 4 * TAU + a; drop(e[0] + Math.cos(q) * .11, e[1] + .05, e[2] + Math.sin(q) * .11, .028, .2); }
      drop(e[0], e[1] - .06, e[2], .055, .34);
      swag(at(.14, tier.hub + 1.05), e, .28, 11, .034);
    }
    for (let i = 0; i < tips.length; i++) { const a = tips[i], b = tips[(i + 1) % tips.length]; swag(a, b, .34, 9, .035); drop((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - .34, (a[2] + b[2]) / 2, .05, .3); }
  }
  for (let ringNo = 0; ringNo < 3; ringNo++) { const n = 14 - ringNo * 4, r = .46 - ringNo * .15, y = 6.28 - ringNo * .2; for (let i = 0; i < n; i++) { const a = i / n * TAU; drop(Math.cos(a) * r, y, Math.sin(a) * r, .045, .3); } }
  ball(crystal, 0, 5.62, 0, .15, 12); drop(0, 5.48, 0, .08, .34);
  glowAt(0, 6.9, 0, 4.6, 1, .8, .46, .22);
  for (let i = 0; i < 18; i++) { const a = rnd(TAU), r = rnd(.2, 1.7); glowAt(Math.cos(a) * r, rnd(6.0, 7.6), Math.sin(a) * r, .22, 1, .94, .8, .7); }
  floorShadow(sunpool, 0, 0, 7, 7);

  /* ---- centrepiece: armillary sphere & archival motes ---- */
  const torus = (m, R, r, tilt) => {
    const P = (i, j) => { const a = i / 48 * TAU, b = j / 8 * TAU, q = R + Math.cos(b) * r, x = Math.cos(a) * q, y = Math.sin(a) * q, z = Math.sin(b) * r; return [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)]; };
    for (let i = 0; i < 48; i++) for (let j = 0; j < 8; j++) quad(m, P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), { lit: [.95, .8, .58] });
  };
  dynArm = material(T.gold, { shine: .9 }); dynArm.dyn = true;
  torus(dynArm, .52, .022, 0); torus(dynArm, .46, .018, PI / 2); torus(dynArm, .4, .016, .7); ball(dynArm, 0, 0, 0, .13, 18);
  dynFly = material(texture(draw(128, 128, g => {
    g.fillStyle = '#e8c474'; for (const [x, y, rx, ry, r] of [[96, 46, 30, 22, -.5], [86, 88, 19, 16, .5], [32, 46, 30, 22, .5], [42, 88, 19, 16, -.5]]) { g.beginPath(); g.ellipse(x, y, rx, ry, r, 0, TAU); g.fill(); }
    g.fillStyle = '#4a2f16'; g.fillRect(61, 36, 6, 64);
  })), { glow: .75, blend: true }); dynFly.dyn = true;
  quad(dynFly, [-.11, 0, .09], [0, 0, .09], [0, 0, -.09], [-.11, 0, -.09], { uv: [0, 0, .5, 1], lit: [1, .9, .7] });
  quad(dynFly, [0, 0, .09], [.11, 0, .09], [.11, 0, -.09], [0, 0, -.09], { uv: [.5, 0, 1, 1], lit: [1, .9, .7] });
  glowAt(0, 2.1, 0, 2.2, 1, .76, .4, .14);

  for (let i = 0; i < (TOUCH ? 120 : 220); i++) { const p = oval(rnd(TAU), Math.sqrt(rnd()) * .9); motes.push(p[0], rnd(.4, 8), p[1], 1, .9, .66, rnd(.18, .5), rnd(.018, .035)); }

  for (const m of mats) upload(m);
}

function floorShadow(m, x, z, rx, rz) { quad(m, [x - rx, .012, z + rz], [x + rx, .012, z + rz], [x + rx, .012, z - rz], [x - rx, .012, z - rz], { lit: [1, 1, 1] }); }

/* ---- Wall-mounted salon stamp frame ---- */
/* ---- Basic photo edit for the stamps shown in the gallery (display copy only; the close-up viewer keeps the untouched scan) ----
   brightness -10%, contrast +10%, saturation +12%, plus a soft "clarity" (local contrast) boost. Pure pixel maths so it works in every browser. */
const STAMP_EDIT = { brightness: 0.90, contrast: 1.10, saturation: 1.12, clarity: 0.35 };
function enhanceStamp(g, cw, ch, src) {
  g.drawImage(src, 0, 0, cw, ch);
  try {
    const E = STAMP_EDIT, f = 8, sw = Math.max(2, Math.round(cw / f)), sh = Math.max(2, Math.round(ch / f));
    const lo = document.createElement('canvas'); lo.width = sw; lo.height = sh;
    const lg = lo.getContext('2d'); lg.imageSmoothingEnabled = true; lg.imageSmoothingQuality = 'high'; lg.drawImage(g.canvas, 0, 0, sw, sh);
    const bl = document.createElement('canvas'); bl.width = cw; bl.height = ch;
    const bg = bl.getContext('2d'); bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = 'high'; bg.drawImage(lo, 0, 0, cw, ch);
    const A = g.getImageData(0, 0, cw, ch), a = A.data, b = bg.getImageData(0, 0, cw, ch).data;
    for (let i = 0; i < a.length; i += 4) {
      let r = a[i], gr = a[i + 1], bu = a[i + 2];
      r += E.clarity * (r - b[i]); gr += E.clarity * (gr - b[i + 1]); bu += E.clarity * (bu - b[i + 2]);
      r *= E.brightness; gr *= E.brightness; bu *= E.brightness;
      r = (r - 128) * E.contrast + 128; gr = (gr - 128) * E.contrast + 128; bu = (bu - 128) * E.contrast + 128;
      const l = .299 * r + .587 * gr + .114 * bu;
      r = l + (r - l) * E.saturation; gr = l + (gr - l) * E.saturation; bu = l + (bu - l) * E.saturation;
      a[i] = r < 0 ? 0 : r > 255 ? 255 : r; a[i + 1] = gr < 0 ? 0 : gr > 255 ? 255 : gr; a[i + 2] = bu < 0 ? 0 : bu > 255 ? 255 : bu;
    }
    g.putImageData(A, 0, 0);
  } catch (e) { /* if the browser blocks pixel access, the unedited stamp is shown */ }
}

function makeWallStamp(o, mm) {
  const { n, pos, w, h } = o;
  const src = o.source;
  const P = frameAt(pos, n);
  const scale = Math.min(1, 1024 / Math.max(src.width, src.height));
  const small = draw(Math.max(2, Math.round(src.width * scale)), Math.max(2, Math.round(src.height * scale)), (g, cw, ch) => enhanceStamp(g, cw, ch, src));
  const m = material(texture(small), { glow: 0.08 });
  const rows = 6;
  for (let j = 0; j < rows; j++) {
    const y = -h / 2 + h * j / rows, Y = y + h / rows, a = .92 + .16 * (j / rows), b = .92 + .16 * ((j + 1) / rows);
    const v = 1 - (j + 1) / rows, V = 1 - j / rows;
    const up = [n[0], 0, n[2]], p0 = P(-w / 2, y, .03), p1 = P(w / 2, y, .03), p2 = P(w / 2, Y, .03), p3 = P(-w / 2, Y, .03), la = [a * 1.04, a, a * .94], lb = [b * 1.04, b, b * .94];
    vert(m, p0, up, [0, V], la); vert(m, p1, up, [1, V], la); vert(m, p2, up, [1, v], lb);
    vert(m, p0, up, [0, V], la); vert(m, p2, up, [1, v], lb); vert(m, p3, up, [0, v], lb);
  }
  // Ornate salon moulding
  const prof = [[0, .03], [.02, .07], [.05, .05], [.1, .12], [.15, .13], [.19, .08], [.19, -.14]];
  const corner = (k, i) => { const [e, z] = prof[i]; const x = w / 2 + e, y = h / 2 + e; return P(...[[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]][k % 4]); };
  for (let k = 0; k < 4; k++) for (let i = 0; i < prof.length - 1; i++) {
    const mat = i === 2 ? mm.groove : mm.gold;
    quad(mat, corner(k, i + 1), corner(k + 1, i + 1), corner(k + 1, i), corner(k, i), { nu: 4, uv: [0, i / 6, 2, (i + 1) / 6] });
  }
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const q = P(x * (w / 2 + .11), y * (h / 2 + .11), .12);
    ball(mm.gold, q[0], q[1], q[2], .055, 8);
  }
  // Subtle museum brass plaque below frame
  box(mm.bronze, P, -Math.min(0.32, w * 0.35), Math.min(0.32, w * 0.35), -h / 2 - 0.16, -h / 2 - 0.09, 0.02, 0.06);
  // Soft wall shadow behind frame
  quad(mm.shadow, P(-o.fw - .21, -o.fh - .29, -.135), P(o.fw + .21, -o.fh - .29, -.135), P(o.fw + .21, o.fh + .10, -.135), P(-o.fw - .21, o.fh + .10, -.135), { lit: [1.15, 1.15, 1.15] });

  o.hit = [
    { c: pos, n, r: [n[2], 0, -n[0]], u: [0, 1, 0], hw: o.fw, hh: o.fh }
  ];
}

/* ---- Overhead suspended backlit stamp display (William H. Gross Stamp Gallery style) ---- */
function makeHangingStamp(o, mm, rigY) {
  const { n, pos, w, h } = o;
  const src = o.source;
  const { P, r, u, fwd } = frame3D(pos, n, [0, 1, 0]);
  const scale = Math.min(1, 1024 / Math.max(src.width, src.height));
  const small = draw(Math.max(2, Math.round(src.width * scale)), Math.max(2, Math.round(src.height * scale)), (g, cw, ch) => enhanceStamp(g, cw, ch, src));

  // Every part of a hanging stamp lives in its own moving materials so the whole piece can sway from the ceiling
  o.dynMats = [];
  const dyn = (tex, opt) => { const x = material(tex, opt); x.dyn = true; o.dynMats.push(x); return x; };
  // Backlit exhibition glow so hanging stamps illuminate like illuminated philatelic panels
  const m = dyn(texture(small), { glow: 0.5 });
  const bronze = dyn(mm.bronze.tex, { shine: mm.bronze.shine });
  const glowMat = dyn(mm.lightboxGlow.tex, { glow: mm.lightboxGlow.glow });
  const cord = dyn(mm.cord.tex, { shine: mm.cord.shine });

  const hw = w / 2, hh = h / 2, depth = 0.07;
  // Front & back stamp faces so it's readable from any angle in the museum
  quad(m, P(-hw, -hh, depth), P(hw, -hh, depth), P(hw, hh, depth), P(-hw, hh, depth), { n: fwd, lit: [1.05, 1.02, 0.96] });
  quad(m, P(hw, -hh, -depth), P(-hw, -hh, -depth), P(-hw, hh, -depth), P(hw, hh, -depth), { n: [-fwd[0], -fwd[1], -fwd[2]], lit: [1.05, 1.02, 0.96] });

  // Sleek dark-bronze & illuminated lightbox bezel around the hanging stamp
  const rim = 0.08;
  box(bronze, P, -hw - rim, hw + rim, hh, hh + rim, -depth - 0.015, depth + 0.015);
  box(bronze, P, -hw - rim, hw + rim, -hh - rim, -hh, -depth - 0.015, depth + 0.015);
  box(bronze, P, -hw - rim, -hw, -hh, hh, -depth - 0.015, depth + 0.015);
  box(bronze, P, hw, hw + rim, -hh, hh, -depth - 0.015, depth + 0.015);

  // Subtle glowing edge strip on the lightbox frame
  box(glowMat, P, -hw - 0.01, hw + 0.01, hh - 0.005, hh + 0.012, -depth - 0.018, depth + 0.018);

  // Two thin gold cords rising from the top corners straight into the ceiling
  const anchors = [];
  for (const sx of [-hw * 0.75, hw * 0.75]) {
    const topAnchor = P(sx, hh + rim, 0);
    const ceil = mm.ceilY(topAnchor[0], topAnchor[2]) + 0.05; // runs a touch into the ceiling so no gap ever shows
    const cableLen = Math.max(0.4, ceil - topAnchor[1]);
    box(cord, frameAt(topAnchor, [1, 0, 0]), -0.011, 0.011, 0, cableLen, -0.011, 0.011);
    anchors.push(topAnchor);
  }

  // Pivot = ceiling point above the middle of the two cords; geometry is re-based on it so the stamp swings like a pendulum
  const px = (anchors[0][0] + anchors[1][0]) / 2, pz = (anchors[0][2] + anchors[1][2]) / 2;
  const pivot = [px, mm.ceilY(px, pz), pz];
  for (const dm of o.dynMats) for (let i = 0; i < dm.v.length; i += 11) { dm.v[i] -= pivot[0]; dm.v[i + 1] -= pivot[1]; dm.v[i + 2] -= pivot[2]; }
  const len = Math.max(1.5, pivot[1] - pos[1]);
  o.sway = {
    pivot,
    w: 0.7 * Math.sqrt(9.81 / len),       // gentle, pendulum-like natural frequency
    p1: Math.random() * TAU, p2: Math.random() * TAU, p3: Math.random() * TAU
  };

  // Register both front and back hit planes so clicking from either side opens the stamp story
  o.hit = [
    { c: [pos[0] + fwd[0] * depth, pos[1] + fwd[1] * depth, pos[2] + fwd[2] * depth], n: fwd, r, u, hw: o.fw, hh: o.fh },
    { c: [pos[0] - fwd[0] * depth, pos[1] - fwd[1] * depth, pos[2] - fwd[2] * depth], n: [-fwd[0], -fwd[1], -fwd[2]], r: [-r[0], -r[1], -r[2]], u, hw: o.fw, hh: o.fh }
  ];
}

/* Soft breeze: shared gusting strength + per-stamp phase, rotation about the ceiling pivot (column-major) */
function swayMatrix(sw, t) {
  const gust = .75 + .25 * Math.sin(t * .31) + .15 * Math.sin(t * .83 + 1.3);
  const ax = .016 * gust * Math.sin(sw.w * t + sw.p1);
  const az = .016 * gust * Math.sin(sw.w * 1.07 * t + sw.p2);
  const ay = .03 * gust * Math.sin(sw.w * .6 * t + sw.p3);
  const cx = Math.cos(ax), sx = Math.sin(ax), cz = Math.cos(az), sz = Math.sin(az), cy = Math.cos(ay), sy = Math.sin(ay);
  // R = Ry * Rx * Rz
  const r00 = cy * cz + sy * sx * sz, r01 = -cy * sz + sy * sx * cz, r02 = sy * cx;
  const r10 = cx * sz, r11 = cx * cz, r12 = -sx;
  const r20 = -sy * cz + cy * sx * sz, r21 = sy * sz + cy * sx * cz, r22 = cy * cx;
  const p = sw.pivot;
  return new Float32Array([r00, r10, r20, 0, r01, r11, r21, 0, r02, r12, r22, 0, p[0], p[1], p[2], 1]);
}

/* ================= GPU buffers ================= */
function upload(m) {
  m.vao = gl.createVertexArray(); gl.bindVertexArray(m.vao);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
  [[0, 3, 0], [1, 3, 12], [2, 2, 24], [3, 3, 32]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 44, off); });
  m.count = m.v.length / 11; m.v = null; gl.bindVertexArray(null);
}
let glowVao, moteVao;
function sprites(data) {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  [[0, 3, 0], [1, 4, 12], [2, 1, 28]].forEach(([loc, size, off]) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 32, off); });
  gl.bindVertexArray(null); return { vao, n: data.length / 8 };
}

/* ================= camera and rendering ================= */
const START = { x: oval(PI * .75, .7)[0], z: oval(PI * .75, .7)[1], y: EYE, yaw: .9, pitch: .14 };
const cam = { ...START };
let zoomFov = 1, vfov = 1, aspect = 1;
function basis() {
  const f = [Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch)];
  const r = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)];
  return { f, r, u: cross(r, f) };
}
function viewProj() {
  const { f, r, u } = basis(), e = [cam.x, cam.y, cam.z], d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const V = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -d(r, e), -d(u, e), d(f, e), 1];
  const t = 1 / Math.tan(vfov / 2), near = .1, far = 60;
  const P = [t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
  const M = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) M[c * 4 + row] += P[k * 4 + row] * V[c * 4 + k];
  return M;
}
const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function model(x, y, z, yaw, roll = 0, sx = 1) {
  const c = Math.cos(yaw), s = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll);
  return new Float32Array([c * cr * sx, sr * sx, -s * cr * sx, 0, -c * sr, cr, s * sr, 0, s, 0, c, 0, x, y, z, 1]);
}
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, TOUCH ? 1.6 : 1.25, TOUCH ? 9 : Math.sqrt(2.4e6 / Math.max(1, canvas.clientWidth * canvas.clientHeight)));
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  aspect = w / Math.max(h, 1);
  const base = 58 * PI / 180, minH = 66 * PI / 180;
  vfov = clamp(Math.max(base, 2 * Math.atan(Math.tan(minH / 2) / aspect)), base, 88 * PI / 180) * zoomFov;
}
function drawMat(m, M) {
  gl.uniformMatrix4fv(meshProg.u.uM, false, M); gl.uniform1f(meshProg.u.uShine, m.shine); gl.uniform1f(meshProg.u.uGlow, m.glow);
  gl.bindTexture(gl.TEXTURE_2D, m.tex); gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.count);
}
function render(time) {
  resize();
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(.12, .10, .09, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
  const VP = viewProj();
  gl.useProgram(meshProg.p); gl.uniformMatrix4fv(meshProg.u.uVP, false, VP); gl.uniform3f(meshProg.u.uEye, cam.x, cam.y, cam.z);
  for (const m of mats) if (!m.blend && !m.dyn) drawMat(m, I);
  const t = RM ? 0 : time;
  drawMat(dynArm, model(0, 2.22, 0, t * .22));
  for (const o of artObjs) if (o.sway) { const M = swayMatrix(o.sway, t); for (const m of o.dynMats) drawMat(m, M); }
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
  for (const m of mats) if (m.blend && !m.dyn) drawMat(m, I);
  for (let i = 0; i < 7; i++) {
    const a = t * (.22 + i * .025) + i * 2.4, R = 1.2 + (i % 3) * .55;
    const x = Math.cos(a) * R, z = Math.sin(a) * R, y = 2.6 + Math.sin(a * 2.3 + i) * .45 + (i % 2) * .5;
    drawMat(dynFly, model(x, y, z, -a + PI, 0, .25 + .75 * Math.abs(Math.cos(t * 7 + i))));
  }
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.useProgram(spriteProg.p); gl.uniformMatrix4fv(spriteProg.u.uVP, false, VP);
  gl.uniform1f(spriteProg.u.uH, canvas.height / (2 * Math.tan(vfov / 2))); gl.uniform1f(spriteProg.u.uTime, t);
  gl.uniform1f(spriteProg.u.uDrift, 0); gl.bindVertexArray(glowVao.vao); gl.drawArrays(gl.POINTS, 0, glowVao.n);
  gl.uniform1f(spriteProg.u.uDrift, 1); gl.bindVertexArray(moteVao.vao); gl.drawArrays(gl.POINTS, 0, moteVao.n);
  gl.depthMask(true); gl.bindVertexArray(null);
}

/* ================= picking ================= */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function pick(nx, ny, reach = 18) {
  const { f, r, u } = basis(), k = Math.tan(vfov / 2), e = [cam.x, cam.y, cam.z];
  const d = norm([0, 1, 2].map(i => f[i] + r[i] * nx * k * aspect + u[i] * ny * k));
  let best = null, bt = reach;
  for (const o of artObjs) for (const q of o.hit) {
    const den = dot(d, q.n); if (den > -.05) continue;
    const t = dot(sub(q.c, e), q.n) / den; if (t <= 0 || t > bt) continue;
    const p = sub([e[0] + d[0] * t, e[1] + d[1] * t, e[2] + d[2] * t], q.c);
    const upVec = q.u || [0, 1, 0];
    if (Math.abs(dot(p, q.r)) <= q.hw && Math.abs(dot(p, upVec)) <= q.hh) { best = o; bt = t; }
  }
  if (best && best.displayType !== 'hanging') {
    const h = Math.hypot(d[0], d[2]);
    if (h > .01) {
      const s = -(e[0] * d[0] + e[2] * d[2]) / (h * h);
      if (s > 0 && s < bt && Math.hypot(e[0] + d[0] * s, e[2] + d[2] * s) < .8 && e[1] + d[1] * s < 2.7) return null;
    }
  }
  return best;
}

/* ================= gliding ================= */
let glide = null;
function glideTo(to, done, dur, slow = 1) {
  const from = { ...cam };
  const polar = p => ({ t: Math.atan2(p.z / B, p.x / A), k: Math.hypot(p.x / A, p.z / B) });
  const a = polar(from), b = polar(to), dt = wrap(b.t - a.t);
  const ring = Math.abs(dt) > .55;
  const dist = ring ? Math.abs(dt) * 11 + Math.abs(a.k - b.k) * 12 : Math.hypot(to.x - from.x, to.z - from.z);
  dur = RM ? .01 : dur || clamp(1.3 + dist / 3.2 + Math.abs(wrap(to.yaw - from.yaw)) * .25, 1.8, 6.5) * slow;
  glide = { from, to, a, b, dt, ring, dur, t: 0, done, dyaw: wrap(to.yaw - from.yaw) };
}
function stepGlide(dt) {
  const g = glide; g.t = Math.min(1, g.t + dt / g.dur);
  const e = (1 - Math.cos(PI * g.t)) / 2;
  if (g.ring) {
    const th = g.a.t + g.dt * e, q = Math.min(1, Math.min(e, 1 - e) * 3), w = q * q * (3 - 2 * q), k = lerp(lerp(g.a.k, g.b.k, e), .62, w);
    cam.x = A * k * Math.cos(th); cam.z = B * k * Math.sin(th);
    const near = Math.min(1, Math.min(e, 1 - e) * 8), mix = near * near * (3 - 2 * near);
    cam.x = lerp(lerp(g.from.x, g.to.x, e), cam.x, mix); cam.z = lerp(lerp(g.from.z, g.to.z, e), cam.z, mix);
    const ahead = Math.atan2(-Math.sin(th) * A * Math.sign(g.dt), -Math.cos(th) * B * Math.sign(g.dt));
    const y = g.from.yaw + g.dyaw * e; cam.yaw = y + wrap(ahead - y) * w;
  } else { cam.x = lerp(g.from.x, g.to.x, e); cam.z = lerp(g.from.z, g.to.z, e); cam.yaw = g.from.yaw + g.dyaw * e; }
  cam.y = lerp(g.from.y, g.to.y, e); cam.pitch = lerp(g.from.pitch, g.to.pitch, e);
  if (g.t >= 1) { glide = null; g.done && g.done(); }
}
function viewPose(o, fitDist) {
  const k = Math.tan(vfov / 2);
  if (o.displayType === 'hanging') {
    const d = fitDist || clamp(1.35 * Math.max((o.fh + .2) / k, (o.fw + .4) / (k * aspect)), 3.2, 4.8);
    const hDir = norm([o.n[0], 0, o.n[2]]);
    let vx = o.pos[0] + hDir[0] * d;
    let vz = o.pos[2] + hDir[2] * d;
    // Clamp inside walkable ellipse and away from center dais
    const ell = (vx * vx) / ((A - 1.4) ** 2) + (vz * vz) / ((B - 1.4) ** 2);
    if (ell > 1) {
      const s = 1 / Math.sqrt(ell);
      vx *= s; vz *= s;
    }
    if (Math.hypot(vx, vz) < 2.2) {
      const rLen = Math.hypot(vx, vz) || 1;
      vx = (vx / rLen) * 2.3; vz = (vz / rLen) * 2.3;
    }
    const dx = o.pos[0] - vx, dy = o.pos[1] - EYE, dz = o.pos[2] - vz;
    const horizDist = Math.max(0.5, Math.hypot(dx, dz));
    return {
      x: vx,
      z: vz,
      y: EYE,
      yaw: Math.atan2(dx, -dz),
      pitch: clamp(Math.atan2(dy, horizDist) * 0.9, -0.5, 1.15)
    };
  }
  const d = fitDist || clamp(1.25 * Math.max((o.fh + .2) / k, (o.fw + (aspect > 1 ? 0.9 : .1)) / (k * aspect)), 3.0, 5.2);
  return {
    x: o.pos[0] + o.n[0] * d,
    z: o.pos[2] + o.n[2] * d,
    y: EYE,
    yaw: Math.atan2(-o.n[0], o.n[2]),
    pitch: clamp(Math.atan((o.pos[1] - EYE) / d) * .85, -0.5, 1.1)
  };
}

/* ================= viewer ================= */
let state = 'intro', current = null, fading = 0;
const view = { s: 1, x: 0, y: 0 };
const big = $('big'), stage = $('stage');
const applyZoom = () => { view.s = clamp(view.s, 1, 6); const mx = stage.clientWidth * (view.s - 1) / 2, my = stage.clientHeight * (view.s - 1) / 2; view.x = clamp(view.x, -mx, mx); view.y = clamp(view.y, -my, my); big.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`; stage.style.cursor = view.s > 1 ? 'move' : 'zoom-in'; };
function fillViewer(o) {
  current = o; const a = o.art;
  big.src = o.url; big.alt = a.title;
  const dispLabel = o.displayType === 'hanging' ? 'Suspended Lightbox' : 'Salon Wall Frame';
  $('vKick').textContent = `SPECIMEN NO. ${String(a.number).padStart(2, '0')}  ·  ${(a.section || 'International Collection').toUpperCase()}`;
  $('vTitle').textContent = a.title;
  if ($('vSec')) $('vSec').textContent = a.section || 'Archive';
  $('vOrig').textContent = a.countryOrOrigin || 'Unindexed Origin';
  $('vDenom').textContent = a.denomination || '—';
  $('vYear').textContent = a.year || 'Date not established';
  $('vDisp').textContent = `${dispLabel}${a.size ? ' · ' + a.size : ''}`;
  $('vDesc').textContent = a.story || a.description || '';
  view.s = 1; view.x = view.y = 0; applyZoom(); $('card').scrollTop = 0;
}
function openArt(o) {
  if (state !== 'walk') return;
  closePanels(); state = 'approach'; current = o; artStat(o).opens++; $('prompt').hidden = true;
  glideTo(viewPose(o), () => { state = 'view'; fillViewer(o); clearTimeout(fading); $('viewer').classList.remove('out'); $('viewer').hidden = false; $('vClose').focus(); });
}
function closeViewer() {
  if (state === 'approach') { glide = null; state = 'walk'; return; }
  if (state !== 'view') return;
  state = 'walk'; vel[0] = vel[1] = 0; render(performance.now() / 1000); hud();
  $('viewer').classList.add('out'); fading = setTimeout(() => { $('viewer').hidden = true; }, RM ? 0 : 450);
}
function stepArt(d) {
  const o = artObjs.slice().sort((a, b) => a.art.number - b.art.number);
  const j = (o.indexOf(current) + d + o.length) % o.length;
  fillViewer(o[j]); artStat(o[j]).opens++; Object.assign(cam, viewPose(o[j]));
}
$('vClose').onclick = closeViewer; $('vPrev').onclick = () => stepArt(-1); $('vNext').onclick = () => stepArt(1);
$('zIn').onclick = () => { view.s *= 1.4; applyZoom(); }; $('zOut').onclick = () => { view.s /= 1.4; applyZoom(); }; $('zFit').onclick = () => { view.s = 1; view.x = view.y = 0; applyZoom(); };
stage.addEventListener('wheel', e => { e.preventDefault(); view.s *= Math.exp(-e.deltaY * .0016); applyZoom(); }, { passive: false });
const fingers = new Map(); let moved = 0;
stage.addEventListener('pointerdown', e => { if (e.target.closest('#zoombar')) return; stage.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 1) moved = 0; });
stage.addEventListener('pointermove', e => {
  const p = fingers.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.abs(dx) + Math.abs(dy);
  if (fingers.size === 2) { const q = [...fingers].find(f => f[0] !== e.pointerId)[1]; const before = Math.hypot(p[0] - q[0], p[1] - q[1]), after = Math.hypot(e.clientX - q[0], e.clientY - q[1]); if (before > 0) view.s *= after / before; moved += 20; }
  else { view.x += dx; view.y += dy; }
  fingers.set(e.pointerId, [e.clientX, e.clientY]); applyZoom();
});
const lift = e => { if (!fingers.delete(e.pointerId)) return; if (e.type === 'pointerup' && !fingers.size && moved < 6) { if (view.s > 1) { view.s = 1; view.x = view.y = 0; } else view.s = 2.4; applyZoom(); } };
stage.addEventListener('pointerup', lift); stage.addEventListener('pointercancel', lift);

/* ================= panels, directory, map ================= */
function closePanels() { $('dir').hidden = $('help').hidden = true; }
$('bDir').onclick = () => { const h = !$('dir').hidden; closePanels(); $('dir').hidden = h; if (!h) { $('dir').scrollTop = 0; $('dirList').scrollTop = 0; } };
$('bHelp').onclick = () => { const h = !$('help').hidden; closePanels(); $('help').hidden = h; };
function travel(pose) { endTour(); closePanels(); if (state !== 'walk') return; zoomFov = 1; glideTo(pose); }
$('bHome').onclick = () => travel({ ...START });
$('bCenter').onclick = () => { closePanels(); zoomFov = 1; if (state === 'walk') glideTo({ ...cam, pitch: 0 }, null, .5); };
function buildDirectory() {
  const secNames = (window.SECTIONS && window.SECTIONS.length)
    ? window.SECTIONS.map(s => s.name)
    : [...new Set(artObjs.map(o => o.art.section || 'Archive'))];
  for (const secName of secNames) {
    const items = artObjs.filter(o => (o.art.section || 'Archive') === secName);
    if (!items.length) continue;
    const h = document.createElement('h3');
    h.textContent = `${secName} (${items.length})`;
    $('dirList').append(h);
    for (const o of items) {
      const b = document.createElement('button'); b.className = 'row';
      const badge = o.displayType === 'hanging' ? ' [Hanging]' : '';
      b.textContent = `${String(o.art.number).padStart(2, '0')} · ${o.art.title}${badge}`;
      b.onclick = () => travel(viewPose(o)); $('dirList').append(b);
    }
  }
}
const map = $('map'), mg = map.getContext('2d'), MS = Math.min(map.width / (2 * A), map.height / (2 * B)) * .95;
function drawMap() {
  const w = map.width, h = map.height, X = x => w / 2 + x * MS, Z = z => h / 2 + z * MS;
  mg.clearRect(0, 0, w, h);
  mg.fillStyle = 'rgba(18,13,10,.86)'; mg.strokeStyle = '#c8a765'; mg.lineWidth = 3;
  mg.beginPath(); mg.ellipse(w / 2, h / 2, A * MS, B * MS, 0, 0, TAU); mg.fill(); mg.stroke();
  mg.beginPath(); mg.arc(w / 2, h / 2, 1.75 * MS, 0, TAU); mg.stroke();
  for (const o of artObjs) {
    if (o.displayType === 'hanging') {
      mg.fillStyle = '#88d4ff';
      mg.beginPath(); mg.arc(X(o.pos[0]), Z(o.pos[2]), 3.2, 0, TAU); mg.fill();
    } else {
      mg.fillStyle = '#e9dbbb';
      mg.fillRect(X(o.pos[0]) - 2.5, Z(o.pos[2]) - 2.5, 5, 5);
    }
  }
  mg.save(); mg.translate(X(cam.x), Z(cam.z)); mg.rotate(cam.yaw); mg.fillStyle = '#ffd98a'; mg.beginPath(); mg.moveTo(0, -13); mg.lineTo(8, 9); mg.lineTo(0, 4); mg.lineTo(-8, 9); mg.fill(); mg.restore();
}
map.addEventListener('click', e => {
  const b = map.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width * map.width - map.width / 2) / MS, z = ((e.clientY - b.top) / b.height * map.height - map.height / 2) / MS;
  let best = null, bd = 1e9; for (const o of artObjs) { const d = Math.hypot(o.pos[0] - x, o.pos[2] - z); if (d < bd) { bd = d; best = o; } }
  if (best) travel(viewPose(best));
});

/* ================= guided tour (section-by-section, nearest-neighbor spatial path) ================= */
let tour = null;
function tourList() {
  const secOrder = (window.SECTIONS && window.SECTIONS.length)
    ? window.SECTIONS.map(s => s.name)
    : [...new Set(artObjs.map(o => o.art.section || 'Archive'))];
  const ordered = [];
  // Start spatial search from the gallery entrance / current visitor position
  let curPos = [START.x, EYE, START.z];
  for (const secName of secOrder) {
    const remaining = artObjs.filter(o => (o.art.section || 'Archive') === secName);
    while (remaining.length) {
      let bestIdx = 0, bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const vp = viewPose(remaining[i]);
        // Weight planar distance primarily + vertical elevation difference so nearby frames/hangers are visited smoothly
        const d = Math.hypot(vp.x - curPos[0], vp.z - curPos[2]) + Math.abs(remaining[i].pos[1] - curPos[1]) * 0.35;
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      }
      const nextObj = remaining.splice(bestIdx, 1)[0];
      ordered.push(nextObj);
      const nextPose = viewPose(nextObj);
      curPos = [nextPose.x, nextObj.pos[1], nextPose.z];
    }
  }
  return ordered;
}
function startTour() {
  if (state !== 'walk') return;
  closePanels(); glide = null; zoomFov = 1; state = 'tour'; vel[0] = vel[1] = 0;
  tour = { i: -1, wait: 0, paused: false, list: tourList() };
  $('tour').hidden = false; $('prompt').hidden = $('map').hidden = $('joy').hidden = true; $('tPause').textContent = 'Pause';
  joy.x = joy.y = 0; tourNext();
}
function tourNext() {
  const list = (tour && tour.list) ? tour.list : tourList(); tour.i++;
  if (tour.i >= list.length) return endTour();
  const o = list[tour.i];
  const secTag = o.art.section ? `[${o.art.section}] ` : '';
  tour.wait = 0; $('tourText').textContent = `${secTag}Walking to Specimen No. ${o.art.number}, ${o.art.title}…`;
  glideTo(viewPose(o), () => {
    tour.wait = 8;
    $('tourText').textContent = `${secTag}${o.art.title} · ${o.art.countryOrOrigin} · ${o.art.denomination} (${o.art.year}). ${o.art.story}`;
  }, null, 1.5);
}
function endTour() {
  if (!tour) return;
  tour = null; glide = null; state = 'walk';
  $('tour').hidden = true; $('map').hidden = false; $('joy').hidden = !TOUCH;
}
$('bTour').onclick = () => { $('bTour').blur(); tour ? endTour() : startTour(); };
$('tEnd').onclick = endTour;
$('tNext').onclick = () => { if (tour) { tour.paused = false; $('tPause').textContent = 'Pause'; tourNext(); } };
$('tPause').onclick = () => { if (tour) { tour.paused = !tour.paused; $('tPause').textContent = tour.paused ? 'Resume' : 'Pause'; } };

/* ================= music ================= */
const stored = k => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let musicOn = false;
function setMusic(on, remember) {
  musicOn = !!(window.Music && (on ? Music.on() : (Music.off(), false)));
  $('bMusic').textContent = musicOn ? '♫ On' : '♫ Off'; $('bMusic').setAttribute('aria-pressed', musicOn); $('bMusic').setAttribute('aria-label', musicOn ? 'Music on, tap to turn off' : 'Music off, tap to turn on');
  if (remember) store('stamp-museum-music', on ? 'on' : 'off');
}
$('bMusic').onclick = () => { $('bMusic').blur(); setMusic(!musicOn, true); };

/* ================= movement tracking and heatmap ================= */
const CELL = .5, KEY = 'stamp-museum-visit-1';
const blank = () => ({ cells: {}, arts: {} });
let track = blank();
try { const s = JSON.parse(stored(KEY)); if (s && s.cells && s.arts) track = { cells: s.cells, arts: s.arts }; } catch {}
let lastInput = performance.now(), sinceSave = 0;
for (const t of ['pointerdown', 'pointermove', 'keydown', 'keyup', 'wheel']) addEventListener(t, () => { lastInput = performance.now(); }, { passive: true, capture: true });
const artStat = o => track.arts[o.art.id] || (track.arts[o.art.id] = { time: 0, opens: 0 });
const saveTrack = () => store(KEY, JSON.stringify(track));
function record(dt) {
  const held = Object.values(keys).some(Boolean) || joy.x || joy.y;
  if (document.hidden || (!held && performance.now() - lastInput > 60000)) return;
  if (state === 'view' && current) artStat(current).time += dt;
  if (state !== 'walk' && state !== 'view') return;
  if (glide) return;
  const k = Math.floor(cam.x / CELL) + ',' + Math.floor(cam.z / CELL);
  track.cells[k] = (track.cells[k] || 0) + dt;
  if (state === 'walk') {
    if (facingArt) artStat(facingArt).time += dt;
  }
  if ((sinceSave += dt) > 4) { sinceSave = 0; saveTrack(); }
}
addEventListener('pagehide', saveTrack);
function drawHeat() {
  const c = $('hMap'), g = c.getContext('2d'), w = c.width, h = c.height, S = Math.min(w / (2 * A), h / (2 * B)) * .96;
  const X = x => w / 2 + x * S, Z = z => h / 2 + z * S;
  g.clearRect(0, 0, w, h);
  g.fillStyle = '#120b07'; g.strokeStyle = '#c8a765'; g.lineWidth = 3; g.beginPath(); g.ellipse(w / 2, h / 2, A * S, B * S, 0, 0, TAU); g.fill(); g.stroke();
  const max = Math.max(3, ...Object.values(track.cells));
  for (const [k, v] of Object.entries(track.cells).sort((a, b) => a[1] - b[1])) {
    const [i, j] = k.split(',').map(Number), x = X((i + .5) * CELL), z = Z((j + .5) * CELL), f = Math.sqrt(v / max), R = S * 1.25;
    const col = `${Math.round(lerp(150, 255, f))},${Math.round(f < .5 ? lerp(110, 200, f * 2) : lerp(200, 60, (f - .5) * 2))},${Math.round(lerp(50, 30, f))}`;
    const q = g.createRadialGradient(x, z, 0, x, z, R); q.addColorStop(0, `rgba(${col},${.2 + .55 * f})`); q.addColorStop(.45, `rgba(${col},${.09 + .26 * f})`); q.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = q; g.fillRect(x - R, z - R, R * 2, R * 2);
  }
  g.strokeStyle = '#c8a765'; g.lineWidth = 2; g.beginPath(); g.arc(w / 2, h / 2, 1.75 * S, 0, TAU); g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const o of artObjs) {
    const x = X(o.pos[0]), z = Z(o.pos[2]);
    g.fillStyle = o.displayType === 'hanging' ? '#9be0ff' : '#e9dbbb';
    g.beginPath(); g.arc(x, z, 10, 0, TAU); g.fill();
    g.fillStyle = '#1f140d'; g.font = '700 11px Georgia, serif';
    g.fillText(o.art.number, x, z + 0.5);
  }
}
const clock = s => s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
function fillHeat() {
  drawHeat(); $('hData').hidden = true; labelSave();
  $('hRows').replaceChildren(...artObjs.slice().sort((a, b) => a.art.number - b.art.number).map(o => ({ o, s: track.arts[o.art.id] || { time: 0, opens: 0 } })).sort((a, b) => b.s.time - a.s.time).map(({ o, s }) => {
    const tr = document.createElement('tr');
    const tag = o.displayType === 'hanging' ? ' [Hanging]' : '';
    for (const v of [`${o.art.number}. ${o.art.title}${tag}`, clock(s.time), s.opens]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    return tr;
  }));
}
function openHeat() { endTour(); if (state !== 'walk') return; closePanels(); glide = null; state = 'stats'; saveTrack(); fillHeat(); $('heat').hidden = false; $('hClose').focus(); }
function closeHeat() { $('heat').hidden = true; state = 'walk'; $('hClose').blur(); }
$('bHeat').onclick = openHeat; $('hClose').onclick = closeHeat;
$('hClear').onclick = () => {
  if ($('hClear').dataset.sure) { track = blank(); saveTrack(); fillHeat(); delete $('hClear').dataset.sure; $('hClear').textContent = 'Clear recording'; }
  else { $('hClear').dataset.sure = 1; $('hClear').textContent = 'Tap again to erase'; }
};
function csv() {
  const rows = ['stamp_number,title,display_type,year,seconds_looking,close_ups'].concat(artObjs.slice().sort((a, b) => a.art.number - b.art.number).map(o => { const s = track.arts[o.art.id] || { time: 0, opens: 0 }; return `${o.art.number},"${o.art.title.replace(/"/g, '""')}",${o.displayType},${o.art.year || ''},${s.time.toFixed(1)},${s.opens}`; }));
  rows.push('', 'floor_x_metres,floor_z_metres,seconds');
  for (const [k, v] of Object.entries(track.cells)) { const [i, j] = k.split(',').map(Number); rows.push(`${(i + .5) * CELL},${(j + .5) * CELL},${v.toFixed(1)}`); }
  return rows.join('\n');
}
const FILE = 'stamp-museum-heatmap.csv';
let saver = window.claude ? null : 'link';
const labelSave = () => { for (const id of ['hSave', 'bSave']) $(id).textContent = saver ? 'Download heatmap data' : 'Copy heatmap data'; };
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { saver = d; labelSave(); }).catch(() => {});
function copyData(btn, box) {
  const manual = () => { box.hidden = false; box.value = csv(); box.select(); btn.textContent = 'Select the text and copy it'; };
  if (navigator.clipboard) navigator.clipboard.writeText(csv()).then(() => { btn.textContent = 'Copied. Paste it into a note'; }, manual); else manual();
}
function exportData(btn, box) {
  if (saver === 'link') {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' })); a.download = FILE;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); btn.textContent = 'Downloaded';
  } else if (saver) {
    saver.save({ filename: FILE, data: csv() }).then(() => { btn.textContent = 'Downloaded'; }, err => {
      if (err && (err.code === 'declined' || err.code === 'rate_limited')) return;
      saver = null; labelSave(); copyData(btn, box);
    });
  } else copyData(btn, box);
}
labelSave();
$('hSave').onclick = () => exportData($('hSave'), $('hData'));
$('bSave').onclick = () => exportData($('bSave'), $('bData'));

/* ================= leaving through the entrance ================= */
const DOOR = oval(PI * .75), OUT = [-inward(PI * .75)[0], -inward(PI * .75)[2]];
function showBye() {
  endTour(); closePanels(); glide = null; state = 'bye'; vel[0] = vel[1] = 0;
  for (const k in keys) keys[k] = false; joyId = null; joy.x = joy.y = 0; knob.style.transform = '';
  saveTrack(); drawHeat();
  const c = $('byeMap'); c.getContext('2d').clearRect(0, 0, c.width, c.height); c.getContext('2d').drawImage($('hMap'), 0, 0, c.width, c.height);
  labelSave(); $('bData').hidden = true; $('prompt').hidden = true; $('bye').hidden = false; $('bBack').focus();
}
function comeBack() {
  $('bye').hidden = true; $('bBack').blur(); Object.assign(cam, START); zoomFov = 1; state = 'walk'; hud();
}
$('bBack').onclick = comeBack;
$('bExit').onclick = () => {
  endTour(); closePanels(); if (state !== 'walk') return;
  glideTo({ x: DOOR[0] - OUT[0] * 1.7, z: DOOR[1] - OUT[1] * 1.7, y: EYE, yaw: Math.atan2(OUT[0], -OUT[1]), pitch: 0 }, showBye);
};
function atDoor() { return Math.hypot(cam.x - DOOR[0], cam.z - DOOR[1]) < 1.7 && vel[0] * OUT[0] + vel[1] * OUT[1] > .3; }
function doorTapped(nx, ny) {
  const { f, r, u } = basis(), k = Math.tan(vfov / 2), d = norm([0, 1, 2].map(i => f[i] + r[i] * nx * k * aspect + u[i] * ny * k));
  const n = inward(PI * .75), den = dot(d, n); if (den > -.1) return false;
  const t = dot([DOOR[0] - cam.x, -cam.y, DOOR[1] - cam.z], n) / den; if (t <= 0 || t > 5) return false;
  const px = cam.x + d[0] * t - DOOR[0], pz = cam.z + d[2] * t - DOOR[1], py = cam.y + d[1] * t;
  return Math.abs(px * n[2] - pz * n[0]) < 1.25 && py > 0 && py < 4.3;
}

/* ================= input ================= */
const keys = {}, joy = { x: 0, y: 0 };
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') { if (state === 'tour') endTour(); else if (state === 'stats') closeHeat(); else if (state === 'bye') comeBack(); else if (state === 'view' || state === 'approach') closeViewer(); else closePanels(); return; }
  if (state === 'view') { if (e.key === 'ArrowLeft') stepArt(-1); if (e.key === 'ArrowRight') stepArt(1); return; }
  if (state === 'tour' && /^(Arrow|Key[WASDQE])/.test(e.code)) endTour();
  if (state !== 'walk') return;
  if (e.key === 'Enter' && document.activeElement === document.body) { const o = facing(); if (o) openArt(o); return; }
  if (/^(Arrow|Key[WASDQE])/.test(e.code)) { keys[e.code] = true; e.preventDefault(); closePanels(); }
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
let look = null;
canvas.addEventListener('pointerdown', e => {
  if (state !== 'walk') return;
  closePanels(); if (document.activeElement !== document.body) document.activeElement.blur();
  if (look) return;
  canvas.setPointerCapture(e.pointerId); look = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 }; canvas.classList.add('drag');
});
canvas.addEventListener('pointermove', e => {
  if (!look) { if (state === 'walk' && e.pointerType === 'mouse') canvas.classList.toggle('hot', !!pick(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2)); return; }
  if (e.pointerId !== look.id) return;
  const dx = e.clientX - look.x, dy = e.clientY - look.y; look.x = e.clientX; look.y = e.clientY; look.far += Math.abs(dx) + Math.abs(dy);
  const k = vfov / canvas.clientHeight * 1.35;
  cam.yaw = wrap(cam.yaw - dx * k); cam.pitch = clamp(cam.pitch + dy * k, -.6, 1.25);
});
const endLook = e => {
  if (!look || e.pointerId !== look.id) return;
  const tap = e.type === 'pointerup' && look.far < 9; look = null; canvas.classList.remove('drag');
  if (tap && state === 'walk') { const b = canvas.getBoundingClientRect(); const o = pick((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2); if (o) openArt(o); else if (doorTapped((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2)) showBye(); }
};
canvas.addEventListener('pointerup', endLook); canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('wheel', e => { e.preventDefault(); if (state === 'walk') zoomFov = clamp(zoomFov * Math.exp(e.deltaY * .001), .5, 1.1); }, { passive: false });
const joyEl = $('joy'), knob = $('knob'); let joyId = null;
function joyMove(e) {
  const b = joyEl.getBoundingClientRect(); let x = (e.clientX - b.left - b.width / 2) / 40, y = (e.clientY - b.top - b.height / 2) / 40;
  const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
  joy.x = x; joy.y = y; knob.style.transform = `translate(${x * 34}px,${y * 34}px)`;
}
joyEl.addEventListener('pointerdown', e => { endTour(); joyId = e.pointerId; joyEl.setPointerCapture(joyId); closePanels(); joyMove(e); });
joyEl.addEventListener('pointermove', e => { if (e.pointerId === joyId) joyMove(e); });
const joyEnd = e => { if (e.pointerId !== joyId) return; joyId = null; joy.x = joy.y = 0; knob.style.transform = ''; };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);

/* ================= walking and the loop ================= */
const vel = [0, 0];
function walk(dt) {
  const K = c => keys[c] ? 1 : 0;
  let fwd = K('KeyW') + K('ArrowUp') - K('KeyS') - K('ArrowDown') - joy.y;
  let side = K('KeyD') - K('KeyA') + joy.x * .7;
  const turn = K('ArrowRight') + K('KeyE') - K('ArrowLeft') - K('KeyQ') + joy.x * .35;
  cam.yaw = wrap(cam.yaw + turn * 1.7 * dt);
  const l = Math.hypot(fwd, side); if (l > 1) { fwd /= l; side /= l; }
  const sin = Math.sin(cam.yaw), cos = Math.cos(cam.yaw), sp = 3.1;
  const tx = (sin * fwd + cos * side) * sp, tz = (-cos * fwd + sin * side) * sp, s = 1 - Math.exp(-dt * 10);
  vel[0] += (tx - vel[0]) * s; vel[1] += (tz - vel[1]) * s;
  const nx = cam.x + vel[0] * dt, nz = cam.z + vel[1] * dt;
  if (!blocked(nx, cam.z)) cam.x = nx; else vel[0] = 0;
  if (!blocked(cam.x, nz)) cam.z = nz; else vel[1] = 0;
  cam.y += (EYE - cam.y) * s;
}
let facingArt = null;
const facing = () => pick(0, 0, 10) || pick(0, .14, 10) || pick(-.25, 0, 8) || pick(.25, 0, 8);
function hud() {
  const name = Math.hypot(cam.x, cam.z) < 4.5
    ? 'Atrium · Suspended Stamps'
    : 'The World in Stamps';
  if ($('where').textContent !== name) $('where').textContent = name;
  facingArt = state === 'walk' ? facing() : null;
  const pr = $('prompt'); pr.hidden = !facingArt || !$('dir').hidden || !$('help').hidden;
  if (facingArt) { const label = `✦ Inspect “${facingArt.art.title}”`; if (pr.textContent !== label) pr.textContent = label; }
  drawMap();
}
$('prompt').onclick = () => facingArt && openArt(facingArt);
let last = performance.now(), tick = 0;
function loop(now) {
  const dt = Math.min(.05, (now - last) / 1000), elapsed = clamp((now - last) / 1000, 0, .5); last = now;
  record(elapsed);
  if (tour && !glide && !tour.paused && tour.wait > 0 && !document.hidden) { tour.wait -= elapsed; if (tour.wait <= 0) tourNext(); }
  if (glide) stepGlide(Math.min(elapsed, .2)); else if (state === 'walk') { walk(dt); if (atDoor()) showBye(); } else if (state === 'intro' && !RM) cam.yaw = START.yaw + Math.sin(now / 7000) * .16;
  if (state !== 'view' && state !== 'stats' && state !== 'bye' && heritagePanel.hidden) { render(now / 1000); if (state !== 'intro' && tick++ % 4 === 0) hud(); }
  requestAnimationFrame(loop);
}
const heritagePanel = $('heritage');
$('heritageOpen').onclick = () => { heritagePanel.hidden = false; $('heritageClose').focus({ preventScroll: true }); heritagePanel.querySelector('.heritage-card').scrollTop = 0; };
$('heritageClose').onclick = () => { heritagePanel.hidden = true; $('heritageOpen').focus(); };
heritagePanel.addEventListener('click', e => { if (e.target === heritagePanel) { heritagePanel.hidden = true; $('heritageOpen').focus(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !heritagePanel.hidden) { heritagePanel.hidden = true; $('heritageOpen').focus(); } });
$('enter').onclick = () => {
  if (stored('stamp-museum-music') !== 'off') setMusic(true);
  state = 'entering'; $('intro').classList.add('gone'); $('enter').blur();
  const back = { ...START, x: oval(PI * .75, .83)[0], z: oval(PI * .75, .83)[1] };
  Object.assign(cam, back);
  glideTo({ ...START }, () => {
    state = 'walk'; $('brand').hidden = $('tools').hidden = $('map').hidden = false; $('joy').hidden = !TOUCH; hud();
  }, 2.2);
};
canvas.addEventListener('webglcontextlost', e => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());

/* ================= start: wait for fonts and stamp images, then build ================= */
function loadImage(src) { return new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => { console.warn('Could not load ' + src + ', showing the placeholder.'); res(null); }; i.src = (window.STAMP_IMAGES_LITE && window.STAMP_IMAGES_LITE[src]) || src; }); }
/* Opened from disk (file://): local images taint the canvas and WebGL refuses them, so use the embedded copies. */
const loadLiteImages = () => location.protocol !== 'file:' ? Promise.resolve() : new Promise(r => { const sc = document.createElement('script'); sc.src = 'images-lite.js'; sc.onload = sc.onerror = r; document.head.appendChild(sc); });
(async () => {
  const fonts = document.fonts ? Promise.all(['700 40px Cinzel', '500 40px Cinzel', '600 40px "Cormorant Garamond"', 'italic 500 40px "Cormorant Garamond"', '400 30px "EB Garamond"'].map(f => document.fonts.load(f))).catch(() => {}) : Promise.resolve();
  await Promise.race([fonts, new Promise(r => setTimeout(r, 2500))]);
  await loadLiteImages();
  const sources = await Promise.all(STAMPS.map(async a => {
    const img = a.image ? await loadImage(a.image) : null;
    if (img && img.naturalWidth) {
      const c = buildStampCanvas(a, img);
      return { source: c, url: a.image };
    }
    const c = buildStampCanvas(a, null);
    return { source: c, url: c.toDataURL('image/jpeg', .9) };
  }));
  const byId = new Map(STAMPS.map((a, i) => [a, sources[i]]));
  const push = artObjs.push.bind(artObjs);
  artObjs.push = o => push(Object.assign(o, byId.get(o.art)));
  build();
  glowVao = sprites(glows); moteVao = sprites(motes);
  buildDirectory();
  $('enter').disabled = false; $('enter').textContent = 'ENTER MUSEUM';
  requestAnimationFrame(loop);
  window.__gallery = { cam, artObjs, blocked, openArt, get track() { return track; }, get state() { return state; } };
})().catch(err => { console.error(err); $('note').textContent = 'The museum could not be opened on this device. Reload the page to try again.'; $('enter').hidden = true; });
})();
