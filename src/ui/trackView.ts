// SVG pohled na trať: statické vrstvy, animace aut po trati a kamera (celek / sledování).

import type { CarColor, GameState } from '../engine/types';
import { buildGeometry, densePath, pointAt, spotPoint, type TrackGeometry } from './geometry';

const NS = 'http://www.w3.org/2000/svg';

export const CAR_FILL: Record<CarColor, string> = {
  red: '#e53935',
  blue: '#1e88e5',
  green: '#43a047',
  yellow: '#fdd835',
  black: '#263238',
  white: '#f5f5f5',
};

interface CarSprite {
  el: SVGGElement;
  /** Zobrazená pozice (pole, desetinná) a pruh. */
  s: number;
  lane: number;
  from: { s: number; lane: number };
  to: { s: number; lane: number };
  t0: number;
  dur: number;
  hidden: boolean;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export class TrackView {
  private geo!: TrackGeometry;
  private carLayer!: SVGGElement;
  private ghostLayer!: SVGGElement;
  private sprites = new Map<number, CarSprite>();
  private cam = { x: 0, y: 0, w: 10, h: 10 };
  private focusId = 0;
  private raf = 0;
  private trackId = '';
  zoom = true;
  animSpeed = 1;

  constructor(private svg: SVGSVGElement) {
    new ResizeObserver(() => this.kick()).observe(svg);
  }

  setTrack(state: GameState) {
    if (this.trackId === state.track.id && this.geo) return;
    this.trackId = state.track.id;
    this.sprites.clear();
    this.svg.innerHTML = '';
    const g = (this.geo = buildGeometry(state.track));
    const path = densePath(g);
    const root = el('g', {}, this.svg);

    el('path', { d: path, fill: 'none', stroke: '#8d6e63', 'stroke-width': 1.45, 'stroke-linejoin': 'round' }, root);
    el('path', { d: path, fill: 'none', stroke: '#3a3f45', 'stroke-width': 1.2, 'stroke-linejoin': 'round' }, root);
    // Vnitřní pruh = Race Line, o něco světlejší.
    const inner = g.dense.map((_, i) => {
      const { p, n } = pointAt(g, i / 8);
      return `${(p.x + n.x * 0.3).toFixed(3)},${(p.y + n.y * 0.3).toFixed(3)}`;
    });
    el('path', { d: 'M' + inner.join('L') + 'Z', fill: 'none', stroke: '#4a525a', 'stroke-width': 0.5 }, root);
    el('path', { d: path, fill: 'none', stroke: '#cfd8dc', 'stroke-width': 0.03, 'stroke-dasharray': '0.15 0.15' }, root);

    // Hranice polí
    for (let i = 0; i < state.track.length; i++) {
      const { p, n } = pointAt(g, i);
      el('line', { x1: p.x + n.x * 0.58, y1: p.y + n.y * 0.58, x2: p.x - n.x * 0.58, y2: p.y - n.y * 0.58, stroke: '#5f6870', 'stroke-width': 0.04 }, root);
    }

    // Start / cíl
    {
      const { p, n } = pointAt(g, 0);
      for (let k = 0; k < 6; k++) {
        const a = -0.6 + k * 0.2;
        const b = a + 0.2;
        for (let r = 0; r < 2; r++) {
          const tdx = -n.y * 0.12 * (r ? 1 : -1);
          const tdy = n.x * 0.12 * (r ? 1 : -1);
          el('line', {
            x1: p.x + n.x * a + tdx / 2, y1: p.y + n.y * a + tdy / 2,
            x2: p.x + n.x * b + tdx / 2, y2: p.y + n.y * b + tdy / 2,
            stroke: (k + r) % 2 ? '#111' : '#fff', 'stroke-width': 0.12,
          }, root);
        }
      }
    }

    // Zatáčky: červená čára + značka s limitem vně trati
    for (const c of state.track.corners) {
      const { p, n } = pointAt(g, c.space + 1);
      el('line', { x1: p.x + n.x * 0.6, y1: p.y + n.y * 0.6, x2: p.x - n.x * 0.6, y2: p.y - n.y * 0.6, stroke: '#ff3d00', 'stroke-width': 0.12 }, root);
      const sx = p.x - n.x * 1.35;
      const sy = p.y - n.y * 1.35;
      el('circle', { cx: sx, cy: sy, r: 0.55, fill: '#fff', stroke: '#d50000', 'stroke-width': 0.14 }, root);
      const t = el('text', { x: sx, y: sy + 0.04, 'text-anchor': 'middle', 'dominant-baseline': 'middle', 'font-size': 0.7, 'font-weight': 800, fill: '#111' }, root);
      t.textContent = String(c.limit);
    }

    this.ghostLayer = el('g', {}, this.svg);
    this.carLayer = el('g', {}, this.svg);
    for (const car of state.cars) {
      const gEl = el('g', { class: 'car' }, this.carLayer);
      if (car.isHuman) el('circle', { r: 0.62, fill: 'none', stroke: '#fff', 'stroke-width': 0.08, class: 'halo' }, gEl);
      el('rect', {
        x: -0.38, y: -0.2, width: 0.76, height: 0.4, rx: 0.12,
        fill: CAR_FILL[car.color], stroke: car.isHuman ? '#fff' : '#000', 'stroke-width': car.isHuman ? 0.08 : 0.04,
      }, gEl);
      el('rect', { x: 0.08, y: -0.14, width: 0.16, height: 0.28, rx: 0.04, fill: 'rgba(0,0,0,.45)' }, gEl);
      const sp: CarSprite = { el: gEl, s: car.pos, lane: car.spot, from: { s: car.pos, lane: car.spot }, to: { s: car.pos, lane: car.spot }, t0: 0, dur: 0, hidden: false };
      this.sprites.set(car.id, sp);
    }
    this.focusId = state.cars.find((c) => c.isHuman)?.id ?? 0;
    this.update(state, true);
    const cam = this.targetCam();
    this.cam = cam;
  }

  update(state: GameState, instant = false) {
    const now = performance.now();
    for (const car of state.cars) {
      const sp = this.sprites.get(car.id);
      if (!sp) continue;
      sp.hidden = !!car.retired;
      sp.el.style.display = sp.hidden ? 'none' : '';
      if (sp.to.s === car.pos && sp.to.lane === car.spot && !instant) continue;
      sp.from = { s: sp.s, lane: sp.lane };
      sp.to = { s: car.pos, lane: car.spot };
      sp.t0 = now;
      const dist = Math.abs(sp.to.s - sp.from.s);
      sp.dur = instant ? 0 : Math.min(1100, 250 + dist * 55) / this.animSpeed;
    }
    const human = state.cars.find((c) => c.isHuman);
    if (human && !human.retired) this.focusId = human.id;
    this.kick();
  }

  /** Průhledné značky možného dojezdu. */
  setGhosts(spots: { pos: number; lane: number }[], color: CarColor) {
    if (!this.ghostLayer) return;
    this.ghostLayer.innerHTML = '';
    for (const s of spots) {
      const { x, y, angle } = spotPoint(this.geo, s.pos, s.lane);
      const g = el('g', { transform: `translate(${x},${y}) rotate(${angle})`, opacity: 0.45 }, this.ghostLayer);
      el('rect', { x: -0.38, y: -0.2, width: 0.76, height: 0.4, rx: 0.12, fill: CAR_FILL[color], stroke: '#fff', 'stroke-width': 0.05, 'stroke-dasharray': '0.1 0.08' }, g);
    }
  }

  setZoom(z: boolean) {
    this.zoom = z;
    this.kick();
  }

  isAnimating(): boolean {
    const now = performance.now();
    return [...this.sprites.values()].some((s) => now < s.t0 + s.dur);
  }

  private targetCam() {
    const r = this.svg.getBoundingClientRect();
    const aspect = r.width > 0 && r.height > 0 ? r.width / r.height : 1;
    if (this.zoom) {
      const sp = this.sprites.get(this.focusId);
      const c = sp ? spotPoint(this.geo, sp.s, 0.5) : { x: 0, y: 0 };
      const h = aspect < 1 ? 16 / aspect : 16;
      const w = h * aspect;
      return { x: c.x - w / 2, y: c.y - h / 2, w, h };
    }
    const b = this.geo.bounds;
    const m = 3;
    let w = b.maxX - b.minX + 2 * m;
    let h = b.maxY - b.minY + 2 * m;
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }

  private kick() {
    if (!this.raf && this.geo) this.raf = requestAnimationFrame(this.frame);
  }

  private frame = () => {
    this.raf = 0;
    const now = performance.now();
    let busy = false;
    for (const sp of this.sprites.values()) {
      const k = sp.dur ? Math.min(1, (now - sp.t0) / sp.dur) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      sp.s = sp.from.s + (sp.to.s - sp.from.s) * e;
      sp.lane = sp.from.lane + (sp.to.lane - sp.from.lane) * e;
      if (k < 1) busy = true;
      const { x, y, angle } = spotPoint(this.geo, sp.s, sp.lane);
      sp.el.setAttribute('transform', `translate(${x.toFixed(3)},${y.toFixed(3)}) rotate(${angle.toFixed(1)})`);
    }
    const t = this.targetCam();
    const f = 0.18;
    const c = this.cam;
    const d = Math.abs(t.x - c.x) + Math.abs(t.y - c.y) + Math.abs(t.w - c.w);
    if (d > 0.01) {
      // Kamera se nesmí „protočit“ přes celou trať – při velkém skoku přeskoč.
      if (d > 60) Object.assign(c, t);
      else {
        c.x += (t.x - c.x) * f;
        c.y += (t.y - c.y) * f;
        c.w += (t.w - c.w) * f;
        c.h += (t.h - c.h) * f;
        busy = true;
      }
    }
    this.svg.setAttribute('viewBox', `${c.x} ${c.y} ${c.w} ${c.h}`);
    if (busy) this.raf = requestAnimationFrame(this.frame);
  };
}
