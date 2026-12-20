// Character art for Toon Studio and CINEX ZERO.
//
// Draws a normalised rig (see ../characters.js) as layered vector art in the
// style of a TV animation model sheet: realistic ~6-head proportions, one
// clean outline per body part, two-tone cel shading from a fixed key light,
// constructed eyes (lids, iris, pupil, catch-lights), real hands, clothing
// with seams and folds, and four views (front, three-quarter, side, back).
//
// Coordinates: feet at (0, 0), up is negative y, the character faces +x
// before the `facing` flip. One unit is one pixel at 720p and scale 1.
//
// Everything here is pure string building so the browser preview and the
// local renderer draw exactly the same frame.

import { clamp, hash32, mixHex } from '../util.js';

export const OUTLINE = '#1d1a2b';
/** Height of the head centre above the feet for a default build (for close-up framing). */
export const HEAD_CENTER_Y = 368;
export const VIEWS = ['front', 'three', 'side', 'back'];
export const HAND_POSES = ['relaxed', 'open', 'fist', 'point', 'thumb', 'peace'];

const n1 = (v) => {
  const r = Math.round(v * 10) / 10;
  return (Object.is(r, -0) ? 0 : r).toString();
};
const P = (x, y) => `${n1(x)} ${n1(y)}`;
const rad = (d) => (d * Math.PI) / 180;

// ---------------------------------------------------------------- geometry

function circleD(cx, cy, r) {
  return `M${P(cx - r, cy)}a${n1(r)} ${n1(r)} 0 1 0 ${n1(2 * r)} 0a${n1(r)} ${n1(r)} 0 1 0 ${n1(-2 * r)} 0Z`;
}
function ellipseD(cx, cy, rx, ry) {
  return `M${P(cx - rx, cy)}a${n1(rx)} ${n1(ry)} 0 1 0 ${n1(2 * rx)} 0a${n1(rx)} ${n1(ry)} 0 1 0 ${n1(-2 * rx)} 0Z`;
}

/** Smooth closed outline through the midpoints of a polygon (rounded corners). */
function smoothClosed(pts) {
  const n = pts.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = `M${P(...mid(pts[n - 1], pts[0]))}`;
  for (let i = 0; i < n; i += 1) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    d += `Q${P(pts[i][0], pts[i][1])} ${P(m[0], m[1])}`;
  }
  return `${d}Z`;
}

/** Organic tapered limb through joints [{x, y, w}], with rounded ends. */
function limbD(joints) {
  const n = joints.length;
  const left = [];
  const right = [];
  const tan = (i) => {
    const a = joints[Math.max(0, i - 1)];
    const b = joints[Math.min(n - 1, i + 1)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy) || 1;
    return [dx / L, dy / L];
  };
  for (let i = 0; i < n; i += 1) {
    const [tx, ty] = tan(i);
    const j = joints[i];
    left.push([j.x - ty * (j.w / 2), j.y + tx * (j.w / 2)]);
    right.push([j.x + ty * (j.w / 2), j.y - tx * (j.w / 2)]);
  }
  const [sx, sy] = tan(0);
  const [ex, ey] = tan(n - 1);
  const a = joints[0];
  const b = joints[n - 1];
  const startCap = [a.x - sx * a.w * 0.55, a.y - sy * a.w * 0.55];
  const endCap = [b.x + ex * b.w * 0.55, b.y + ey * b.w * 0.55];
  return smoothClosed([startCap, ...left, endCap, ...right.reverse()]);
}

function armPoints(sx, sy, shoulderDeg, elbowDeg, l1, l2) {
  const a = rad(shoulderDeg);
  const ex = sx + Math.sin(a) * l1;
  const ey = sy + Math.cos(a) * l1;
  const b = rad(shoulderDeg + elbowDeg);
  return { ex, ey, wx: ex + Math.sin(b) * l2, wy: ey + Math.cos(b) * l2, foreDeg: shoulderDeg + elbowDeg };
}

// ---------------------------------------------------------------- painting

const shadeOf = (c) => mixHex(c, '#2a1d4d', 0.3);
const skinShadeOf = (c) => mixHex(c, '#8e3f55', 0.3);
const lightOf = (c) => mixHex(c, '#ffffff', 0.3);

/**
 * One body part: a single outline around the union of its shapes, a flat
 * fill, and a cel-shade crescent on the side away from the key light.
 */
function part(ctx, ds, fill, { shade, k = 4.5, lw = 2.1, transform = '', noShade = false } = {}) {
  const paths = ds.map((d) => `<path d="${d}"/>`).join('');
  const tf = transform ? ` transform="${transform}"` : '';
  let s = `<g${tf}><g fill="${OUTLINE}" stroke="${OUTLINE}" stroke-width="${n1(lw * 2)}" stroke-linejoin="round">${paths}</g>`;
  if (noShade) {
    s += `<g fill="${fill}">${paths}</g>`;
  } else {
    const id = ctx.id();
    s += `<clipPath id="${id}">${paths}</clipPath><g clip-path="url(#${id})"><g fill="${shade || shadeOf(fill)}">${paths}</g><g fill="${fill}" transform="translate(${n1(ctx.lx * k)} ${n1(-k)})">${paths}</g></g>`;
  }
  return `${s}</g>`;
}

const line = (d, colour, width = 1.6, extra = '') => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${n1(width)}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;

// ---------------------------------------------------------------- tables

const POSE_ARMS = {
  // [back shoulder, back elbow, front shoulder, front elbow] in degrees.
  // 0 = hanging down, positive = swings toward the way the character faces.
  idle: [4, 5, 3, 7],
  talk: [6, 10, 18, 62],
  walk: [0, 12, 0, 12],
  wave: [5, 6, 150, 28],
  point: [5, 6, 84, 4],
  shrug: [34, 92, 34, 92],
  cheer: [158, -10, 158, -10],
  think: [5, 6, 28, 148],
  cross: [-16, -104, -16, -104],
};
const POSE_HANDS = {
  idle: ['relaxed', 'relaxed'],
  talk: ['relaxed', 'open'],
  walk: ['relaxed', 'relaxed'],
  wave: ['relaxed', 'open'],
  point: ['relaxed', 'point'],
  shrug: ['open', 'open'],
  cheer: ['fist', 'fist'],
  think: ['relaxed', 'fist'],
  cross: ['fist', 'fist'],
};

// top / bottom open, lid tilt (+ inner corner down, - outer down), pupil size,
// brow [inner dy, outer dy] (+ = down), mouth curve (+ = smile), extras.
const EXPR = {
  neutral: { top: 1, bot: 1, tilt: 0, pupil: 1, brow: [0, 0], curve: 1.5 },
  happy: { top: 0.9, bot: 0.5, tilt: 0, pupil: 1, brow: [-2, -3], curve: 6, smile: true },
  sad: { top: 0.75, bot: 1, tilt: -0.35, pupil: 1, brow: [-5, 3], curve: -4.5 },
  angry: { top: 0.72, bot: 0.85, tilt: 0.5, pupil: 0.9, brow: [5, -3], curve: -3 },
  surprised: { top: 1.35, bot: 1.1, tilt: 0, pupil: 0.7, brow: [-7, -6], curve: 0, oh: true },
  worried: { top: 0.95, bot: 1, tilt: -0.22, pupil: 0.95, brow: [-6, 2], curve: -2, wobble: true },
  smug: { top: 0.55, bot: 0.85, tilt: 0.05, pupil: 1, brow: [-1, -4], curve: 3.5, asym: 1 },
  suspicious: { top: 0.48, bot: 0.7, tilt: 0.25, pupil: 1, brow: [3, 0], curve: -1, browAsym: true, asym: -0.6 },
  embarrassed: { top: 0.85, bot: 0.7, tilt: -0.15, pupil: 1, brow: [-4, 1], curve: 1.5, blush: 0.55, lookY: 1.5, wobble: true },
  bored: { top: 0.42, bot: 0.95, tilt: -0.05, pupil: 1, brow: [1, 1], curve: -0.8 },
  sarcastic: { top: 0.62, bot: 0.9, tilt: 0, pupil: 1, brow: [-2, -5], curve: 3, browAsym: true, asym: 1.4 },
  scared: { top: 1.25, bot: 1.05, tilt: -0.2, pupil: 0.55, brow: [-8, 1], curve: -3.5, wobble: true },
  content: { top: 0.58, bot: 0.65, tilt: 0, pupil: 1, brow: [-1, -1], curve: 4.5 },
  determined: { top: 0.82, bot: 0.9, tilt: 0.28, pupil: 1, brow: [4, -2], curve: -1 },
};

const FACE_SHAPES = {
  // [width, jaw width, chin width]
  round: [1.05, 0.9, 0.5],
  oval: [0.98, 0.8, 0.38],
  square: [1.03, 0.97, 0.6],
  heart: [1.0, 0.72, 0.28],
  long: [0.93, 0.82, 0.42],
};
const EYE_SHAPES = { round: [1, 1.1], almond: [1.08, 0.85], narrow: [1.06, 0.62], big: [1.18, 1.22] };

// ---------------------------------------------------------------- the drawing

/**
 * Pose and draw a (normalised) rig for one frame.
 * state: { x, y, scale, facing, view, pose, expression, mouth{shape, open},
 *          blink, walkPhase, gesture, lookX, lookY, breathe, hands, uid }
 */
export function drawCharacter(rig, state = {}) {
  // Clip-path ids must be unique within one SVG document but the same for the
  // same input, so the browser preview and the renderer draw identical frames.
  const ctx = { uid: state.uid || `q${hash32(`${rig.name}|${JSON.stringify(state)}`).slice(0, 7)}`, n: 0 };
  ctx.id = () => `${ctx.uid}_${(ctx.n++).toString(36)}`;
  const face = state.facing === -1 ? -1 : 1;
  ctx.lx = -face; // key light from screen upper-left whatever way they face
  const pose = POSE_ARMS[state.pose] ? state.pose : 'idle';
  const walking = pose === 'walk';
  const view = VIEWS.includes(state.view) ? state.view : walking ? 'side' : 'three';
  const expr = EXPR[state.expression] || EXPR.neutral;
  const acting = rig.acting || {};
  const energy = clamp(acting.energy ?? 0.5, 0, 1);

  const k = rig.build.height;
  const w = rig.build.width;
  const hs = rig.build.headScale;
  const shoulders = rig.build.shoulders || 1;
  const hipsW = rig.build.hips || 1;
  const posture = acting.posture || 'upright';

  const phase = (state.walkPhase || 0) * Math.PI * 2;
  const breathe = Math.sin((state.breathe || 0) * Math.PI * 2);
  const bob = walking ? -Math.abs(Math.cos(phase)) * 5 + 2 : breathe * 1.4;
  const slouch = posture === 'slouch' ? 5 : posture === 'proud' ? -2 : 0;

  const Y = {
    ankle: -13,
    knee: -100 * k,
    hip: -190 * k + bob,
    waist: -234 * k + bob,
    chest: -284 * k + bob,
    shoulder: -312 * k + bob + slouch * 0.6,
    chin: -326 * k + bob + slouch,
  };
  const hh = 76 * hs;
  const T = Y.chin - hh;

  const top = rig.outfit.top;
  const bottom = rig.outfit.bottom;
  const shoes = rig.outfit.shoes;
  const skin = rig.skin;
  const skinShade = skinShadeOf(skin);
  const longSleeve = ['hoodie', 'jacket', 'coat', 'suit', 'sweater'].includes(top.style);
  const sleeveless = top.style === 'tank';
  const out = [];

  const sw = 45 * w * shoulders; // shoulder half-width
  const t = view === 'three' ? 0.42 : 0;
  const side = view === 'side';
  const back = view === 'back';

  // ---- arms (angles) ----
  const arms = POSE_ARMS[pose];
  const g = state.gesture || 0;
  const amp = 0.6 + energy * 0.8;
  let [bs, be, fs, fe] = arms;
  if (walking) {
    const swing = 22 * (acting.walk === 'swagger' ? 1.25 : acting.walk === 'shuffle' ? 0.5 : 1);
    bs = Math.sin(phase) * swing;
    fs = -Math.sin(phase) * swing;
    be = 12 + Math.max(0, Math.sin(phase)) * 14;
    fe = 12 + Math.max(0, -Math.sin(phase)) * 14;
  }
  if (pose === 'talk') {
    fs += Math.sin(g * Math.PI * 2) * 12 * amp;
    fe += Math.sin(g * Math.PI * 4) * 10 * amp;
  }
  if (pose === 'wave') fe += Math.sin(g * Math.PI * 6) * 26;
  if (pose === 'cheer') {
    bs += Math.sin(g * Math.PI * 4) * 8;
    fs -= Math.sin(g * Math.PI * 4) * 8;
  }
  if (pose === 'idle' || pose === 'think') {
    fs += breathe * 1.5;
    bs -= breathe * 1.5;
  }
  const l1 = 70 * k;
  const l2 = 64 * k;
  const shY = Y.shoulder + 9;
  const backShX = side ? -4 : -(sw - 9) * (1 - t * 0.25);
  const frontShX = side ? 2 : (sw - 9) * (1 - t * 0.1);
  const backArm = armPoints(backShX, shY, side ? bs : -bs, side ? be : -be, l1, l2);
  const frontArm = armPoints(frontShX, shY, fs, fe, l1, l2);
  const hands = state.hands || POSE_HANDS[pose];
  const sleeveCol = sleeveless ? skin : top.color;

  const drawArm = (sx, a, hand, far) => {
    const dim = (c) => (far && (side || t > 0) ? mixHex(c, '#2a1d4d', 0.16) : c);
    const s = [];
    const joints = [
      { x: sx, y: shY - 2, w: 23 * w },
      { x: a.ex, y: a.ey, w: 17 },
      { x: (a.ex + a.wx) / 2, y: (a.ey + a.wy) / 2, w: 15.5 },
      { x: a.wx, y: a.wy, w: 12 },
    ];
    // Skin first (forearm shows for short sleeves), then the sleeve over it.
    s.push(part(ctx, [limbD(joints.map((j, i) => ({ ...j, w: i === 0 ? j.w * 0.8 : j.w * 0.9 })))], dim(skin), { shade: dim(skinShade) }));
    if (!sleeveless) {
      let sleeveJoints;
      if (longSleeve) {
        sleeveJoints = joints.map((j, i) => ({ ...j, w: j.w + (i === 0 ? 2 : 3.5) }));
        sleeveJoints[3] = { x: a.wx - (a.wx - a.ex) * 0.06, y: a.wy - (a.wy - a.ey) * 0.06, w: 14 };
      } else {
        const mx = sx + (a.ex - sx) * 0.5;
        const my = shY + (a.ey - shY) * 0.5;
        sleeveJoints = [{ x: sx, y: shY - 3, w: 24 * w }, { x: mx, y: my, w: 21 }];
      }
      if (longSleeve) s.push(part(ctx, [limbD(sleeveJoints)], dim(sleeveCol)));
      else {
        // Short sleeve: rounded at the shoulder, cut straight across the arm.
        const [j0, j1] = sleeveJoints;
        const dx = j1.x - j0.x;
        const dy = j1.y - j0.y;
        const L = Math.hypot(dx, dy) || 1;
        const nx = -dy / L;
        const ny = dx / L;
        const poly = `M${P(j0.x + nx * j0.w * 0.5, j0.y + ny * j0.w * 0.5)}L${P(j1.x + nx * j1.w * 0.5, j1.y + ny * j1.w * 0.5)}L${P(j1.x - nx * j1.w * 0.5, j1.y - ny * j1.w * 0.5)}L${P(j0.x - nx * j0.w * 0.5, j0.y - ny * j0.w * 0.5)}Z`;
        s.push(part(ctx, [poly, circleD(j0.x, j0.y, j0.w * 0.5)], dim(sleeveCol)));
      }
      const cuff = longSleeve ? sleeveJoints[3] : sleeveJoints[1];
      const prev = longSleeve ? sleeveJoints[2] : sleeveJoints[0];
      const dx = cuff.x - prev.x;
      const dy = cuff.y - prev.y;
      const L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L;
      const ny = dx / L;
      const off = longSleeve ? 5 : 0;
      const cx = cuff.x - (dx / L) * off;
      const cy = cuff.y - (dy / L) * off;
      s.push(line(`M${P(cx + nx * cuff.w * 0.5, cy + ny * cuff.w * 0.5)}L${P(cx - nx * cuff.w * 0.5, cy - ny * cuff.w * 0.5)}`, shadeOf(dim(sleeveCol)), 1.6));
      // A fold at the elbow.
      if (longSleeve) s.push(line(`M${P(a.ex + nx * 4, a.ey + ny * 4)}q${P(-(dx / L) * 4, -(dy / L) * 4)} ${P(-nx * 6, -ny * 6)}`, shadeOf(dim(sleeveCol)), 1.3));
    }
    if (!far && rig.accessory === 'watch') {
      s.push(part(ctx, [limbD([{ x: a.wx - (a.wx - a.ex) * 0.12, y: a.wy - (a.wy - a.ey) * 0.12, w: 12 }, { x: a.wx - (a.wx - a.ex) * 0.04, y: a.wy - (a.wy - a.ey) * 0.04, w: 12 }])], '#2b2b33', { noShade: true, lw: 1.6 }));
    }
    s.push(handSvg(ctx, a.wx, a.wy, a.foreDeg, hand, dim(skin), dim(skinShade), k));
    return s.join('');
  };

  // ---- hair behind everything ----
  const headX = side ? 6 : 0;
  const head = headGeom(rig, view, headX, T, hh, hs, t);
  if (!(view === 'back' && rig.hair.style === 'ponytail')) out.push(hairBack(ctx, rig, head, view));
  if (top.style === 'hoodie' && !side) out.push(hoodBack(ctx, top.color, head, sw, Y));

  // ---- back arm ----
  out.push(drawArm(backShX, backArm, side ? hands[0] : hands[0], true));

  // ---- legs + shoes ----
  out.push(legsSvg(ctx, rig, { Y, k, w, hipsW, view, t, phase, walking, side, back }));

  // ---- neck ----
  const neckW = 12.5 * hs * Math.sqrt(w);
  const nX = side ? 2 : t * 4;
  out.push(part(ctx, [`M${P(nX - neckW, Y.chin - 14)}L${P(nX + neckW, Y.chin - 14)}L${P(nX + neckW * 1.15, Y.shoulder + 6)}L${P(nX - neckW * 1.15, Y.shoulder + 6)}Z`], skin, { shade: skinShade }));
  out.push(`<path d="M${P(nX - neckW, Y.chin - 6)}Q${P(nX, Y.chin + 6)} ${P(nX + neckW, Y.chin - 6)}L${P(nX + neckW, Y.chin + 1)}Q${P(nX, Y.chin + 10)} ${P(nX - neckW, Y.chin + 1)}Z" fill="${skinShade}"/>`);

  // ---- torso + clothing ----
  out.push(torsoSvg(ctx, rig, { Y, w, sw, hipsW, view, t, side, back, k }));

  // ---- head ----
  out.push(headSvg(ctx, rig, head, { view, expr, state, hs, t }));

  // ---- front arm on top ----
  if (!back) out.push(drawArm(frontShX, frontArm, hands[1], false));
  else out.splice(3, 0, drawArm(frontShX, frontArm, hands[1], false));

  const x = Number(state.x) || 0;
  const y = Number(state.y) || 0;
  const s = Number(state.scale) || 1;
  const shadow = `<ellipse cx="0" cy="0" rx="${n1(side ? 46 : 58 * w)}" ry="9" fill="#000000" opacity="0.22"/>`;
  return `<g transform="translate(${n1(x)} ${n1(y)}) scale(${n1(s * face)} ${n1(s)})">${shadow}${out.join('')}</g>`;
}

// ---------------------------------------------------------------- hands

/**
 * A hand at the wrist (wx, wy), pointing along the forearm angle. Drawn in a
 * local frame where the fingers point down (+y) and the thumb is on +x.
 */
export function handSvg(ctx, wx, wy, foreDeg, poseName, skin, shade, k = 1) {
  const pose = HAND_POSES.includes(poseName) ? poseName : 'relaxed';
  const s = Math.max(0.85, Math.min(1.15, k));
  const ds = [];
  const extra = [];
  const crease = mixHex(skin, OUTLINE, 0.45);
  const finger = (x0, y0, ang, len, wd) => {
    const x1 = x0 + Math.sin(rad(ang)) * len;
    const y1 = y0 + Math.cos(rad(ang)) * len;
    ds.push(limbD([{ x: x0, y: y0, w: wd }, { x: x1, y: y1, w: wd * 0.9 }]));
  };
  const palm = (h = 12) => ds.push(smoothClosed([[-6.5, -1.5], [6.5, -1.5], [7.8, h * 0.55], [6.6, h + 1], [-6.4, h + 1], [-7.4, h * 0.5]]));
  if (pose === 'relaxed') {
    palm();
    [-4.4, -1.5, 1.4, 4.2].forEach((x, i) => finger(x, 11, -4 + i * 2, [9, 11, 10.5, 8][i], 3.6));
    finger(5.6, 4, 14, 8.5, 4.2);
    extra.push(line('M-3 13.5L-3 19M0 13.5L0 20.5M2.9 13.5L2.9 19', crease, 0.9));
  } else if (pose === 'open') {
    palm(11);
    [-5, -1.7, 1.6, 4.8].forEach((x, i) => finger(x, 10, [-16, -5, 5, 16][i], [10, 12.5, 12, 9.5][i], 3.6));
    finger(6.8, 3, 62, 10, 4.2);
  } else if (pose === 'fist' || pose === 'point' || pose === 'thumb' || pose === 'peace') {
    ds.push(smoothClosed([[-7, -1], [7, -1], [8.6, 7], [7.6, 15], [-7.6, 15], [-8.6, 7]]));
    if (pose === 'point') finger(-3.3, 12, -2, 14, 3.6);
    if (pose === 'peace') {
      finger(-3.6, 12, -10, 13, 3.6);
      finger(0, 12, 6, 13.5, 3.6);
    }
    if (pose === 'thumb') finger(7, 5, 92, 11, 4.4);
    else finger(5.5, 5, 30, 7, 4.2);
    extra.push(line('M-6 14.6Q-4.5 16.5 -3 14.6Q-1.5 16.5 0 14.6Q1.5 16.5 3 14.6Q4.5 16.5 6 14.6', crease, 0.9));
    extra.push(line('M-6.5 8.5L4 8.5', crease, 0.9));
  }
  const tf = `translate(${n1(wx)} ${n1(wy)}) rotate(${n1(-foreDeg)}) scale(${n1(s)})`;
  return part(ctx, ds, skin, { shade, transform: tf, lw: 1.9, k: 2.2 }) + `<g transform="${tf}">${extra.join('')}</g>`;
}

// ---------------------------------------------------------------- legs

function legsSvg(ctx, rig, o) {
  const { Y, w, hipsW, side, back, walking, phase, t } = o;
  const bottom = rig.outfit.bottom;
  const top = rig.outfit.top;
  const skin = rig.skin;
  const bStyle = bottom.style || 'pants';
  const out = [];
  const legLen1 = Y.knee - Y.hip;
  const legLen2 = Y.ankle - Y.knee;
  const L1 = Math.abs(-100 * o.k - -190 * o.k);
  const L2 = Math.abs(-13 - -100 * o.k);

  const legs = [-1, 1].map((sd) => {
    let hx;
    let kx;
    let ky;
    let ax;
    let ay;
    let lift = 0;
    if (side || walking) {
      const ph = phase + (sd > 0 ? 0 : Math.PI);
      const thigh = walking ? Math.sin(ph) * 19 * (rig.acting?.walk === 'swagger' ? 1.1 : rig.acting?.walk === 'shuffle' ? 0.6 : 1) : sd * 3;
      const bend = walking ? 4 + Math.max(0, Math.sin(ph + 1.4)) * 30 : 4;
      hx = side ? sd * 2 : sd * 16 * w * hipsW;
      kx = hx + Math.sin(rad(thigh)) * L1;
      ky = Y.hip + Math.cos(rad(thigh)) * L1;
      ax = kx + Math.sin(rad(thigh - bend)) * L2;
      ay = ky + Math.cos(rad(thigh - bend)) * L2;
      lift = Math.max(0, ay - Y.ankle);
      ay = Math.min(ay, Y.ankle);
      lift = walking ? Math.max(0, Math.sin(ph + 1.2)) * 4 : 0;
      ay -= lift;
    } else {
      hx = sd * 16.5 * w * hipsW;
      kx = sd * 15.5 * w;
      ky = Y.knee;
      ax = sd * 17 * w;
      ay = Y.ankle;
    }
    return { sd, hx, kx, ky, ax, ay, lift };
  });
  void legLen1;
  void legLen2;

  // Far leg first.
  const order = side || walking ? [...legs].sort((a, b) => (a.sd > b.sd ? -1 : 1)) : legs;
  const pantsCol = bottom.color;
  const showSkinLegs = bStyle === 'shorts' || bStyle === 'skirt' || top.style === 'dress';
  for (const L of order) {
    const far = (side || walking) && L.sd > 0;
    const dim = (c) => (far ? mixHex(c, '#2a1d4d', 0.18) : c);
    const joints = [
      { x: L.hx, y: Y.hip, w: 31 * w * hipsW },
      { x: (L.hx + L.kx) / 2, y: (Y.hip + L.ky) / 2, w: 26 * w },
      { x: L.kx, y: L.ky, w: 19.5 },
      { x: L.kx + (L.ax - L.kx) * 0.3, y: L.ky + (L.ay - L.ky) * 0.3, w: 20.5 },
      { x: L.ax, y: L.ay - 2, w: 12.5 },
    ];
    if (showSkinLegs) out.push(part(ctx, [limbD(joints)], dim(skin), { shade: dim(skinShadeOf(skin)) }));
    if (!showSkinLegs || bStyle === 'shorts') {
      const pj = joints.map((j, i) => ({ ...j, w: j.w + [6, 6, 7, 6, 9][i] }));
      const fit = bStyle === 'jeans' ? 0.94 : 1;
      let pantsJoints = pj.map((j) => ({ ...j, w: j.w * fit }));
      if (bStyle === 'shorts') pantsJoints = [pj[0], pj[1], { ...pj[2], y: pj[2].y - 6, w: pj[2].w + 3 }];
      out.push(part(ctx, [limbD(pantsJoints)], dim(pantsCol)));
      const sh = shadeOf(dim(pantsCol));
      if (bStyle !== 'shorts') {
        // Knee and hem folds.
        out.push(line(`M${P(L.kx - 6, L.ky - 2)}q4 3 9 1`, sh, 1.3));
        out.push(line(`M${P(L.ax - 9, L.ay - 9)}q9 3 18 0`, sh, 1.4));
        if (bStyle === 'jeans' && !back) out.push(line(`M${P(L.hx + L.sd * 6, Y.hip + 4)}L${P(L.kx + L.sd * 6, L.ky)}L${P(L.ax + L.sd * 6, L.ay - 10)}`, mixHex(dim(pantsCol), '#f3d36b', 0.35), 0.9, ' stroke-dasharray="2 2.5"'));
      } else {
        out.push(line(`M${P(L.kx - 13, L.ky - 9)}q13 3 26 0`, sh, 1.4));
      }
    }
    out.push(shoeSvg(ctx, rig, L.ax, L.ay, o.view, L.sd, far, t));
  }

  // Seat / crotch piece joins the legs under the top.
  if (!showSkinLegs || bStyle === 'shorts') {
    const hw = 36 * w * hipsW;
    const d = side
      ? `M${P(-17 * w, Y.waist + 4)}L${P(17 * w, Y.waist + 4)}Q${P(22 * w, Y.hip)} ${P(14 * w, Y.hip + 22)}L${P(-14 * w, Y.hip + 22)}Q${P(-24 * w, Y.hip)} ${P(-17 * w, Y.waist + 4)}Z`
      : `M${P(-hw + 2, Y.waist + 4)}L${P(hw - 2, Y.waist + 4)}Q${P(hw + 2, Y.hip - 6)} ${P(hw - 1, Y.hip + 16)}L${P(3, Y.hip + 22)}L${P(-3, Y.hip + 22)}L${P(-hw + 1, Y.hip + 16)}Q${P(-hw - 2, Y.hip - 6)} ${P(-hw + 2, Y.waist + 4)}Z`;
    out.push(part(ctx, [d], pantsCol));
    if (!side && !back) out.push(line(`M${P(0, Y.waist + 10)}L${P(0, Y.hip + 14)}`, shadeOf(pantsCol), 1.3));
    if (back && !side) {
      out.push(line(`M${P(-hw * 0.75, Y.hip - 6)}l${P(hw * 0.5, 0)}l0 12q${P(-hw * 0.25, 4)} ${P(-hw * 0.5, 0)}Z`, shadeOf(pantsCol), 1.3));
      out.push(line(`M${P(hw * 0.25, Y.hip - 6)}l${P(hw * 0.5, 0)}l0 12q${P(-hw * 0.25, 4)} ${P(-hw * 0.5, 0)}Z`, shadeOf(pantsCol), 1.3));
    }
  }
  if (bStyle === 'skirt' && top.style !== 'dress') {
    const hw = 34 * w * hipsW;
    const hem = Y.knee - 8;
    const d = `M${P(-hw + 4, Y.waist + 2)}L${P(hw - 4, Y.waist + 2)}L${P(hw + 14, hem)}Q${P(0, hem + 8)} ${P(-hw - 14, hem)}Z`;
    out.push(part(ctx, [d], bottom.color));
    out.push(line(`M${P(-hw * 0.4, Y.hip)}L${P(-hw * 0.55, hem + 2)}M${P(hw * 0.35, Y.hip)}L${P(hw * 0.5, hem + 2)}`, shadeOf(bottom.color), 1.3));
  }
  return out.join('');
}

function shoeSvg(ctx, rig, ax, ay, view, sd, far, t) {
  const shoes = rig.outfit.shoes;
  const style = shoes.style || 'sneakers';
  const col = far ? mixHex(shoes.color, '#2a1d4d', 0.18) : shoes.color;
  const sole = style === 'sneakers' ? '#f4f1ea' : mixHex(col, OUTLINE, 0.5);
  const y0 = Math.min(0, ay + 13);
  const out = [];
  if (view === 'side' || view === 'three' && false) {
    const h = style === 'boots' ? 26 : 15;
    const d = `M${P(ax - 12, y0)}L${P(ax + 28, y0)}Q${P(ax + 30, y0 - 10)} ${P(ax + 16, y0 - 12)}L${P(ax + 7, y0 - h)}L${P(ax - 10, y0 - h)}Q${P(ax - 14, y0 - 6)} ${P(ax - 12, y0)}Z`;
    out.push(part(ctx, [d], col, { lw: 2.3 }));
    out.push(`<path d="M${P(ax - 10, y0)}L${P(ax + 24, y0)}L${P(ax + 24, y0 - 3.5)}L${P(ax - 10, y0 - 3.5)}Z" fill="${sole}" stroke="${OUTLINE}" stroke-width="1.6"/>`);
    if (style === 'sneakers') out.push(line(`M${P(ax + 2, y0 - 11)}l5 3M${P(ax - 1, y0 - 8)}l5 3`, sole, 1.4));
  } else {
    // Front / three-quarter: toe box toward the camera, turned toward facing.
    const turn = view === 'back' ? 0 : t * 10 + 2;
    const h = style === 'boots' ? 24 : 13;
    const cx = ax + turn * 0.6 + sd * 1.5;
    const d = `M${P(cx - 13, y0)}L${P(cx + 14 + turn, y0)}Q${P(cx + 17 + turn, y0 - 8)} ${P(cx + 8, y0 - h + 1)}L${P(cx - 8, y0 - h - 1)}Q${P(cx - 15, y0 - 8)} ${P(cx - 13, y0)}Z`;
    out.push(part(ctx, [d], col, { lw: 2.3 }));
    out.push(`<path d="M${P(cx - 13, y0)}L${P(cx + 14 + turn, y0)}L${P(cx + 14.5 + turn, y0 - 4)}L${P(cx - 13.5, y0 - 4)}Z" fill="${sole}" stroke="${OUTLINE}" stroke-width="1.5"/>`);
    if (style === 'sneakers' && view !== 'back') out.push(line(`M${P(cx - 3, y0 - 10)}l6 0M${P(cx - 3.5, y0 - 7.5)}l7 0`, sole, 1.2));
  }
  return out.join('');
}

// ---------------------------------------------------------------- torso

function torsoSvg(ctx, rig, o) {
  const { Y, w, sw, hipsW, side, back, t } = o;
  const top = rig.outfit.top;
  const style = top.style;
  const col = top.color;
  const acc = top.accent;
  const sh = shadeOf(col);
  const out = [];
  const ww = 33 * w * (rig.build.waist || 1);
  const hw = 37 * w * hipsW;
  const swt = sw * (1 - t * 0.12);
  let hem = Y.hip + 8;
  if (style === 'jacket') hem = Y.hip + 12;
  if (style === 'suit') hem = Y.hip + 20;
  if (style === 'coat') hem = Y.knee + 6;
  if (style === 'dress') hem = Y.knee - 4;
  const flare = style === 'dress' ? 26 * w : style === 'coat' ? 14 * w : 2;
  const cx = t * 3;
  let d;
  if (side) {
    const fr = 27 * w;
    const bk = 22 * w;
    d = `M${P(-6, Y.shoulder - 4)}Q${P(8, Y.shoulder - 6)} ${P(fr * 0.7, Y.shoulder + 4)}Q${P(fr + 3, Y.chest - 4)} ${P(fr, Y.chest + 14)}Q${P(fr - 6, Y.waist)} ${P(fr - 5 + flare, hem)}Q${P(0, hem + 4)} ${P(-bk - flare, hem)}Q${P(-bk - 3, Y.waist)} ${P(-bk, Y.chest)}Q${P(-bk, Y.shoulder)} ${P(-6, Y.shoulder - 4)}Z`;
  } else {
    const nw = 12;
    d = `M${P(cx - nw, Y.shoulder - 6)}Q${P(cx - swt * 0.7, Y.shoulder - 6)} ${P(cx - swt, Y.shoulder + 9)}C${P(cx - swt - 2, Y.chest)} ${P(cx - ww - 2, Y.waist - 22)} ${P(cx - ww, Y.waist)}Q${P(cx - hw - 3, (Y.waist + Y.hip) / 2)} ${P(cx - hw - flare, hem)}Q${P(cx, hem + 5)} ${P(cx + hw + flare, hem)}Q${P(cx + hw + 3, (Y.waist + Y.hip) / 2)} ${P(cx + ww, Y.waist)}C${P(cx + ww + 2, Y.waist - 22)} ${P(cx + swt + 2, Y.chest)} ${P(cx + swt, Y.shoulder + 9)}Q${P(cx + swt * 0.7, Y.shoulder - 6)} ${P(cx + nw, Y.shoulder - 6)}Z`;
  }
  out.push(part(ctx, [d], col, { k: 6 }));

  const fold = (dd, c = sh, wd = 1.4) => out.push(line(dd, c, wd));
  if (side) {
    if (style === 'hoodie') out.push(part(ctx, [`M${P(-22 * w, Y.shoulder - 2)}Q${P(-30 * w, Y.shoulder - 40)} ${P(-8, Y.shoulder - 28)}L${P(2, Y.shoulder - 4)}Z`], col));
    if (style === 'jacket' || style === 'coat' || style === 'suit') fold(`M${P(18 * w, Y.shoulder + 6)}L${P(22 * w, Y.chest + 30)}`, sh, 1.6);
    fold(`M${P(-8, Y.waist + 6)}q8 4 18 0`);
    return out.join('');
  }
  if (back) {
    fold(`M${P(cx, Y.shoulder + 8)}L${P(cx, hem - 6)}`, sh, 1.1);
    fold(`M${P(cx - ww + 6, Y.waist + 4)}q${P(ww - 6, 6)} ${P(2 * ww - 12, 0)}`);
    if (style === 'hoodie') out.push(part(ctx, [`M${P(cx - 24, Y.shoulder - 6)}Q${P(cx, Y.shoulder - 14)} ${P(cx + 24, Y.shoulder - 6)}Q${P(cx + 20, Y.shoulder + 40)} ${P(cx, Y.shoulder + 44)}Q${P(cx - 20, Y.shoulder + 40)} ${P(cx - 24, Y.shoulder - 6)}Z`], mixHex(col, '#ffffff', 0.05)));
    if (style === 'coat') out.push(part(ctx, [`M${P(cx - ww - 2, Y.waist - 4)}L${P(cx + ww + 2, Y.waist - 4)}L${P(cx + ww + 2, Y.waist + 6)}L${P(cx - ww - 2, Y.waist + 6)}Z`], mixHex(col, OUTLINE, 0.3), { noShade: true, lw: 1.5 }));
    return out.join('');
  }

  const neckY = Y.shoulder - 6;
  // Common folds: under the chest and at the waist.
  fold(`M${P(cx - ww * 0.8, Y.waist - 8)}q${P(ww * 0.3, 5)} ${P(ww * 0.6, 2)}`);
  fold(`M${P(cx + ww * 0.25, Y.waist + 6)}q${P(ww * 0.3, 4)} ${P(ww * 0.55, -1)}`);
  fold(`M${P(cx - swt + 8, Y.shoulder + 20)}q6 12 4 26`, sh, 1.2);

  if (style === 'tee' || style === 'sweater' || style === 'tank') {
    if (style === 'tank') {
      out.push(part(ctx, [`M${P(cx - 14, neckY + 2)}Q${P(cx, neckY + 34)} ${P(cx + 14, neckY + 2)}Z`], rig.skin, { shade: skinShadeOf(rig.skin), lw: 1.8 }));
      out.push(part(ctx, [`M${P(cx - swt + 2, Y.shoulder + 8)}Q${P(cx - swt + 6, Y.shoulder + 24)} ${P(cx - swt + 14, Y.shoulder + 34)}L${P(cx - swt + 6, Y.shoulder + 52)}L${P(cx - swt - 1, Y.shoulder + 30)}Z`], rig.skin, { shade: skinShadeOf(rig.skin), lw: 1.4 }));
      out.push(part(ctx, [`M${P(cx + swt - 2, Y.shoulder + 8)}Q${P(cx + swt - 6, Y.shoulder + 24)} ${P(cx + swt - 14, Y.shoulder + 34)}L${P(cx + swt - 6, Y.shoulder + 52)}L${P(cx + swt + 1, Y.shoulder + 30)}Z`], rig.skin, { shade: skinShadeOf(rig.skin), lw: 1.4 }));
    } else {
      const band = style === 'sweater' ? mixHex(col, OUTLINE, 0.18) : mixHex(col, acc, 0.35);
      out.push(part(ctx, [`M${P(cx - 13, neckY)}Q${P(cx, neckY + 15)} ${P(cx + 13, neckY)}L${P(cx + 10, neckY - 3)}Q${P(cx, neckY + 9)} ${P(cx - 10, neckY - 3)}Z`], band, { lw: 1.6, noShade: true }));
      if (style === 'sweater') {
        out.push(part(ctx, [`M${P(cx - hw - 1, Y.hip)}Q${P(cx, Y.hip + 6)} ${P(cx + hw + 1, Y.hip)}L${P(cx + hw + 2, Y.hip + 9)}Q${P(cx, Y.hip + 14)} ${P(cx - hw - 2, Y.hip + 9)}Z`], band, { lw: 1.6 }));
        for (let i = -3; i <= 3; i += 1) fold(`M${P(cx + i * 8, Y.hip + 4)}l0 7`, mixHex(band, OUTLINE, 0.3), 0.9);
      } else if (acc) {
        // Simple chest graphic: a stripe.
        out.push(`<path d="M${P(cx - swt + 10, Y.chest - 2)}L${P(cx + swt - 10, Y.chest - 2)}L${P(cx + swt - 11, Y.chest + 5)}L${P(cx - swt + 11, Y.chest + 5)}Z" fill="${acc}" opacity="0.9"/>`);
      }
    }
  } else if (style === 'hoodie') {
    out.push(part(ctx, [`M${P(cx - 22, neckY - 4)}Q${P(cx, neckY + 22)} ${P(cx + 22, neckY - 4)}Q${P(cx + 24, neckY + 12)} ${P(cx, neckY + 22)}Q${P(cx - 24, neckY + 12)} ${P(cx - 22, neckY - 4)}Z`], mixHex(col, OUTLINE, 0.1), { lw: 1.8 }));
    out.push(line(`M${P(cx - 6, neckY + 14)}L${P(cx - 7, neckY + 44)}M${P(cx + 6, neckY + 14)}L${P(cx + 7, neckY + 40)}`, acc, 2));
    out.push(`<circle cx="${n1(cx - 7)}" cy="${n1(neckY + 45)}" r="1.8" fill="${OUTLINE}"/><circle cx="${n1(cx + 7)}" cy="${n1(neckY + 41)}" r="1.8" fill="${OUTLINE}"/>`);
    out.push(part(ctx, [`M${P(cx - 24, Y.waist + 2)}L${P(cx + 24, Y.waist + 2)}L${P(cx + 30, Y.hip - 2)}L${P(cx - 30, Y.hip - 2)}Z`], mixHex(col, OUTLINE, 0.08), { lw: 1.7 }));
    fold(`M${P(cx - 24, Y.waist + 3)}Q${P(cx - 20, Y.hip - 8)} ${P(cx - 30, Y.hip - 3)}M${P(cx + 24, Y.waist + 3)}Q${P(cx + 20, Y.hip - 8)} ${P(cx + 30, Y.hip - 3)}`, OUTLINE, 1.4);
    out.push(part(ctx, [`M${P(cx - hw - 1, Y.hip)}Q${P(cx, Y.hip + 6)} ${P(cx + hw + 1, Y.hip)}L${P(cx + hw + 2, Y.hip + 9)}Q${P(cx, Y.hip + 14)} ${P(cx - hw - 2, Y.hip + 9)}Z`], mixHex(col, OUTLINE, 0.14), { lw: 1.6 }));
  } else if (style === 'jacket' || style === 'suit' || style === 'coat') {
    const inner = style === 'suit' ? '#f2f4f3' : acc;
    const vBottom = style === 'jacket' ? Y.waist + 4 : Y.chest + 22;
    out.push(part(ctx, [`M${P(cx - 12, neckY)}L${P(cx + 12, neckY)}L${P(cx + (style === 'jacket' ? 8 : 4), vBottom)}L${P(cx - (style === 'jacket' ? 8 : 4), vBottom)}Z`], inner, { lw: 1.6 }));
    if (style === 'suit') {
      out.push(part(ctx, [`M${P(cx - 3.5, neckY + 6)}L${P(cx + 3.5, neckY + 6)}L${P(cx + 5, Y.chest + 14)}L${P(cx, Y.chest + 22)}L${P(cx - 5, Y.chest + 14)}Z`], acc === '#f2f4f3' ? '#7b2f3a' : acc, { lw: 1.4 }));
    }
    // Collar / lapels.
    const lap = mixHex(col, OUTLINE, style === 'suit' ? 0.12 : 0.08);
    out.push(part(ctx, [`M${P(cx - 13, neckY - 2)}L${P(cx - 22, neckY + 6)}L${P(cx - 14, neckY + 20)}L${P(cx - 20, neckY + 26)}L${P(cx - 5, Y.chest + 22)}L${P(cx - 8, neckY + 4)}Z`], lap, { lw: 1.7 }));
    out.push(part(ctx, [`M${P(cx + 13, neckY - 2)}L${P(cx + 22, neckY + 6)}L${P(cx + 14, neckY + 20)}L${P(cx + 20, neckY + 26)}L${P(cx + 5, Y.chest + 22)}L${P(cx + 8, neckY + 4)}Z`], lap, { lw: 1.7 }));
    out.push(line(style === 'jacket' ? `M${P(cx - 8, Y.chest + 22)}L${P(cx - 8, Y.waist + 4)}L${P(cx, Y.waist + 8)}L${P(cx, hem - 2)}M${P(cx + 8, Y.chest + 22)}L${P(cx + 8, Y.waist + 4)}L${P(cx, Y.waist + 8)}` : `M${P(cx - 4, Y.chest + 22)}L${P(cx - 4, hem - 2)}M${P(cx + 4, Y.chest + 22)}L${P(cx + 4, hem - 2)}`, OUTLINE, 1.7));
    if (style === 'jacket') {
      out.push(line(`M${P(cx, Y.waist + 9)}L${P(cx, hem - 3)}`, '#c9c3bd', 1, ' stroke-dasharray="1.5 1.5"'));
      fold(`M${P(cx - swt + 14, Y.chest + 6)}l12 0`, OUTLINE, 1.3);
      fold(`M${P(cx + ww - 4, Y.waist + 6)}l-13 0`, OUTLINE, 1.3);
    } else {
      const bx = style === 'coat' ? 9 : 2;
      for (const by of style === 'coat' ? [Y.chest + 28, Y.waist + 2, Y.hip - 4] : [Y.waist - 2, Y.waist + 16]) {
        out.push(`<circle cx="${n1(cx + bx)}" cy="${n1(by)}" r="2.3" fill="${mixHex(col, OUTLINE, 0.5)}"/>`);
        if (style === 'coat') out.push(`<circle cx="${n1(cx - bx)}" cy="${n1(by)}" r="2.3" fill="${mixHex(col, OUTLINE, 0.5)}"/>`);
      }
      if (style === 'suit') out.push(`<path d="M${P(cx - swt + 12, Y.chest - 2)}l10 0l-1 4l-8 0Z" fill="${acc}"/>`);
      if (style === 'coat') {
        out.push(part(ctx, [`M${P(cx - ww - 3, Y.waist - 4)}L${P(cx + ww + 3, Y.waist - 4)}L${P(cx + ww + 3, Y.waist + 6)}L${P(cx - ww - 3, Y.waist + 6)}Z`], mixHex(col, OUTLINE, 0.3), { noShade: true, lw: 1.5 }));
        out.push(`<rect x="${n1(cx - 5)}" y="${n1(Y.waist - 5)}" width="10" height="12" rx="1.5" fill="none" stroke="#d9a74a" stroke-width="2"/>`);
        out.push(line(`M${P(cx, Y.hip + 20)}L${P(cx, hem - 1)}`, OUTLINE, 1.6));
      }
    }
  } else if (style === 'dress') {
    out.push(part(ctx, [`M${P(cx - 14, neckY)}Q${P(cx, neckY + 22)} ${P(cx + 14, neckY)}Z`], rig.skin, { shade: skinShadeOf(rig.skin), lw: 1.6 }));
    out.push(part(ctx, [`M${P(cx - ww - 1, Y.waist - 3)}L${P(cx + ww + 1, Y.waist - 3)}L${P(cx + ww + 2, Y.waist + 5)}L${P(cx - ww - 2, Y.waist + 5)}Z`], acc, { lw: 1.6, noShade: true }));
    fold(`M${P(cx - hw * 0.5, Y.hip - 6)}L${P(cx - hw * 0.75 - flare * 0.5, hem - 2)}M${P(cx + hw * 0.2, Y.hip - 2)}L${P(cx + hw * 0.35 + flare * 0.3, hem - 1)}M${P(cx + hw * 0.65, Y.hip - 6)}L${P(cx + hw + flare * 0.6, hem - 3)}`, sh, 1.4);
  }

  if (rig.accessory === 'scarf') {
    const sc = '#c8553d';
    out.push(part(ctx, [`M${P(cx - 22, neckY - 4)}Q${P(cx, neckY + 10)} ${P(cx + 22, neckY - 4)}L${P(cx + 22, neckY + 8)}Q${P(cx, neckY + 22)} ${P(cx - 22, neckY + 8)}Z`, `M${P(cx + 8, neckY + 10)}L${P(cx + 18, neckY + 62)}L${P(cx + 4, neckY + 64)}L${P(cx, neckY + 12)}Z`], sc, { lw: 2 }));
    out.push(line(`M${P(cx + 6, neckY + 50)}l12 -1M${P(cx + 5, neckY + 40)}l11 -1`, mixHex(sc, '#ffffff', 0.4), 2));
  }
  if (rig.accessory === 'bag') {
    out.push(line(`M${P(cx - swt + 10, Y.shoulder + 2)}L${P(cx + hw - 2, Y.hip - 6)}`, OUTLINE, 5));
    out.push(line(`M${P(cx - swt + 10, Y.shoulder + 2)}L${P(cx + hw - 2, Y.hip - 6)}`, '#55505e', 3.2));
    out.push(part(ctx, [`M${P(cx + hw - 12, Y.hip - 8)}L${P(cx + hw + 12, Y.hip - 8)}L${P(cx + hw + 11, Y.hip + 16)}L${P(cx + hw - 11, Y.hip + 16)}Z`], '#4a4654', { lw: 2 }));
    out.push(line(`M${P(cx + hw - 12, Y.hip - 2)}L${P(cx + hw + 12, Y.hip - 2)}`, OUTLINE, 1.4));
  }
  return out.join('');
}

function hoodBack(ctx, col, head, sw, Y) {
  const cx = head.cx;
  return part(ctx, [`M${P(cx - 30, Y.shoulder + 4)}Q${P(cx - 34, Y.shoulder - 26)} ${P(cx, Y.shoulder - 28)}Q${P(cx + 34, Y.shoulder - 26)} ${P(cx + 30, Y.shoulder + 4)}Z`], mixHex(col, OUTLINE, 0.12));
}

// ---------------------------------------------------------------- head

function headGeom(rig, view, cx, T, hh, hs, t) {
  const [wm, jaw, chin] = FACE_SHAPES[rig.face?.shape] || FACE_SHAPES.oval;
  const hw = 31 * hs * wm;
  const H = rig.face?.shape === 'long' ? hh * 1.04 : hh;
  return { cx, T, hh: H, hw, hwL: hw * (1 + 0.05 * t), hwR: hw * (1 - 0.08 * t), jaw, chin, chinX: cx + t * hw * 0.2, t, hs, view };
}

function headPathFront(h) {
  const { cx, T, hh, hwL, hwR, jaw, chin, chinX } = h;
  const y1 = T + hh * 0.42;
  const y2 = T + hh * 0.7;
  const yc = T + hh;
  return `M${P(cx, T)}C${P(cx + hwR * 0.58, T)} ${P(cx + hwR, T + hh * 0.16)} ${P(cx + hwR, y1)}C${P(cx + hwR, y2 - hh * 0.06)} ${P(cx + hwR * jaw, y2 + hh * 0.1)} ${P(chinX + hwR * chin, yc - hh * 0.05)}Q${P(chinX, yc + hh * 0.02)} ${P(chinX - hwL * chin, yc - hh * 0.05)}C${P(cx - hwL * jaw, y2 + hh * 0.1)} ${P(cx - hwL, y2 - hh * 0.06)} ${P(cx - hwL, y1)}C${P(cx - hwL, T + hh * 0.16)} ${P(cx - hwL * 0.58, T)} ${P(cx, T)}Z`;
}

function headPathSide(h, mouthOpen = 0) {
  const { cx, T, hh, hw } = h;
  const nose = { button: 1.1, straight: 1.17, broad: 1.12, pointed: 1.24, small: 1.07 }[h.nose] || 1.14;
  const drop = mouthOpen * 5 * h.hs;
  const f = (x, y) => P(cx + hw * x, T + hh * y);
  return `M${f(-0.2, 0)}C${f(0.45, -0.02)} ${f(0.92, 0.12)} ${f(0.93, 0.36)}Q${f(1.0, 0.44)} ${f(0.96, 0.5)}Q${f(nose - 0.04, 0.6)} ${f(nose, 0.66)}Q${f(nose - 0.02, 0.71)} ${f(0.96, 0.71)}Q${f(1.0, 0.75)} ${f(0.99, 0.78)}L${P(cx + hw * 0.93, T + hh * 0.81 + drop * 0.5)}Q${P(cx + hw * 0.99, T + hh * 0.84 + drop)} ${P(cx + hw * 0.95, T + hh * 0.88 + drop)}Q${P(cx + hw * 0.92, T + hh * 0.995 + drop)} ${P(cx + hw * 0.6, T + hh * 0.99 + drop)}Q${f(0.15, 0.98)} ${f(-0.2, 0.86)}Q${f(-0.55, 0.84)} ${f(-0.72, 0.78)}C${f(-1.12, 0.62)} ${f(-1.1, 0.1)} ${f(-0.2, 0)}Z`;
}

function headSvg(ctx, rig, h, { view, expr, state, hs, t }) {
  const skin = rig.skin;
  const skinShade = skinShadeOf(skin);
  const out = [];
  const hc = rig.hair.color;
  const faceCfg = rig.face || {};
  h.nose = faceCfg.nose;
  const mouth = state.mouth || {};
  const open = clamp(mouth.open || 0, 0, 1);
  const shape = ['rest', 'A', 'E', 'O', 'U', 'M', 'F'].includes(mouth.shape) ? mouth.shape : 'rest';
  const { cx, T, hh, hw } = h;
  const eyeY = T + hh * 0.54;
  const earY = eyeY + hh * 0.02;

  if (view === 'side') {
    // Ear, head, then features on the profile.
    const d = headPathSide(h, shape === 'rest' || shape === 'M' ? 0 : open);
    out.push(earSvg(ctx, cx - hw * 0.08, earY, hs, skin, skinShade, rig));
    out.push(part(ctx, [d], skin, { shade: skinShade, k: 5 }).replace('<g>', '<g>'));
    out.push(earSvg(ctx, cx - hw * 0.08, earY, hs, skin, skinShade, rig));
    out.push(facialHairSvg(ctx, rig, h, 'side', d));
    // Eye: a wedge with the iris at the front.
    const ex = cx + hw * 0.62;
    const blink = clamp(state.blink || 0, 0, 1);
    const top = expr.top * (1 - blink);
    const eh = 5.6 * hs;
    if (top * eh < 1) {
      out.push(line(`M${P(ex - 5, eyeY)}Q${P(ex, eyeY + 2)} ${P(ex + 5, eyeY)}`, OUTLINE, 2));
    } else {
      const eid = ctx.id();
      const eyeD = `M${P(ex - 5.5, eyeY)}Q${P(ex + 1, eyeY - eh * 1.6 * top)} ${P(ex + 5.5, eyeY - eh * 0.5 * top)}L${P(ex + 4.5, eyeY + eh * 0.5 * expr.bot)}Q${P(ex, eyeY + eh * 1.1 * expr.bot)} ${P(ex - 5.5, eyeY)}Z`;
      out.push(`<clipPath id="${eid}"><path d="${eyeD}"/></clipPath><path d="${eyeD}" fill="#fbfaf7"/><g clip-path="url(#${eid})"><ellipse cx="${n1(ex + 2.4)}" cy="${n1(eyeY)}" rx="3" ry="${n1(eh * 0.95)}" fill="${rig.eyes.color}"/><ellipse cx="${n1(ex + 3)}" cy="${n1(eyeY)}" rx="1.4" ry="${n1(eh * 0.45 * expr.pupil)}" fill="#120d18"/><circle cx="${n1(ex + 1.6)}" cy="${n1(eyeY - 1.8)}" r="1.1" fill="#ffffff"/></g>`);
      out.push(line(`M${P(ex - 5.5, eyeY)}Q${P(ex + 1, eyeY - eh * 1.6 * top)} ${P(ex + 6.5, eyeY - eh * 0.4 * top)}`, OUTLINE, 2.3));
      if (faceCfg.lashes) out.push(line(`M${P(ex + 5.5, eyeY - eh * 0.5 * top)}l3 -2`, OUTLINE, 1.6));
    }
    const [bi, bo] = expr.brow;
    out.push(browPath(ex + 1, eyeY - eh * 1.7 - 4 * hs, -1, 6.5 * hs, bi, bo, hc, faceCfg.brows));
    // Mouth corner and lips.
    const my = T + hh * 0.8;
    if (shape !== 'rest' && shape !== 'M' && open > 0.08) {
      out.push(`<path d="M${P(cx + hw * 0.93, my)}L${P(cx + hw * 0.76, my + 1 + open * 2)}L${P(cx + hw * 0.93, my + open * 5 * hs)}Z" fill="#3a1320"/>`);
    } else {
      out.push(line(`M${P(cx + hw * 0.95, my + 0.6)}L${P(cx + hw * 0.76, my + 0.6 - expr.curve * 0.25)}`, mixHex(skin, OUTLINE, 0.6), 1.7));
    }
    out.push(line(`M${P(cx + hw * 0.98, T + hh * 0.63)}q${P(-3, 2)} ${P(-4, 5)}`, mixHex(skin, OUTLINE, 0.5), 1.3));
    if ((faceCfg.facialHair || 'none') === 'moustache' || faceCfg.facialHair === 'goatee') {
      out.push(part(ctx, [`M${P(cx + hw * 0.98, my - 4)}Q${P(cx + hw * 0.85, my - 7)} ${P(cx + hw * 0.7, my - 3)}Q${P(cx + hw * 0.85, my - 1)} ${P(cx + hw * 0.98, my - 1)}Z`], hc, { lw: 1.3 }));
    }
    out.push(hairFront(ctx, rig, h, 'side'));
    out.push(headwear(ctx, rig, h, 'side', eyeY));
    return out.join('');
  }

  const headD = headPathFront(h);
  if (view === 'back') {
    out.push(earSvg(ctx, cx - hw - 1, earY, hs, skin, skinShade, rig, -1));
    out.push(earSvg(ctx, cx + hw + 1, earY, hs, skin, skinShade, rig, 1));
    out.push(part(ctx, [headD], skin, { shade: skinShade }));
    out.push(hairFront(ctx, rig, h, 'back'));
    if (rig.hair.style === 'ponytail') out.push(hairBack(ctx, rig, h, 'back'));
    out.push(headwear(ctx, rig, h, 'back', eyeY));
    return out.join('');
  }

  // Ears: the far one disappears behind the cheek in three-quarter view.
  if (t < 0.2) out.push(earSvg(ctx, cx + h.hwR + 0.5, earY, hs, skin, skinShade, rig, 1));
  out.push(earSvg(ctx, cx - h.hwL - 0.5 + t * 6, earY, hs, skin, skinShade, rig, -1));
  out.push(part(ctx, [headD], skin, { shade: skinShade, k: 5, lw: 1.9 }));
  out.push(facialHairSvg(ctx, rig, h, view, headD));

  const fcx = cx + t * hw * 0.3;
  const blink = clamp(state.blink || 0, 0, 1);
  const lookX = clamp(state.lookX || 0, -1, 1) + t * 0.5;
  const lookY = (expr.lookY || 0) + (Number(state.lookY) || 0);
  const [ewm, ehm] = EYE_SHAPES[faceCfg.eyes] || EYE_SHAPES.almond;
  for (const dir of [-1, 1]) {
    const far = dir === 1 && t > 0;
    const ew = 7.4 * hs * ewm * (far ? 1 - 0.3 * t : 1 + 0.04 * t);
    const eh = 5.5 * hs * ehm;
    const ex = fcx + dir * hw * 0.41 * (dir === 1 ? 1 - 0.32 * t : 1 + 0.06 * t);
    const asym = expr.asym ? (dir === 1 ? expr.asym : 0) : 0;
    out.push(eyeSvg(ctx, rig, { ex, ey: eyeY, ew, eh, dir, expr, blink, lookX, lookY, asym }));
    let [bi, bo] = expr.brow;
    if (expr.browAsym && dir === 1) {
      bi -= 5;
      bo -= 5;
    }
    out.push(browPath(ex, eyeY - eh * 1.5 - 5 * hs, dir, ew * 1.05, bi, bo, hc, faceCfg.brows));
  }
  // Blush, freckles.
  const light = parseInt(skin.slice(1, 3), 16) / 255;
  const blushA = (0.05 + light * 0.12) + (expr.blush || 0) * (0.4 + light * 0.6);
  for (const dir of [-1, 1]) {
    const bx = fcx + dir * hw * 0.5 * (dir === 1 ? 1 - 0.3 * t : 1);
    out.push(`<ellipse cx="${n1(bx)}" cy="${n1(eyeY + hh * 0.15)}" rx="${n1(6 * hs)}" ry="${n1(3.4 * hs)}" fill="#ff6b6b" opacity="${n1(blushA)}"/>`);
    if (expr.blush) out.push(line(`M${P(bx - 4, eyeY + hh * 0.13)}l2 3M${P(bx - 1, eyeY + hh * 0.13)}l2 3M${P(bx + 2, eyeY + hh * 0.13)}l2 3`, '#c2453d', 0.9));
  }
  if (faceCfg.freckles) {
    const fr = [];
    for (let i = 0; i < 9; i += 1) {
      const fx = fcx + (i - 4) * 3.4 + ((i * 37) % 5) * 0.4;
      const fy = eyeY + hh * 0.1 + ((i * 53) % 7) * 0.6;
      if (Math.abs(i - 4) > 0) fr.push(`<circle cx="${n1(fx)}" cy="${n1(fy)}" r="0.85"/>`);
    }
    out.push(`<g fill="${mixHex(skin, '#6a3e1f', 0.55)}">${fr.join('')}</g>`);
  }
  out.push(noseSvg(rig, fcx + t * hw * 0.14, T + hh * 0.675, hs, t, skin));
  out.push(mouthSvg(ctx, rig, { mx: fcx + t * hw * 0.1, my: T + hh * 0.81, mw: 9 * hs * (1 - 0.16 * t), hs, shape, open, expr, t }));
  if (faceCfg.facialHair === 'moustache' || faceCfg.facialHair === 'goatee' || faceCfg.facialHair === 'beard') {
    const mx = fcx + t * hw * 0.1;
    const my = T + hh * 0.81;
    out.push(part(ctx, [`M${P(mx - 11 * hs, my - 1)}Q${P(mx - 9, my - 8)} ${P(mx, my - 6.5)}Q${P(mx + 9, my - 8)} ${P(mx + 11 * hs, my - 1)}Q${P(mx + 6, my - 3.5)} ${P(mx, my - 3)}Q${P(mx - 6, my - 3.5)} ${P(mx - 11 * hs, my - 1)}Z`], hc, { lw: 1.3 }));
  }
  out.push(hairFront(ctx, rig, h, view));
  out.push(headwear(ctx, rig, h, view, eyeY));
  return out.join('');
}

function earSvg(ctx, x, y, hs, skin, shade, rig, dir = -1) {
  const e = 6 * hs;
  const H = 15 * hs;
  const d = `M${P(x, y - H * 0.55)}Q${P(x + dir * e * 1.4, y - H * 0.7)} ${P(x + dir * e * 1.2, y)}Q${P(x + dir * e, y + H * 0.55)} ${P(x, y + H * 0.45)}Z`;
  let s = part(ctx, [d], skin, { shade, lw: 1.8, k: 2 });
  s += line(`M${P(x + dir * e * 0.4, y - H * 0.3)}Q${P(x + dir * e * 0.9, y - H * 0.2)} ${P(x + dir * e * 0.5, y + H * 0.2)}`, mixHex(skin, OUTLINE, 0.45), 1.1);
  if (rig.accessory === 'earrings') s += `<circle cx="${n1(x + dir * e * 0.3)}" cy="${n1(y + H * 0.6)}" r="${n1(2.2 * hs)}" fill="#f3c74a" stroke="${OUTLINE}" stroke-width="1"/>`;
  return s;
}

function eyeSvg(ctx, rig, o) {
  const { ex, ey, ew, eh, dir, expr, blink, lookX, lookY, asym } = o;
  const top = Math.max(0, expr.top * (1 - blink) * (1 - (asym > 0 ? 0.25 * asym : 0)));
  const bot = expr.bot;
  const tilt = expr.tilt;
  const X = (u) => ex + dir * u;
  const inner = [X(-ew), ey + eh * 0.08];
  const outer = [X(ew), ey - eh * 0.12];
  const out = [];
  if (top * eh < 1.1) {
    const up = expr.smile || expr === EXPR.content;
    const c = up ? -eh * 0.9 : eh * 0.4;
    out.push(line(`M${P(...inner)}Q${P(ex, ey + c)} ${P(...outer)}`, OUTLINE, 2.2));
    if (rig.face?.lashes) out.push(line(`M${P(...outer)}l${P(dir * 3, 1.5)}`, OUTLINE, 1.6));
    return out.join('');
  }
  const upper = `C${P(X(-ew * 0.45), ey - eh * 1.36 * top * (1 - tilt))} ${P(X(ew * 0.5), ey - eh * 1.36 * top * (1 + tilt))} ${P(...outer)}`;
  const lower = `C${P(X(ew * 0.45), ey + eh * 1.05 * bot)} ${P(X(-ew * 0.45), ey + eh * 1.05 * bot)} ${P(...inner)}`;
  const d = `M${P(...inner)}${upper}${lower}Z`;
  const id = ctx.id();
  const ir = eh * 0.98;
  const ix = ex + lookX * ew * 0.32;
  const iy = ey + eh * 0.06 + lookY;
  const iris = rig.eyes.color;
  out.push(`<clipPath id="${id}"><path d="${d}"/></clipPath><path d="${d}" fill="#fbfaf7"/>`);
  out.push(`<g clip-path="url(#${id})"><ellipse cx="${n1(ex)}" cy="${n1(ey - eh * top)}" rx="${n1(ew * 1.1)}" ry="${n1(eh * 0.55)}" fill="#d9d7e6"/><circle cx="${n1(ix)}" cy="${n1(iy)}" r="${n1(ir)}" fill="${iris}" stroke="${mixHex(iris, OUTLINE, 0.55)}" stroke-width="1"/><ellipse cx="${n1(ix)}" cy="${n1(iy + ir * 0.45)}" rx="${n1(ir * 0.7)}" ry="${n1(ir * 0.4)}" fill="${lightOf(iris)}" opacity="0.6"/><circle cx="${n1(ix)}" cy="${n1(iy)}" r="${n1(ir * 0.46 * expr.pupil)}" fill="#120d18"/><circle cx="${n1(ix + ctx.lx * ir * 0.36)}" cy="${n1(iy - ir * 0.4)}" r="${n1(ir * 0.32)}" fill="#ffffff"/><circle cx="${n1(ix - ctx.lx * ir * 0.38)}" cy="${n1(iy + ir * 0.36)}" r="${n1(ir * 0.13)}" fill="#ffffff"/></g>`);
  // Lash line (thicker toward the outer corner), lower lid and crease.
  out.push(line(`M${P(...inner)}${upper}`, OUTLINE, 2.3));
  out.push(line(`M${P(X(ew * 0.25), ey - eh * 1.0 * top * (1 + tilt))}Q${P(X(ew * 0.8), ey - eh * 0.75 * top)} ${P(X(ew * 1.12), ey - eh * 0.28)}`, OUTLINE, 2.8));
  if (rig.face?.lashes) out.push(line(`M${P(X(ew * 1.05), ey - eh * 0.3)}l${P(dir * 3.2, -2.2)}M${P(X(ew * 0.78), ey - eh * 0.85 * top)}l${P(dir * 2.4, -2.6)}`, OUTLINE, 1.5));
  out.push(line(`M${P(X(ew * 0.55), ey + eh * 0.78 * bot)}Q${P(ex, ey + eh * 0.95 * bot)} ${P(X(-ew * 0.5), ey + eh * 0.72 * bot)}`, mixHex(rig.skin, OUTLINE, 0.5), 1));
  if (top > 0.55) out.push(line(`M${P(X(-ew * 0.6), ey - eh * 1.25 * top - 2.2)}Q${P(ex, ey - eh * 1.55 * top - 2.4)} ${P(X(ew * 0.7), ey - eh * 1.05 * top - 2)}`, mixHex(rig.skin, OUTLINE, 0.38), 0.9));
  return out.join('');
}

function browPath(ex, by, dir, len, innerDy, outerDy, hairColour, weight = 'medium') {
  const col = hairColour === '#c9c3bd' ? '#8a8580' : mixHex(hairColour, OUTLINE, 0.5);
  const th = { thin: 2.2, medium: 3.2, thick: 4.4 }[weight] || 3.2;
  const ix = ex - dir * len * 0.85;
  const ox = ex + dir * len * 1.05;
  const iy = by + innerDy;
  const oy = by + outerDy + 1.5;
  const mx = ex + dir * len * 0.2;
  const my = Math.min(iy, oy) - 2.6;
  return `<path d="M${P(ix, iy - th * 0.55)}Q${P(mx, my - th * 0.5)} ${P(ox, oy)}Q${P(mx, my + th * 0.6)} ${P(ix, iy + th * 0.55)}Z" fill="${col}" stroke="${col}" stroke-width="0.8" stroke-linejoin="round"/>`;
}

function noseSvg(rig, nx, ny, hs, t, skin) {
  const style = rig.face?.nose || 'button';
  const c = mixHex(skin, OUTLINE, 0.55);
  const sh = skinShadeOf(skin);
  const s = hs;
  const parts = [];
  if (style === 'button' || style === 'small') {
    const r = style === 'small' ? 2.6 : 3.8;
    parts.push(`<ellipse cx="${n1(nx + 1.5)}" cy="${n1(ny + 1.2)}" rx="${n1(r * s)}" ry="${n1(r * 0.6 * s)}" fill="${sh}" opacity="0.7"/>`);
    parts.push(line(`M${P(nx - r * s, ny + 0.6)}Q${P(nx, ny + r * 0.9 * s)} ${P(nx + r * s, ny + 0.6)}`, c, 1.5));
  } else if (style === 'broad') {
    parts.push(`<path d="M${P(nx + 1, ny - 8 * s)}Q${P(nx + 5.5 * s, ny - 1)} ${P(nx + 4 * s, ny + 2.5)}L${P(nx + 1, ny + 3)}Z" fill="${sh}" opacity="0.7"/>`);
    parts.push(line(`M${P(nx - 6 * s, ny - 0.5)}Q${P(nx - 6.5 * s, ny + 3.5)} ${P(nx - 2.5 * s, ny + 3)}M${P(nx + 6 * s, ny - 0.5)}Q${P(nx + 6.5 * s, ny + 3.5)} ${P(nx + 2.5 * s, ny + 3)}M${P(nx - 1.5, ny + 3.2)}l3 0`, c, 1.5));
  } else {
    const tip = style === 'pointed' ? 4.5 : 3;
    parts.push(`<path d="M${P(nx + 0.5, ny - 11 * s)}L${P(nx + (tip + 1.5) * s + t * 3, ny + 1)}L${P(nx + 1, ny + 2.5)}Z" fill="${sh}" opacity="0.65"/>`);
    parts.push(line(`M${P(nx - 0.5, ny - 11 * s)}Q${P(nx + tip * s + t * 3, ny - 2)} ${P(nx + (tip - 0.5) * s + t * 3, ny + 1.2)}Q${P(nx + 1, ny + 3.6)} ${P(nx - 3.5 * s, ny + 1.6)}`, c, 1.5));
  }
  return parts.join('');
}

function mouthSvg(ctx, rig, o) {
  const { mx, my, mw, hs, shape, open, expr, t } = o;
  const lineCol = mixHex(rig.skin, OUTLINE, 0.72);
  const out = [];
  const asym = expr.asym || 0;
  if (shape === 'rest' || shape === 'M' || open < 0.08) {
    const c = expr.curve * hs;
    if (expr.oh && shape === 'rest') {
      out.push(`<ellipse cx="${n1(mx)}" cy="${n1(my + 1)}" rx="${n1(4.2 * hs)}" ry="${n1(5.2 * hs)}" fill="#3a1320" stroke="${OUTLINE}" stroke-width="1.8"/>`);
      return out.join('');
    }
    const l = [mx - mw, my - (c > 0 ? c * 0.25 : 0) + (asym < 0 ? -asym * 1.5 : 0)];
    const r = [mx + mw * (1 - t * 0.1), my - (c > 0 ? c * 0.25 : 0) - asym * 2];
    if (expr.wobble) {
      out.push(line(`M${P(...l)}Q${P(mx - mw * 0.5, my + c * 0.4 - 1.5)} ${P(mx, my + c * 0.2)}T${P(...r)}`, lineCol, 2));
    } else {
      out.push(line(`M${P(...l)}Q${P(mx, my + c)} ${P(...r)}`, lineCol, 2.1));
    }
    if (c > 2) out.push(line(`M${P(l[0] - 1.2, l[1] - 1.5)}q1 1 1.2 2.6M${P(r[0] + 1.2, r[1] - 1.5)}q-1 1 -1.2 2.6`, lineCol, 1.2));
    out.push(line(`M${P(mx - mw * 0.35, my + 5.2 * hs)}Q${P(mx, my + 6.3 * hs)} ${P(mx + mw * 0.35, my + 5.2 * hs)}`, skinShadeOf(rig.skin), 1.4));
    return out.join('');
  }
  const widths = { A: 1, E: 1.15, O: 0.62, U: 0.5, F: 0.85 };
  const heights = { A: 1, E: 0.55, O: 0.85, U: 0.62, F: 0.35 };
  const W = mw * (widths[shape] || 0.9) * (expr.smile ? 1.08 : 1);
  const H = Math.max(2.4, 11 * hs * (heights[shape] || 0.7) * (0.35 + 0.65 * open));
  const lift = expr.smile ? -2 : 0;
  const d = expr.smile
    ? `M${P(mx - W, my + lift)}Q${P(mx, my + lift + 1.5)} ${P(mx + W, my + lift)}Q${P(mx + W * 0.7, my + H + 1)} ${P(mx, my + H + 1.5)}Q${P(mx - W * 0.7, my + H + 1)} ${P(mx - W, my + lift)}Z`
    : `M${P(mx - W, my)}Q${P(mx, my - H * 0.3)} ${P(mx + W, my)}Q${P(mx + W * 0.85, my + H)} ${P(mx, my + H + 0.6)}Q${P(mx - W * 0.85, my + H)} ${P(mx - W, my)}Z`;
  const id = ctx.id();
  out.push(`<clipPath id="${id}"><path d="${d}"/></clipPath><path d="${d}" fill="#3a1320"/>`);
  const inner = [];
  if (shape === 'A' || shape === 'E' || shape === 'F' || expr.smile) inner.push(`<rect x="${n1(mx - W)}" y="${n1(my - H)}" width="${n1(2 * W)}" height="${n1(H * 0.92 + (expr.smile ? 1.5 : 0))}" fill="#fbfaf7"/>`.replace(`height="${n1(H * 0.92 + (expr.smile ? 1.5 : 0))}"`, `height="${n1(H + Math.min(3.2, H * 0.35))}"`));
  if (shape === 'A' || shape === 'O' || expr.smile) inner.push(`<ellipse cx="${n1(mx + 1)}" cy="${n1(my + H + 1)}" rx="${n1(W * 0.62)}" ry="${n1(Math.max(1.6, H * 0.38))}" fill="#c45a70"/>`);
  out.push(`<g clip-path="url(#${id})">${inner.join('')}</g>`);
  out.push(`<path d="${d}" fill="none" stroke="${OUTLINE}" stroke-width="1.8" stroke-linejoin="round"/>`);
  out.push(line(`M${P(mx - W * 0.45, my + H + 4)}Q${P(mx, my + H + 5.4)} ${P(mx + W * 0.45, my + H + 4)}`, skinShadeOf(rig.skin), 1.4));
  return out.join('');
}

function facialHairSvg(ctx, rig, h, view, headD) {
  const fh = rig.face?.facialHair || 'none';
  if (fh === 'none' || fh === 'moustache') return '';
  const { cx, T, hh, hw } = h;
  const hc = rig.hair.color;
  const id = ctx.id();
  let area;
  if (view === 'side') {
    area = `M${P(cx - hw * 0.25, T + hh * 0.55)}L${P(cx + hw * 0.55, T + hh * 0.7)}L${P(cx + hw * 1.3, T + hh * 0.78)}L${P(cx + hw * 1.3, T + hh * 1.2)}L${P(cx - hw * 0.6, T + hh * 1.2)}Z`;
  } else if (fh === 'goatee') {
    area = `M${P(h.chinX - hw * 0.32, T + hh * 0.86)}Q${P(h.chinX, T + hh * 0.84)} ${P(h.chinX + hw * 0.32, T + hh * 0.86)}L${P(h.chinX + hw * 0.3, T + hh * 1.1)}L${P(h.chinX - hw * 0.3, T + hh * 1.1)}Z`;
  } else {
    area = `M${P(cx - hw * 1.2, T + hh * 0.55)}L${P(cx - hw * 0.88, T + hh * 0.56)}Q${P(cx - hw * 0.7, T + hh * 0.78)} ${P(h.chinX - hw * 0.35, T + hh * 0.77)}Q${P(h.chinX, T + hh * 0.72)} ${P(h.chinX + hw * 0.35, T + hh * 0.77)}Q${P(cx + hw * 0.7, T + hh * 0.78)} ${P(cx + hw * 0.88, T + hh * 0.56)}L${P(cx + hw * 1.2, T + hh * 0.55)}L${P(cx + hw * 1.2, T + hh * 1.3)}L${P(cx - hw * 1.2, T + hh * 1.3)}Z`;
  }
  const opacity = fh === 'stubble' ? 0.28 : 1;
  const body = `<clipPath id="${id}"><path d="${headD}"/></clipPath><g clip-path="url(#${id})"><path d="${area}" fill="${hc}" opacity="${opacity}"/>${fh === 'beard' ? `<path d="${area}" fill="none" stroke="${mixHex(hc, '#ffffff', 0.15)}" stroke-width="1" stroke-dasharray="2 3" opacity="0.6"/>` : ''}</g>`;
  if (fh === 'beard' && view !== 'side') {
    // A little volume below the jaw line.
    const chin = `M${P(h.chinX - hw * 0.55, T + hh * 0.93)}Q${P(h.chinX, T + hh * 1.12)} ${P(h.chinX + hw * 0.55, T + hh * 0.93)}Q${P(h.chinX, T + hh * 1.02)} ${P(h.chinX - hw * 0.55, T + hh * 0.93)}Z`;
    return body + part(ctx, [chin], hc, { lw: 1.4 });
  }
  return body;
}

// ---------------------------------------------------------------- hair

function hairShades(hc) {
  return { base: hc, shade: mixHex(hc, '#140c26', 0.38), hi: mixHex(hc, '#c9d3ff', parseInt(hc.slice(1, 3), 16) < 60 ? 0.3 : 0.32) };
}

function hairBack(ctx, rig, h, view) {
  const style = rig.hair.style;
  const { base } = hairShades(rig.hair.color);
  const { cx, T, hh, hw } = h;
  const f = (x, y) => P(cx + hw * x, T + hh * y);
  const ds = [];
  if (style === 'long') {
    if (view === 'side') ds.push(`M${f(0.4, 0.1)}C${f(-0.6, -0.05)} ${f(-1.25, 0.3)} ${f(-1.2, 1.0)}C${f(-1.2, 1.4)} ${f(-1.0, 1.75)} ${f(-0.7, 1.92)}L${f(-0.45, 1.75)}L${f(-0.2, 1.9)}C${f(-0.2, 1.4)} ${f(-0.1, 1.0)} ${f(0.1, 0.7)}Z`);
    else ds.push(`M${f(-1.08, 0.35)}C${f(-1.22, 0.9)} ${f(-1.18, 1.5)} ${f(-1.0, 1.85)}L${f(-0.72, 1.72)}L${f(-0.5, 1.88)}L${f(-0.2, 1.7)}L${f(0.15, 1.86)}L${f(0.45, 1.7)}L${f(0.75, 1.86)}L${f(1.0, 1.72)}C${f(1.18, 1.4)} ${f(1.2, 0.9)} ${f(1.06, 0.35)}C${f(1.0, -0.16)} ${f(-1.0, -0.16)} ${f(-1.08, 0.35)}Z`);
  } else if (style === 'bob' || style === 'wavy') {
    const end = style === 'bob' ? 1.04 : 1.25;
    if (view === 'side') ds.push(`M${f(0.4, 0.05)}C${f(-0.7, -0.05)} ${f(-1.2, 0.3)} ${f(-1.15, 0.8)}C${f(-1.12, 1.0)} ${f(-0.9, end)} ${f(-0.55, end)}L${f(0.15, end - 0.08)}C${f(0.0, 0.8)} ${f(0.1, 0.5)} ${f(0.3, 0.4)}Z`);
    else if (style === 'bob') ds.push(`M${f(-1.12, 0.3)}C${f(-1.22, 0.7)} ${f(-1.2, 0.95)} ${f(-1.05, end)}L${f(1.05, end)}C${f(1.2, 0.95)} ${f(1.22, 0.7)} ${f(1.12, 0.3)}C${f(1.05, -0.15)} ${f(-1.05, -0.15)} ${f(-1.12, 0.3)}Z`);
    else ds.push(`M${f(-1.1, 0.3)}C${f(-1.3, 0.6)} ${f(-1.0, 0.85)} ${f(-1.22, 1.05)}Q${f(-1.25, 1.22)} ${f(-0.95, end)}L${f(0.95, end)}Q${f(1.25, 1.22)} ${f(1.22, 1.05)}C${f(1.0, 0.85)} ${f(1.3, 0.6)} ${f(1.1, 0.3)}C${f(1.05, -0.15)} ${f(-1.05, -0.15)} ${f(-1.1, 0.3)}Z`);
  } else if (style === 'ponytail') {
    if (view === 'back') ds.push(`M${f(-0.22, 0.4)}Q${f(-0.3, 1.0)} ${f(-0.1, 1.6)}Q${f(0.15, 1.2)} ${f(0.22, 0.4)}Z`);
    else ds.push(`M${f(-0.75, 0.15)}C${f(-1.6, 0.1)} ${f(-1.55, 0.7)} ${f(-1.35, 1.0)}C${f(-1.2, 1.25)} ${f(-1.5, 1.45)} ${f(-1.25, 1.62)}C${f(-1.0, 1.3)} ${f(-0.95, 0.9)} ${f(-0.85, 0.45)}Z`);
  } else if (style === 'bun') {
    const bx = view === 'side' ? -0.55 : view === 'three' ? -0.18 : 0;
    ds.push(circleD(cx + hw * bx, T - hh * 0.06, hh * 0.21));
  } else if (style === 'afro') {
    const pts = [];
    const R = hw * 1.5;
    const ccx = view === 'side' ? cx - hw * 0.25 : cx;
    const ccy = T + hh * 0.32;
    const N = 18;
    let d = '';
    for (let i = 0; i <= N; i += 1) {
      const a = (i / N) * Math.PI * 2;
      const r = R * (i % 2 ? 1.0 : 0.94);
      pts.push([ccx + Math.cos(a) * r, ccy + Math.sin(a) * r * 0.92]);
    }
    d = smoothClosed(pts.slice(0, N));
    ds.push(d);
  } else if (style === 'locs') {
    const out = [];
    const xs = view === 'side' ? [-1.0, -0.78, -0.55, -0.32] : [-1.05, -0.8, -0.55, 0.55, 0.8, 1.05];
    for (const x of xs) {
      const len = 1.6 + ((Math.abs(x) * 10) % 3) * 0.08;
      const d = `M${f(x * 0.92, 0.25)}Q${f(x * 1.12, 0.9)} ${f(x * 1.02, len)}`;
      out.push(`<path d="${d}" fill="none" stroke="${OUTLINE}" stroke-width="${n1(10.5 * h.hs)}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${base}" stroke-width="${n1(7 * h.hs)}" stroke-linecap="round"/>`);
    }
    return out.join('');
  } else if (style === 'curly') {
    const out = [];
    const pts = view === 'side' ? [[-0.9, 0.7], [-1.05, 0.45], [-0.75, 0.9]] : [[-1.1, 0.65], [1.1, 0.65], [-1.0, 0.9], [1.0, 0.9]];
    for (const [x, y] of pts) out.push(circleD(cx + hw * x, T + hh * y, 9 * h.hs));
    return out.length ? part(ctx, out, base, { shade: hairShades(rig.hair.color).shade }) : '';
  }
  if (!ds.length) return '';
  return part(ctx, ds, base, { shade: hairShades(rig.hair.color).shade, k: 5 });
}

function hairFront(ctx, rig, h, view) {
  const style = rig.hair.style;
  const { base, shade, hi } = hairShades(rig.hair.color);
  const { cx, T, hh, hw, t } = h;
  const sx = view === 'three' ? t * hw * 0.22 : 0;
  const f = (x, y) => P(cx + sx + hw * x, T + hh * y);
  const ds = [];
  const strands = [];
  const highlight = [];
  const side = view === 'side';
  const backView = view === 'back';

  if (style === 'bald') {
    if (!side && !backView) return `<ellipse cx="${n1(cx - hw * 0.3)}" cy="${n1(T + hh * 0.14)}" rx="${n1(hw * 0.3)}" ry="${n1(hh * 0.07)}" fill="#ffffff" opacity="0.25"/>`;
    return `<ellipse cx="${n1(cx)}" cy="${n1(T + hh * 0.14)}" rx="${n1(hw * 0.3)}" ry="${n1(hh * 0.07)}" fill="#ffffff" opacity="0.22"/>`;
  }

  if (backView) {
    // Hair covers the back of the head down to the nape.
    const nape = { long: 1.0, bob: 1.0, wavy: 1.0, locs: 0.95, buzz: 0.7, short: 0.78, spiky: 0.75, curly: 0.82, afro: 0.9, bun: 0.8, ponytail: 0.8 }[style] || 0.8;
    const pad = style === 'buzz' ? 0.02 : 0.08;
    ds.push(`M${f(-1 - pad, 0.55)}C${f(-1.05 - pad, -0.12 - pad)} ${f(1.05 + pad, -0.12 - pad)} ${f(1 + pad, 0.55)}C${f(0.98, 0.7)} ${f(0.7, nape)} ${f(0, nape + 0.03)}C${f(-0.7, nape)} ${f(-0.98, 0.7)} ${f(-1 - pad, 0.55)}Z`);
    if (style === 'spiky') for (const x of [-0.6, -0.1, 0.4]) ds.push(`M${f(x - 0.25, 0.05)}L${f(x, -0.35)}L${f(x + 0.25, 0.05)}Z`);
    if (style === 'bun' || style === 'ponytail') highlight.push(`<rect x="${n1(cx - 6)}" y="${n1(T + hh * (style === 'bun' ? 0.08 : 0.38))}" width="12" height="5" rx="2" fill="#e4572e" stroke="${OUTLINE}" stroke-width="1.2"/>`);
    strands.push(`M${f(0, 0.02)}Q${f(-0.1, 0.4)} ${f(-0.05, nape - 0.08)}`, `M${f(-0.5, 0.1)}Q${f(-0.6, 0.45)} ${f(-0.55, nape - 0.12)}`, `M${f(0.5, 0.1)}Q${f(0.62, 0.45)} ${f(0.55, nape - 0.12)}`);
  } else if (side) {
    // Profile cap: hairline at the forehead, round over the top to the nape.
    const front = style === 'spiky' ? 0.9 : style === 'buzz' ? 0.75 : 0.85;
    const nape = { long: 0.6, bob: 0.95, wavy: 0.95, buzz: 0.7, locs: 0.7 }[style] || 0.74;
    const pad = style === 'buzz' ? 0.02 : style === 'afro' ? 0.12 : 0.1;
    ds.push(`M${f(front, 0.3)}C${f(front + 0.05, 0.05)} ${f(0.5, -0.12 - pad)} ${f(-0.2, -0.08 - pad)}C${f(-1.05 - pad, -0.05)} ${f(-1.2, 0.4)} ${f(-0.82, nape)}L${f(-0.45, nape - 0.05)}C${f(-0.3, 0.45)} ${f(-0.05, 0.42)} ${f(0.15, 0.5)}L${f(0.32, 0.36)}C${f(0.5, 0.3)} ${f(0.7, 0.32)} ${f(front, 0.3)}Z`);
    if (style === 'spiky') for (const [x, y] of [[0.5, -0.15], [0.05, -0.2], [-0.4, -0.12], [-0.8, 0.05]]) ds.push(`M${f(x + 0.22, y + 0.14)}L${f(x - 0.18, y - 0.32)}L${f(x - 0.25, y + 0.18)}Z`);
    if (style === 'curly') for (const [x, y] of [[0.6, 0.0], [0.2, -0.13], [-0.25, -0.12], [-0.7, 0.05], [-0.95, 0.35]]) ds.push(circleD(cx + hw * x, T + hh * y, 9 * h.hs));
    if (style === 'ponytail' || style === 'bun') highlight.push(`<rect x="${n1(cx - hw * (style === 'bun' ? 0.62 : 0.85))}" y="${n1(T + hh * (style === 'bun' ? 0.06 : 0.16))}" width="6" height="9" rx="2" fill="#e4572e" stroke="${OUTLINE}" stroke-width="1.2"/>`);
    strands.push(`M${f(0.6, 0.0)}Q${f(-0.2, 0.0)} ${f(-0.7, 0.45)}`, `M${f(0.3, 0.2)}Q${f(-0.3, 0.2)} ${f(-0.55, 0.6)}`);
    highlight.push(line(`M${f(0.45, -0.02)}Q${f(-0.05, -0.12)} ${f(-0.55, 0.05)}`, hi, 4 * h.hs, ' opacity="0.8"'));
  } else {
    switch (style) {
      case 'short':
        // Swept-up quiff with a defined hairline and two lock tips.
        ds.push(`M${f(-1.05, 0.5)}C${f(-1.12, 0.2)} ${f(-1.0, -0.02)} ${f(-0.72, -0.1)}C${f(-0.5, -0.24)} ${f(-0.05, -0.3)} ${f(0.35, -0.26)}L${f(0.22, -0.16)}C${f(0.6, -0.24)} ${f(0.95, -0.12)} ${f(1.04, 0.12)}C${f(1.1, 0.28)} ${f(1.06, 0.42)} ${f(1.02, 0.5)}L${f(0.93, 0.42)}L${f(0.9, 0.27)}Q${f(0.62, 0.15)} ${f(0.3, 0.19)}Q${f(0.12, 0.2)} ${f(0.02, 0.29)}Q${f(-0.08, 0.16)} ${f(-0.4, 0.17)}Q${f(-0.62, 0.17)} ${f(-0.78, 0.3)}L${f(-0.88, 0.27)}L${f(-0.95, 0.5)}Z`);
        strands.push(`M${f(-0.55, -0.12)}Q${f(-0.1, -0.14)} ${f(0.15, 0.1)}`, `M${f(0.25, -0.12)}Q${f(0.6, -0.08)} ${f(0.75, 0.12)}`, `M${f(-0.85, 0.05)}Q${f(-0.6, 0.02)} ${f(-0.5, 0.15)}`);
        break;
      case 'buzz':
        ds.push(`M${f(-1.02, 0.46)}C${f(-1.06, -0.08)} ${f(1.06, -0.08)} ${f(1.02, 0.46)}L${f(0.92, 0.4)}Q${f(0.85, 0.24)} ${f(0.4, 0.26)}Q${f(0, 0.22)} ${f(-0.4, 0.26)}Q${f(-0.85, 0.24)} ${f(-0.92, 0.4)}Z`);
        break;
      case 'spiky':
        ds.push(`M${f(-1.06, 0.52)}C${f(-1.15, 0.1)} ${f(-0.9, -0.12)} ${f(-0.7, -0.14)}L${f(-0.75, -0.42)}L${f(-0.35, -0.2)}L${f(-0.15, -0.5)}L${f(0.15, -0.22)}L${f(0.5, -0.45)}L${f(0.6, -0.12)}L${f(1.05, -0.22)}L${f(0.98, 0.1)}C${f(1.12, 0.3)} ${f(1.08, 0.42)} ${f(1.03, 0.52)}L${f(0.92, 0.36)}L${f(0.7, 0.42)}L${f(0.55, 0.26)}L${f(0.25, 0.4)}L${f(0.05, 0.24)}L${f(-0.25, 0.38)}L${f(-0.45, 0.22)}L${f(-0.75, 0.38)}L${f(-0.96, 0.52)}Z`);
        strands.push(`M${f(-0.15, -0.3)}Q${f(-0.1, 0.0)} ${f(0.05, 0.18)}`, `M${f(0.5, -0.3)}Q${f(0.4, 0.0)} ${f(0.55, 0.2)}`);
        break;
      case 'curly': {
        ds.push(`M${f(-1.04, 0.5)}C${f(-1.12, -0.06)} ${f(1.12, -0.06)} ${f(1.04, 0.5)}L${f(0.9, 0.34)}Q${f(0, 0.2)} ${f(-0.9, 0.34)}Z`);
        const ring = [[-1.02, 0.4], [-0.95, 0.12], [-0.72, -0.06], [-0.38, -0.15], [0.0, -0.17], [0.38, -0.15], [0.72, -0.06], [0.95, 0.12], [1.02, 0.4]];
        for (const [x, y] of ring) ds.push(circleD(cx + sx + hw * x, T + hh * y, 9.2 * h.hs));
        for (const [x, y] of ring.slice(0, 9)) strands.push(`M${f(x - 0.12, y)}q${P(2.5, -4)} ${P(5, 0)}q${P(-1.5, 3)} ${P(-3, 1)}`);
        break;
      }
      case 'afro':
        ds.push(`M${f(-1.02, 0.5)}C${f(-1.1, 0.1)} ${f(-0.6, 0.2)} ${f(0, 0.22)}C${f(0.6, 0.2)} ${f(1.1, 0.1)} ${f(1.02, 0.5)}L${f(1.1, 0.0)}L${f(-1.1, 0.0)}Z`);
        for (let i = 0; i < 12; i += 1) strands.push(`M${f(-1.0 + (i % 6) * 0.38, -0.25 - Math.floor(i / 6) * 0.3)}q2 -3 4 0`);
        break;
      case 'long':
      case 'wavy':
        ds.push(`M${f(0.05, -0.05)}C${f(0.75, -0.08)} ${f(1.12, 0.2)} ${f(1.1, 0.6)}C${f(1.12, 0.92)} ${f(1.05, 1.15)} ${f(0.98, 1.3)}C${f(0.85, 1.0)} ${f(0.9, 0.6)} ${f(0.6, 0.34)}Q${f(0.3, 0.24)} ${f(0.05, 0.14)}Q${f(-0.3, 0.24)} ${f(-0.6, 0.34)}C${f(-0.9, 0.6)} ${f(-0.85, 1.0)} ${f(-1.0, 1.3)}C${f(-1.08, 1.15)} ${f(-1.14, 0.92)} ${f(-1.12, 0.6)}C${f(-1.14, 0.2)} ${f(-0.75, -0.08)} ${f(0.05, -0.05)}Z`);
        strands.push(`M${f(0.05, 0.0)}Q${f(0.55, 0.1)} ${f(0.85, 0.7)}`, `M${f(0.0, 0.0)}Q${f(-0.55, 0.1)} ${f(-0.85, 0.7)}`, `M${f(0.95, 0.6)}Q${f(0.98, 0.95)} ${f(0.95, 1.2)}`);
        break;
      case 'bob':
        ds.push(`M${f(-1.12, 0.95)}C${f(-1.18, 0.4)} ${f(-1.1, -0.12)} ${f(0, -0.1)}C${f(1.1, -0.12)} ${f(1.18, 0.4)} ${f(1.12, 0.95)}L${f(0.92, 0.98)}C${f(0.94, 0.6)} ${f(0.86, 0.4)} ${f(0.82, 0.33)}L${f(-0.82, 0.33)}C${f(-0.86, 0.4)} ${f(-0.94, 0.6)} ${f(-0.92, 0.98)}Z`);
        strands.push(`M${f(-0.4, 0.0)}L${f(-0.45, 0.3)}`, `M${f(0.1, -0.02)}L${f(0.1, 0.3)}`, `M${f(0.55, 0.0)}L${f(0.6, 0.3)}`);
        break;
      case 'bun':
      case 'ponytail':
        ds.push(`M${f(-1.05, 0.52)}C${f(-1.12, -0.08)} ${f(1.12, -0.08)} ${f(1.05, 0.52)}L${f(0.95, 0.42)}Q${f(0.8, 0.22)} ${f(0.35, 0.26)}Q${f(0.1, 0.28)} ${f(-0.15, 0.2)}Q${f(-0.6, 0.22)} ${f(-0.95, 0.42)}Z`);
        strands.push(`M${f(-0.15, 0.2)}Q${f(-0.3, 0.05)} ${f(-0.2, -0.06)}`, `M${f(0.35, 0.24)}Q${f(0.3, 0.05)} ${f(0.15, -0.06)}`);
        if (style === 'ponytail') highlight.push(`<rect x="${n1(cx - hw * 0.95)}" y="${n1(T + hh * 0.12)}" width="7" height="9" rx="2" fill="#e4572e" stroke="${OUTLINE}" stroke-width="1.2"/>`);
        break;
      case 'locs':
        ds.push(`M${f(-1.04, 0.5)}C${f(-1.12, -0.08)} ${f(1.12, -0.08)} ${f(1.04, 0.5)}L${f(0.9, 0.36)}Q${f(0, 0.18)} ${f(-0.9, 0.36)}Z`);
        for (const x of [-0.55, -0.15, 0.3, 0.7]) strands.push(`M${f(x, 0.0)}Q${f(x - 0.05, 0.15)} ${f(x + 0.02, 0.28)}`);
        break;
      default:
        break;
    }
    if (style !== 'buzz' && style !== 'afro') highlight.push(line(`M${f(-0.68, 0.14)}Q${f(-0.5, 0.04)} ${f(-0.28, 0.02)}M${f(-0.12, 0.0)}Q${f(0.12, 0.0)} ${f(0.32, 0.05)}M${f(0.48, 0.09)}Q${f(0.62, 0.12)} ${f(0.72, 0.2)}`, hi, 2.6 * h.hs, ' opacity="0.8"'));
    if (style === 'afro') highlight.push(line(`M${f(-0.9, -0.2)}Q${f(-0.4, -0.55)} ${f(0.3, -0.48)}`, hi, 5 * h.hs, ' opacity="0.5"'));
  }
  if (!ds.length) return '';
  let s = part(ctx, ds, base, { shade, k: 4 });
  if (style === 'buzz') s = s.replace(`<g fill="${OUTLINE}" stroke="${OUTLINE}" stroke-width="5.2"`, `<g fill="${OUTLINE}" stroke="${OUTLINE}" stroke-width="2.4"`);
  s += strands.map((d) => line(d, shade, 1.3)).join('');
  s += highlight.join('');
  return s;
}

function headwear(ctx, rig, h, view, eyeY) {
  const acc = rig.accessory;
  const { cx, T, hh, hw, t } = h;
  const top = rig.outfit.top;
  const capCol = top.accent === '#f2f4f3' ? '#e4572e' : top.accent;
  const side = view === 'side';
  const out = [];
  if (acc === 'glasses' && view !== 'back') {
    if (side) {
      const ex = cx + hw * 0.62;
      out.push(`<circle cx="${n1(ex + 1)}" cy="${n1(eyeY)}" r="${n1(8 * h.hs)}" fill="#ffffff" fill-opacity="0.12" stroke="${OUTLINE}" stroke-width="2.2"/>`);
      out.push(line(`M${P(ex - 7, eyeY - 1)}L${P(cx - hw * 0.15, eyeY - 3)}`, OUTLINE, 2.2));
    } else {
      const fcx = cx + t * hw * 0.3;
      for (const dir of [-1, 1]) {
        const ex = fcx + dir * hw * 0.41 * (dir === 1 ? 1 - 0.32 * t : 1 + 0.06 * t);
        const r = 9.5 * h.hs * (dir === 1 && t > 0 ? 1 - 0.25 * t : 1);
        out.push(`<ellipse cx="${n1(ex)}" cy="${n1(eyeY)}" rx="${n1(r)}" ry="${n1(r * 0.86)}" fill="#ffffff" fill-opacity="0.12" stroke="${OUTLINE}" stroke-width="2.2"/>`);
        out.push(line(`M${P(ex - r * 0.5, eyeY - r * 0.45)}l${P(r * 0.35, -r * 0.2)}`, '#ffffff', 1.4, ' opacity="0.7"'));
      }
      out.push(line(`M${P(fcx - hw * 0.41 + 9.5 * h.hs, eyeY - 1)}Q${P(fcx, eyeY - 4)} ${P(fcx + hw * 0.41 * (1 - 0.32 * t) - 9.5 * h.hs, eyeY - 1)}`, OUTLINE, 2));
      out.push(line(`M${P(fcx - hw * 0.41 - 9.5 * h.hs, eyeY - 2)}L${P(cx - h.hwL - 1, eyeY - 3)}`, OUTLINE, 2));
    }
  } else if (acc === 'cap') {
    const f = (x, y) => P(cx + hw * x, T + hh * y);
    if (side) {
      out.push(part(ctx, [`M${f(-1.02, 0.38)}C${f(-1.1, -0.18)} ${f(0.9, -0.2)} ${f(0.95, 0.32)}Z`, `M${f(0.6, 0.3)}L${f(1.55, 0.36)}Q${f(1.4, 0.42)} ${f(0.6, 0.4)}Z`], capCol));
    } else {
      const tilt = t * hw * 0.3;
      out.push(part(ctx, [`M${f(-1.08, 0.38)}C${f(-1.12, -0.2)} ${f(1.12, -0.2)} ${f(1.08, 0.38)}Q${f(0, 0.3)} ${f(-1.08, 0.38)}Z`], capCol));
      out.push(part(ctx, [`M${P(cx - hw * 0.95 + tilt, T + hh * 0.36)}Q${P(cx + tilt, T + hh * 0.28)} ${P(cx + hw * 1.05 + tilt, T + hh * 0.36)}Q${P(cx + hw * 1.1 + tilt * 2, T + hh * 0.48)} ${P(cx + tilt, T + hh * 0.47)}Q${P(cx - hw * 1.0 + tilt * 0.5, T + hh * 0.48)} ${P(cx - hw * 0.95 + tilt, T + hh * 0.36)}Z`], mixHex(capCol, OUTLINE, 0.12)));
      out.push(`<circle cx="${n1(cx)}" cy="${n1(T - hh * 0.06)}" r="2.6" fill="${mixHex(capCol, OUTLINE, 0.3)}"/>`);
    }
  } else if (acc === 'beanie') {
    const f = (x, y) => P(cx + hw * x, T + hh * y);
    out.push(part(ctx, [`M${f(-1.1, 0.36)}C${f(-1.15, -0.32)} ${f(1.15, -0.32)} ${f(1.1, 0.36)}Z`], capCol));
    out.push(part(ctx, [`M${f(-1.12, 0.26)}Q${f(0, 0.18)} ${f(1.12, 0.26)}L${f(1.12, 0.42)}Q${f(0, 0.34)} ${f(-1.12, 0.42)}Z`], mixHex(capCol, OUTLINE, 0.15)));
    for (let i = -4; i <= 4; i += 1) out.push(line(`M${f(i * 0.24, 0.27)}l0 ${n1(hh * 0.12)}`, mixHex(capCol, OUTLINE, 0.35), 1));
  } else if (acc === 'headphones') {
    const f = (x, y) => P(cx + hw * x, T + hh * y);
    out.push(`<path d="M${f(-1.08, 0.5)}C${f(-1.15, -0.25)} ${f(1.15, -0.25)} ${f(1.08, 0.5)}" fill="none" stroke="${OUTLINE}" stroke-width="7"/><path d="M${f(-1.08, 0.5)}C${f(-1.15, -0.25)} ${f(1.15, -0.25)} ${f(1.08, 0.5)}" fill="none" stroke="#3a3a46" stroke-width="4"/>`);
    if (side) out.push(part(ctx, [ellipseD(cx - hw * 0.08, T + hh * 0.56, 9, 12)], '#e4572e'));
    else {
      out.push(part(ctx, [ellipseD(cx - h.hwL - 2 + t * 6, T + hh * 0.56, 7, 12)], '#e4572e'));
      if (t < 0.2) out.push(part(ctx, [ellipseD(cx + h.hwR + 2, T + hh * 0.56, 7, 12)], '#e4572e'));
    }
  }
  return out.join('');
}
