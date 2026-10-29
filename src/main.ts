import './ui/styles.css';
import { ABILITY_INFO, COLOR_NAMES, COLORS, DIFFICULTIES, getTrack, LONG_TRACKS, SECTOR_INFO, TRACKS } from './engine/data';
import {
  advance,
  boostCost,
  canAdrenalineMove,
  canBoost,
  canScrap,
  canSlipstream,
  createGame,
  discardCards,
  distToCorner,
  draftTarget,
  DRAFT_PICKS,
  effectiveLimit,
  evalCorners,
  finishPos,
  humanCar,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  lapOf,
  nextCorner,
  pickDraft,
  placeOf,
  plusCount,
  previewCorners,
  raceOrder,
  randomSeed,
  react,
  sectorAt,
  sectorIndexAt,
  shiftOptions,
  slipLength,
  submitPlan,
  type ReactAction,
} from './engine/engine';
import type { Card, CarColor, GameState, Gear, RaceLength, Settings, Track } from './engine/types';
import { abilityRows, cardDetail, cardHtml } from './ui/cards';
import { buildGeometry } from './ui/geometry';
import { icon, installIcons } from './ui/icons';
import { CAR_FILL, carSvg, TrackView } from './ui/trackView';

const SAVE_KEY = 'heat-save-v2';
const PREFS_KEY = 'heat-prefs-v2';

const app = document.getElementById('app')!;
let state: GameState | null = null;
let view: TrackView | null = null;
let timer = 0;

type Overlay = null | 'log' | 'menu' | 'help' | 'info';

const ui = {
  round: -1,
  gear: 1 as Gear,
  selected: [] as number[],
  discardSel: [] as number[],
  draftSel: null as number | null,
  overlay: null as Overlay,
  infoHtml: '',
  confirmQuit: false,
  pin: null as number | null,
  fxSeen: 0,
  error: '',
  speedShown: -1,
};

interface Prefs {
  trackId: string;
  bots: number;
  botBonus: number;
  playerColor: CarColor;
  fast: boolean;
  garage: boolean;
  length: RaceLength;
}

const prefs: Prefs = {
  trackId: TRACKS[0].id,
  bots: 4,
  botBonus: 0,
  playerColor: 'red',
  fast: false,
  garage: true,
  length: 'short',
  ...load<Partial<Prefs>>(PREFS_KEY),
};
if (!TRACKS.some((t) => t.id === prefs.trackId)) prefs.trackId = TRACKS[0].id;

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function store(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* privátní režim apod. – hra jede i bez ukládání */
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function plural(n: number, one: string, few: string, many: string) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

// ---------- Náhled trati (miniatura) ----------

function trackThumb(t: Track, cls = 'thumb'): string {
  const g = buildGeometry(t);
  const b = g.bounds;
  const m = 2;
  const pts = g.dense.filter((_, i) => i % 2 === 0).map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  const corners = t.corners
    .map((c) => {
      const p = g.boundaries[c.space + 1] ?? g.boundaries[0];
      return `<circle cx="${p.x}" cy="${p.y}" r="1.1" fill="#fff" stroke="#e53935" stroke-width=".45"/><text x="${p.x}" y="${p.y + 0.05}" font-size="1.3" text-anchor="middle" dominant-baseline="central" fill="#111" font-weight="800">${c.limit}</text>`;
    })
    .join('');
  const s = g.boundaries[0];
  return `<svg class="${cls}" viewBox="${b.minX - m} ${b.minY - m} ${b.maxX - b.minX + 2 * m} ${b.maxY - b.minY + 2 * m}" aria-hidden="true">
    <polygon points="${pts}" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="2.2" stroke-linejoin="round"/>
    <polygon points="${pts}" fill="none" stroke="currentColor" stroke-width=".9" stroke-linejoin="round"/>
    <rect x="${s.x - 0.9}" y="${s.y - 0.9}" width="1.8" height="1.8" fill="#fff"/>${corners}</svg>`;
}

// ---------- Úvodní obrazovka ----------

function renderSetup() {
  clearTimeout(timer);
  state = null;
  view = null;
  const saved = load<GameState>(SAVE_KEY);
  const canResume = saved && saved.version === 2 && saved.phase !== 'gameover';
  const list = prefs.length === 'long' ? LONG_TRACKS : TRACKS;
  const sel = getTrack(prefs.trackId, prefs.length);
  app.innerHTML = `
    <div class="setup">
      <header class="hero">
        <div class="logo"><span class="heat">HEAT</span><span class="sub">závod proti Legendám</span></div>
        <div class="hero-track">${trackThumb(sel, 'thumb hero-thumb')}</div>
      </header>
      ${canResume ? `<button class="primary big" data-action="resume">${icon('play')} Pokračovat v rozehraném závodě</button>` : ''}
      <section>
        <h2>Trať <small>3 kola</small></h2>
        <div class="tracks" id="tracks">
          ${list.map((t) => `<button class="trackcard ${prefs.trackId === t.id ? 'on' : ''}" data-action="track" data-v="${t.id}">
            ${trackThumb(t)}
            <b>${esc(t.name)}</b>
            <span class="blurb">${esc(t.blurb)}</span>
            <span class="meta">${t.corners.length} zatáček · ${t.length} polí · limity ${Math.min(...t.corners.map((c) => c.limit))}–${Math.max(...t.corners.map((c) => c.limit))}</span>
          </button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Délka závodu</h2>
        <div class="seg two">
          <button class="${prefs.length === 'short' ? 'on' : ''}" data-action="length" data-v="short">Krátký<small>≈ 16–25 tahů</small></button>
          <button class="${prefs.length === 'long' ? 'on' : ''}" data-action="length" data-v="long">Dlouhý<small>≈ 22–36 tahů</small></button>
        </div>
      </section>
      <section class="row2">
        <div>
          <h2>Soupeři</h2>
          <div class="stepper">
            <button data-action="bots" data-v="-1" aria-label="Méně soupeřů">−</button>
            <b>${prefs.bots}</b>
            <button data-action="bots" data-v="1" aria-label="Více soupeřů">+</button>
          </div>
        </div>
        <div>
          <h2>Garáž</h2>
          <button class="toggle ${prefs.garage ? 'on' : ''}" data-action="garage" aria-pressed="${prefs.garage}">
            <span class="knob"></span><span>${prefs.garage ? 'Speciální karty' : 'Základní hra'}</span>
          </button>
        </div>
      </section>
      <section>
        <h2>Obtížnost Legend</h2>
        <div class="seg">
          ${DIFFICULTIES.map((d) => `<button class="${prefs.botBonus === d.bonus ? 'on' : ''}" data-action="diff" data-v="${d.bonus}">${d.label}</button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Tvoje auto</h2>
        <div class="cars">
          ${COLORS.map((c) => `<button class="carpick ${prefs.playerColor === c ? 'on' : ''}" data-action="color" data-v="${c}" aria-label="${COLOR_NAMES[c]}">
            <svg viewBox="-0.55 -0.35 1.1 0.7">${carSvg(c)}</svg></button>`).join('')}
        </div>
      </section>
      <div class="setup-foot">
        <button class="link" data-action="help">${icon('info')} Jak se hraje</button>
        <button class="primary big" data-action="start">Na start!</button>
      </div>
    </div>
    <div id="overlay"></div>`;
  renderOverlay();
  document.querySelector('.trackcard.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}

// ---------- Hra ----------

function startGame() {
  const settings: Settings = {
    trackId: prefs.trackId,
    bots: prefs.bots,
    botBonus: prefs.botBonus,
    playerColor: prefs.playerColor,
    seed: randomSeed(),
    garage: prefs.garage,
    length: prefs.length,
  };
  state = createGame(settings);
  ui.round = -1;
  ui.pin = null;
  ui.draftSel = null;
  if (state.phase === 'draft') renderDraft();
  else mountGame();
}

function renderDraft() {
  const s = state!;
  const d = s.draft!;
  const p = humanCar(s).player!;
  const picked = p.deck.filter((c) => c.kind === 'special');
  app.innerHTML = `
    <div class="draft">
      <header>
        <div class="eyebrow">Garáž · výběr ${d.pick} / ${DRAFT_PICKS}</div>
        <h1>Vyber si kartu do balíčku</h1>
        <p>Speciální karty nahradí startovní upgrady. Podržením karty kdykoli ve hře uvidíš její popis.</p>
      </header>
      <div class="offers">
        ${d.offer.map((c) => `<button class="offer ${ui.draftSel === c.id ? 'on' : ''}" data-action="draftsel" data-v="${c.id}">
          <div class="offer-card">${cardHtml(c, 'static big')}</div>
          <div class="offer-text">
            <div class="spd">${c.plus ? `Rychlost ${'+'.repeat(c.plus)} <small>(náhodně ${c.plus === 1 ? '1–4' : '2–8'})</small>` : `Rychlost ${c.value}`}</div>
            ${abilityRows(c)}
          </div>
        </button>`).join('')}
      </div>
      ${picked.length ? `<div class="picked"><span>Už máš:</span>${picked.map((c) => cardHtml(c, 'static mini')).join('')}</div>` : ''}
      <button class="primary big" data-action="draftpick" ${ui.draftSel === null ? 'disabled' : ''}>Vzít kartu</button>
    </div>
    <div id="overlay"></div>`;
}

function mountGame() {
  app.innerHTML = `
    <div class="game">
      <header class="topbar" id="topbar"></header>
      <div class="standings" id="standings"></div>
      <div class="trackwrap">
        <svg id="track" preserveAspectRatio="xMidYMid meet"></svg>
        <div class="hud" id="hud"></div>
        <div class="trackbtns">
          <button data-action="follow" id="followBtn" aria-label="Vycentrovat na moje auto">${icon('target')}</button>
          <button data-action="fit" aria-label="Celá trať">${icon('fit')}</button>
          <button data-action="log" aria-label="Záznam závodu">${icon('log')}</button>
        </div>
        <div class="pininfo" id="pininfo"></div>
      </div>
      <div class="dash" id="dash"></div>
      <div class="panel" id="panel"></div>
    </div>
    <div id="overlay"></div>`;
  view = new TrackView(document.getElementById('track') as unknown as SVGSVGElement, {
    onTapSpace: (space) => {
      ui.pin = ui.pin === space ? null : space;
      renderPin();
    },
    onTapSector: (i) => showSector(i),
    onTapCorner: (i) => showCorner(i),
    onCameraMode: (m) => document.getElementById('followBtn')?.classList.toggle('on', m === 'follow'),
  });
  view.animSpeed = prefs.fast ? 2.2 : 1;
  view.setTrack(state!);
  document.getElementById('followBtn')?.classList.add('on');
  ui.fxSeen = state!.fxCounter;
  render();
  pump();
}

function save() {
  if (state) store(SAVE_KEY, state.phase === 'gameover' ? null : state);
}

/** Posouvá vyhodnocení kola po jednom autě s pauzou na animaci. */
function pump() {
  clearTimeout(timer);
  if (!state || state.phase !== 'resolve' || state.pending) return;
  if (humanCar(state).retired) {
    // Hráč dojel – zbytek závodu dojede bez animací.
    let guard = 0;
    while (state.phase === 'resolve' && !state.pending && guard++ < 10000) advance(state);
    save();
    render();
    return;
  }
  const before = state.cars.map((c) => c.pos + ':' + c.spot).join();
  advance(state);
  const moved = before !== state.cars.map((c) => c.pos + ':' + c.spot).join();
  save();
  render();
  timer = window.setTimeout(pump, moved ? (prefs.fast ? 380 : 820) : 60);
}

function render() {
  if (!state || !view) return;
  const s = state;
  const me = humanCar(s);
  const p = me.player!;
  if (ui.round !== s.round) {
    ui.round = s.round;
    ui.gear = p.gear;
    ui.selected = [];
    ui.discardSel = [];
  }

  // Horní lišta
  const lap = lapOf(s, Math.max(0, me.pos));
  document.getElementById('topbar')!.innerHTML = `
    <button class="icon" data-action="menu" aria-label="Menu">${icon('menu')}</button>
    <div class="tb-item"><small>Tah</small><b>${s.round}</b></div>
    <div class="tb-item"><small>Kolo</small><b>${me.retired ? s.track.laps : lap}<i>/${s.track.laps}</i></b></div>
    <div class="tb-item"><small>Pořadí</small><b>${placeOf(s, me.id)}<i>/${s.cars.length}</i></b></div>
    <div class="tb-item"><small>Do cíle</small><b>${Math.max(0, finishPos(s) - me.pos)}</b></div>`;

  // Pořadí
  const order = [...s.results.map((id) => s.cars[id]), ...raceOrder(s)];
  document.getElementById('standings')!.innerHTML = order
    .map((c, i) => `<span class="chip ${c.isHuman ? 'me' : ''} ${c.retired ? 'fin' : ''} ${s.turn?.carId === c.id || (s.phase === 'resolve' && !s.turn && s.turnOrder[s.turnIdx] === c.id) ? 'active' : ''}">
      <b>${i + 1}</b><i style="--c:${CAR_FILL[c.color]}"></i>${c.isHuman ? 'Ty' : COLOR_NAMES[c.color]}${c.retired ? icon('flag') : ''}</span>`)
    .join('');

  // HUD: příští zatáčka + úsek, kde stojím
  const hud = document.getElementById('hud')!;
  if (me.retired) hud.innerHTML = '';
  else {
    const nc = nextCorner(s, me.pos);
    const secI = sectorIndexAt(s, me.pos);
    const sec = SECTOR_INFO[s.sectors[secI]];
    hud.innerHTML = `
      ${nc ? `<button class="hud-chip" data-action="corner" data-v="${nc.idx}"><span class="sign">${effectiveLimit(s, nc.idx)}</span>zatáčka za ${nc.abs - me.pos + 1}</button>` : `<span class="hud-chip">${icon('flag')} cíl za ${finishPos(s) - me.pos}</span>`}
      <button class="hud-chip" data-action="sector" data-v="${secI}" style="--sc:${sec.color}">${icon(s.sectors[secI])}${sec.short}</button>`;
  }

  // Palubní deska
  const heatPips = Array.from({ length: Math.max(p.engine.length, 1) }, (_, i) => `<i class="${i < p.engine.length ? 'on' : ''}"></i>`).join('');
  document.getElementById('dash')!.innerHTML = `
    <div class="gauge engine" title="Heat v motoru"><small>Motor</small><b>${icon('heat')}${p.engine.length}</b><span class="pips">${heatPips}</span></div>
    <div class="gauge"><small>Balíček</small><b>${icon('deck')}${p.deck.length}</b></div>
    <div class="gauge"><small>Odhoz</small><b>${icon('discard')}${p.discard.length}</b></div>
    <div class="gauge gear"><small>Převod</small><b class="gearnum">${p.gear}</b></div>`;

  view.update(s);
  renderPanel();
  renderPin();
  renderOverlay();
  playFx();
}

function playFx() {
  const s = state!;
  for (const f of s.fx) {
    if (f.n <= ui.fxSeen) continue;
    view?.playFx(f.type, f.carId, f.value);
  }
  ui.fxSeen = s.fxCounter;
}

function renderPin() {
  const s = state;
  const box = document.getElementById('pininfo');
  if (!s || !view || !box) return;
  if (ui.pin === null) {
    view.setPin(null);
    box.innerHTML = '';
    return;
  }
  const me = humanCar(s);
  const L = s.track.length;
  const mySpace = ((me.pos % L) + L) % L;
  const ahead = (((ui.pin - mySpace) % L) + L) % L;
  view.setPin(ui.pin, ahead ? `+${ahead}` : 'ty');
  const sec = SECTOR_INFO[sectorAt(s, ui.pin)];
  box.innerHTML = `<button class="hud-chip" data-action="unpin">
    <b>${ahead ? `${ahead} ${plural(ahead, 'pole', 'pole', 'polí')} před tebou` : 'Tady stojíš'}</b>
    · do zatáčky ${distToCorner(s, ui.pin)} · ${sec.short} ${icon('close')}</button>`;
}

function sortHand(cards: Card[]): Card[] {
  const rank = (c: Card) => ({ basic: 0, upgrade: 1, special: 2, stress: 3, heat: 4 })[c.kind];
  return [...cards].sort((a, b) => rank(a) - rank(b) || (a.value ?? 0) - (b.value ?? 0));
}

function handHtml(cards: Card[], mode: 'plan' | 'discard' | 'view') {
  return `<div class="hand">${sortHand(cards)
    .map((c) => {
      let cls = '';
      if (mode === 'plan') cls = !isPlayable(c) ? 'disabled' : ui.selected.includes(c.id) ? 'selected' : '';
      else if (mode === 'discard') cls = !isDiscardable(c) ? 'disabled' : ui.discardSel.includes(c.id) ? 'selected discard' : '';
      else cls = 'view';
      return cardHtml(c, cls);
    })
    .join('')}</div>`;
}

function cornersHtml(from: number, to: number, speed: number, heat: number, label = ''): string {
  const s = state!;
  const checks = previewCorners(s, from, to, speed);
  if (!checks.length) return '';
  const ev = evalCorners(checks, heat);
  const parts = checks.map((c) => `<span class="cz ${c.over ? 'over' : 'ok'}"><span class="sign">${c.limit}</span>${c.over ? `${icon('heat')}${c.over}` : 'OK'}</span>`);
  return `<div class="corners">${label}${parts.join('')}${ev.spin ? `<span class="cz spin">SMYK!</span>` : ''}</div>`;
}

function renderPanel() {
  const s = state!;
  const me = humanCar(s);
  const p = me.player!;
  const panel = document.getElementById('panel')!;
  view!.setPlan(null);

  if (s.phase === 'gameover') {
    const podium = s.results.slice(0, 3);
    panel.innerHTML = `
      <div class="results">
        <h2>${placeOf(s, me.id) === 1 ? 'Vítězství!' : `Dojel jsi ${placeOf(s, me.id)}.`}</h2>
        <div class="podium">${[1, 0, 2].map((k) => {
          const id = podium[k];
          if (id === undefined) return '<div></div>';
          const c = s.cars[id];
          return `<div class="step s${k + 1} ${c.isHuman ? 'me' : ''}"><svg viewBox="-0.55 -0.35 1.1 0.7">${carSvg(c.color, c.isHuman)}</svg><b>${k + 1}</b><span>${c.isHuman ? 'Ty' : COLOR_NAMES[c.color]}</span></div>`;
        }).join('')}</div>
        <ol start="4">${s.results.slice(3).map((id) => {
          const c = s.cars[id];
          return `<li class="${c.isHuman ? 'me' : ''}"><i style="--c:${CAR_FILL[c.color]}"></i>${esc(c.name)}</li>`;
        }).join('')}</ol>
        <button class="primary big" data-action="newgame">Nový závod</button>
      </div>`;
    return;
  }

  if (s.phase === 'plan' && !me.retired) {
    const opts = shiftOptions(p);
    const opt = opts.find((o) => o.gear === ui.gear)!;
    const cluttered = isClutteredForGear(p, ui.gear);
    const sel = ui.selected.map((id) => p.hand.find((c) => c.id === id)!).filter(Boolean);
    const need = cluttered ? p.hand.filter(isPlayable).length : ui.gear;
    let preview = '';
    if (cluttered) {
      preview = `<div class="warn">Ucpaná ruka: málo hratelných karet pro ${ui.gear}. převod. Auto se nepohne a převod spadne na 1.</div>`;
    } else if (sel.length) {
      const fixed = sel.reduce((a, c) => a + (plusCount(c) ? 0 : c.value ?? 0), 0);
      const k = sel.reduce((a, c) => a + plusCount(c), 0);
      const min = fixed + k;
      const max = fixed + 4 * k;
      const heat = p.engine.length - opt.cost;
      preview = `<div class="speed">Rychlost <b>${min === max ? min : `${min}–${max}`}</b>${sel.length < need ? ` <small>vyber ještě ${need - sel.length}</small>` : ''}</div>
        ${cornersHtml(me.pos, me.pos + max, max, heat)}`;
      view!.setPlan({ from: me.pos, min, max, color: me.color });
    } else {
      preview = `<div class="hint">Zvol převod a vyber ${ui.gear} ${plural(ui.gear, 'kartu', 'karty', 'karet')}. Podrž kartu pro popis.</div>`;
    }
    const ready = cluttered || sel.length === ui.gear;
    panel.innerHTML = `
      <div class="planrow">
        <div class="shifter" role="group" aria-label="Převod">
          ${opts.map((o) => `<button class="gearbtn ${o.gear === ui.gear ? 'on' : ''} ${o.gear === p.gear ? 'cur' : ''}" data-action="gear" data-v="${o.gear}" ${o.allowed ? '' : 'disabled'}>
            ${o.gear}${o.cost ? `<i>${icon('heat')}1</i>` : ''}</button>`).join('')}
        </div>
        <div class="preview">${preview}</div>
      </div>
      ${handHtml(p.hand, 'plan')}
      ${ui.error ? `<div class="error">${esc(ui.error)}</div>` : ''}
      <button class="primary go" data-action="go" ${ready ? '' : 'disabled'}>${cluttered ? 'Pokračovat (ucpaná ruka)' : 'Odhalit a jet'}</button>`;
    return;
  }

  if (s.pending?.type === 'react' && s.turn) {
    const t = s.turn;
    const heat = p.engine.length;
    const slip = canSlipstream(s);
    const slen = slipLength(s);
    const dt = draftTarget(s);
    const pop = ui.speedShown !== t.speed ? 'pop' : '';
    ui.speedShown = t.speed;
    const actions: string[] = [];
    if (!t.slipCount) {
      actions.push(`<button class="act boost" data-action="react" data-v="boost" ${canBoost(s) ? '' : 'disabled'}>${icon('boost')}<span>Boost<small>${boostCost(s) ? `${icon('heat')}1 · ` : 'zdarma · '}+1–4</small></span></button>`);
      if (t.adrenaline) actions.push(`<button class="act adr" data-action="react" data-v="adrenaline" ${canAdrenalineMove(s) ? '' : 'disabled'}>${icon('adrenaline')}<span>Adrenalin<small>+1 pole</small></span></button>`);
      if (t.draftLeft) actions.push(`<button class="act draft" data-action="react" data-v="draft" ${dt !== undefined ? '' : 'disabled'}>${icon('draft')}<span>Dojezd<small>${dt !== undefined ? `+${dt - me.pos} za auto` : `nikdo do ${t.draftLeft}`}</small></span></button>`);
    }
    if (t.scrapLeft) actions.push(`<button class="act" data-action="react" data-v="scrap" ${canScrap(s) ? '' : 'disabled'}>${icon('scrap')}<span>Koš<small>${t.scrapLeft} z balíčku</small></span></button>`);
    actions.push(`<button class="act slip" data-action="react" data-v="slipstream" ${slip ? '' : 'disabled'}>${icon(t.slipCount ? 'doubleSlip' : 'slipBoost')}<span>${t.slipCount ? 'Předjet znovu' : 'Předjetí'}<small>+${slen} pole${t.slipMax > 1 ? ` · ${t.slipMax - t.slipCount}×` : ''}</small></span></button>`);
    panel.innerHTML = `
      <div class="sheet-title"><span>Rychlost</span><b class="${pop}">${t.speed}</b>${t.adrenaline ? '<span class="tag adr">Adrenalin</span>' : ''}${t.slipCount ? '<span class="tag">po předjetí</span>' : ''}</div>
      <div class="preview">
        ${cornersHtml(t.startPos, me.pos, t.speed, heat) || '<div class="hint">V tomhle tahu žádná zatáčka.</div>'}
        ${slip ? cornersHtml(t.startPos, me.pos + slen, t.speed, heat, '<span class="lbl">s předjetím:</span>') : ''}
      </div>
      <div class="actions">${actions.join('')}</div>
      ${handHtml(p.hand, 'view')}
      <button class="primary go" data-action="react" data-v="continue">Pokračovat ${icon('play')}</button>`;
    if (slip) view!.setPlan({ from: me.pos, min: slen, max: slen, color: me.color });
    return;
  }
  ui.speedShown = -1;

  if (s.pending?.type === 'discard') {
    const n = ui.discardSel.length;
    panel.innerHTML = `
      <div class="sheet-title"><span>Odhoď, co nechceš</span><small>nepovinné · Stress a Heat nejdou</small></div>
      ${handHtml(p.hand, 'discard')}
      <button class="primary go" data-action="discard">${n ? `Odhodit ${n} a dobrat` : 'Nic neodhazovat'}</button>`;
    return;
  }

  // Čekání na ostatní
  const activeId = s.turn ? s.turn.carId : s.turnOrder[s.turnIdx];
  const active = activeId !== undefined ? s.cars[activeId] : undefined;
  panel.innerHTML = `
    <div class="sheet-title wait">${active && !active.isHuman ? `<i class="dot" style="--c:${CAR_FILL[active.color]}"></i> Jede ${esc(active.name)}…` : 'Vyhodnocuji…'}</div>
    ${handHtml(p.hand, 'view')}
    <button class="secondary" data-action="fast">${icon('ff')} ${prefs.fast ? 'Normální rychlost' : 'Zrychlit'}</button>`;
}

// ---------- Overlaye ----------

function showInfo(html: string) {
  ui.overlay = 'info';
  ui.infoHtml = html;
  renderOverlay();
}

function showSector(i: number) {
  const s = state!;
  const type = s.sectors[i];
  const info = SECTOR_INFO[type];
  showInfo(`<div class="infohead" style="--sc:${info.color}">${icon(type, 'ic big')}<div><small>Úsek ${i + 1} z ${s.sectors.length}</small><h3>${info.name}</h3></div></div>
    <p>${info.desc}</p><p class="note">Úsek končí zatáčkou s limitem ${effectiveLimit(s, i)}. Speciality úseků se losují pro každý závod znovu.</p>`);
}

function showCorner(i: number) {
  const s = state!;
  const c = s.track.corners[i];
  const lim = effectiveLimit(s, i);
  showInfo(`<div class="infohead"><span class="sign big">${lim}</span><div><small>Zatáčka ${i + 1}</small><h3>Limit ${lim}</h3></div></div>
    <p>Projedeš-li zatáčku rychlostí vyšší než ${lim}, zaplatíš rozdíl v Heat z motoru. Když nemáš dost, dostaneš smyk.</p>
    ${lim !== c.limit ? `<p class="note">Základní limit ${c.limit}, úsek „${SECTOR_INFO[s.sectors[i]].name}“ ho mění na ${lim}.</p>` : ''}`);
}

function renderOverlay() {
  const o = document.getElementById('overlay');
  if (!o) return;
  const shell = (body: string, cls = '') =>
    `<div class="overlay" data-action="close"><div class="drawer ${cls}" data-stop><div class="grab"></div>${body}</div></div>`;
  if (ui.overlay === 'log' && state) {
    const s = state;
    o.innerHTML = shell(`
      <div class="drawer-head"><b>Záznam závodu</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
      <ul class="log">${[...s.log].reverse().slice(0, 150).map((e) => {
        const c = e.carId !== undefined ? s.cars[e.carId] : undefined;
        return `<li class="${e.kind ?? ''}"><span class="r">${e.round}</span>${c ? `<i class="dot" style="--c:${CAR_FILL[c.color]}"></i>` : ''}<span>${esc(e.text)}</span></li>`;
      }).join('')}</ul>`);
  } else if (ui.overlay === 'menu' && state) {
    const s = state;
    o.innerHTML = shell(`
      <div class="drawer-head"><b>${esc(s.track.name)}</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
      <h4>Úseky v tomto závodě</h4>
      <ul class="sectors">${s.sectors.map((t, i) => `<li style="--sc:${SECTOR_INFO[t].color}">${icon(t)}<div><b>${i + 1}. ${SECTOR_INFO[t].name}</b><span>${SECTOR_INFO[t].desc}</span></div><span class="sign">${effectiveLimit(s, i)}</span></li>`).join('')}</ul>
      <div class="menu-btns">
        <button class="secondary" data-action="help">${icon('info')} Jak se hraje</button>
        <button class="secondary" data-action="fast">${icon('ff')} ${prefs.fast ? 'Animace: normální' : 'Animace: rychlé'}</button>
        <button class="secondary danger" data-action="quit">${ui.confirmQuit ? 'Opravdu ukončit? Ťukni znovu' : 'Ukončit závod'}</button>
      </div>`, 'menu');
  } else if (ui.overlay === 'help') {
    o.innerHTML = shell(helpHtml(), 'help');
  } else if (ui.overlay === 'info') {
    o.innerHTML = shell(`<div class="drawer-head"><span></span><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>${ui.infoHtml}`, 'info');
  } else o.innerHTML = '';
}

function helpHtml() {
  return `<div class="drawer-head"><b>Jak se hraje</b><button class="icon" data-action="close" aria-label="Zavřít">${icon('close')}</button></div>
    <ol>
      <li><b>Převod</b> = kolik karet zahraješ. O 1 nahoru/dolů zdarma, o 2 stojí ${icon('heat')}1.</li>
      <li><b>Karty</b>: součet = rychlost = počet polí. Heat nejde hrát. Stress a karty s <b>+</b> přidají náhodně 1–4 za každé +.</li>
      <li><b>Zatáčky</b>: jedeš-li rychleji než limit v kolečku, zaplatíš rozdíl v ${icon('heat')} z motoru. Nemáš dost → <b>smyk</b>: zpět před zatáčku, Stress do ruky, převod 1.</li>
      <li><b>Čísla u polí</b> ukazují, kolik polí zbývá do další zatáčky (0 = těsně před ní).</li>
      <li><b>Po pohybu</b>: Boost (${icon('heat')}1, +1–4, zvýší rychlost), Předjetí/slipstream (+2 pole, stojíš-li vedle auta nebo těsně za ním; rychlost nezvyšuje).</li>
      <li><b>Chlazení</b>: na 1. převodu vrátíš 3 Heat z ruky do motoru, na 2. převodu 1. Děje se samo.</li>
      <li><b>Adrenalin</b> (od 2. tahu): poslední auto (při 5+ autech dvě) má +1 pole a +1 chlazení.</li>
      <li><b>Speciální karty</b> z Garáže: ${Object.values(ABILITY_INFO).map((a) => a.name).join(', ')}. Podrž kartu pro popis.</li>
      <li><b>Úseky</b> mezi zatáčkami mají pro každý závod náhodnou specialitu (barevný pruh a ikonka; ťukni na ni).</li>
      <li><b>Mapa</b>: táhni prstem, dvěma prsty přibliž/oddal, ťukni na pole pro vzdálenost. ${icon('target')} vycentruje na tvé auto, ${icon('fit')} ukáže celou trať.</li>
      <li>Závod má <b>3 kola</b>. Vyhrává, kdo první projede cílem počtvrté (start se počítá jako první průjezd).</li>
    </ol>`;
}

// ---------- Ovládání ----------

let longPressed = false;
let pressTimer = 0;
let pressStart: { x: number; y: number } | null = null;

app.addEventListener('pointerdown', (ev) => {
  longPressed = false;
  const cardEl = (ev.target as HTMLElement).closest<HTMLElement>('[data-card]');
  if (!cardEl) return;
  pressStart = { x: ev.clientX, y: ev.clientY };
  clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => {
    const id = Number(cardEl.dataset.card);
    const card = findCard(id);
    if (!card) return;
    longPressed = true;
    navigator.vibrate?.(15);
    showInfo(cardDetail(card));
  }, 430);
});
app.addEventListener('pointermove', (ev) => {
  if (pressStart && Math.hypot(ev.clientX - pressStart.x, ev.clientY - pressStart.y) > 10) clearTimeout(pressTimer);
});
['pointerup', 'pointercancel'].forEach((t) => app.addEventListener(t, () => clearTimeout(pressTimer)));
app.addEventListener('contextmenu', (ev) => {
  if ((ev.target as HTMLElement).closest('[data-card]')) ev.preventDefault();
});

function findCard(id: number): Card | undefined {
  const s = state;
  if (!s) return undefined;
  const p = humanCar(s).player!;
  return [...p.hand, ...p.deck, ...p.play, ...p.discard, ...(s.draft?.offer ?? [])].find((c) => c.id === id);
}

app.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  const stop = target.closest('[data-stop]');
  const actEl = target.closest<HTMLElement>('[data-action],[data-card]');
  // Klik uvnitř šuplíku nesmí probublat na „zavřít“ na pozadí overlaye.
  if (!actEl || (stop && !stop.contains(actEl))) return;
  if (longPressed) {
    longPressed = false;
    return;
  }
  ui.error = '';

  if (actEl.dataset.card && !actEl.dataset.action) return onCard(Number(actEl.dataset.card));

  const v = actEl.dataset.v ?? '';
  switch (actEl.dataset.action) {
    case 'track':
      prefs.trackId = v;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'bots':
      prefs.bots = Math.min(5, Math.max(1, prefs.bots + Number(v)));
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'diff':
      prefs.botBonus = Number(v);
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'color':
      prefs.playerColor = v as CarColor;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'length':
      prefs.length = v as RaceLength;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'garage':
      prefs.garage = !prefs.garage;
      store(PREFS_KEY, prefs);
      return renderSetupKeepScroll();
    case 'start':
      ui.overlay = null;
      return startGame();
    case 'resume': {
      state = load<GameState>(SAVE_KEY);
      ui.round = -1;
      if (state?.phase === 'draft') return renderDraft();
      return mountGame();
    }
    case 'draftsel':
      ui.draftSel = Number(v);
      return renderDraft();
    case 'draftpick': {
      if (ui.draftSel === null || !state) return;
      pickDraft(state, ui.draftSel);
      ui.draftSel = null;
      save();
      return state.phase === 'draft' ? renderDraft() : mountGame();
    }
    case 'help':
      ui.overlay = 'help';
      return renderOverlay();
    case 'close':
      ui.overlay = null;
      ui.confirmQuit = false;
      return renderOverlay();
    case 'menu':
      ui.overlay = 'menu';
      ui.confirmQuit = false;
      return renderOverlay();
    case 'log':
      ui.overlay = 'log';
      return renderOverlay();
    case 'sector':
      return showSector(Number(v));
    case 'corner':
      return showCorner(Number(v));
    case 'unpin':
      ui.pin = null;
      return renderPin();
    case 'quit':
      // confirm() v artefaktu nefunguje – potvrzení druhým ťuknutím.
      if (!ui.confirmQuit) {
        ui.confirmQuit = true;
        return renderOverlay();
      }
      ui.confirmQuit = false;
      store(SAVE_KEY, null);
      ui.overlay = null;
      return renderSetup();
    case 'newgame':
      ui.overlay = null;
      return renderSetup();
    case 'follow':
      return view?.follow();
    case 'fit':
      return view?.fit();
    case 'fast':
      prefs.fast = !prefs.fast;
      store(PREFS_KEY, prefs);
      if (view) view.animSpeed = prefs.fast ? 2.2 : 1;
      ui.overlay = null;
      return render();
    case 'gear': {
      ui.gear = Number(v) as Gear;
      while (ui.selected.length > ui.gear) ui.selected.shift();
      return render();
    }
    case 'go': {
      const s = state!;
      const p = humanCar(s).player!;
      const ids = isClutteredForGear(p, ui.gear) ? p.hand.filter(isPlayable).map((c) => c.id) : ui.selected;
      const err = submitPlan(s, humanCar(s).id, ui.gear, ids);
      if (err) ui.error = err;
      ui.selected = [];
      ui.pin = null;
      view?.follow();
      save();
      render();
      return pump();
    }
    case 'react': {
      const err = react(state!, v as ReactAction);
      if (err) ui.error = err;
      save();
      render();
      return pump();
    }
    case 'discard': {
      discardCards(state!, ui.discardSel);
      ui.discardSel = [];
      save();
      render();
      return pump();
    }
  }
});

function renderSetupKeepScroll() {
  const el = document.querySelector('.setup');
  const top = el?.scrollTop ?? 0;
  const tracksLeft = document.getElementById('tracks')?.scrollLeft ?? 0;
  renderSetup();
  const el2 = document.querySelector('.setup');
  if (el2) el2.scrollTop = top;
  const t2 = document.getElementById('tracks');
  if (t2) t2.scrollLeft = tracksLeft;
}

function onCard(id: number) {
  const s = state;
  if (!s) return;
  const p = humanCar(s).player!;
  const card = p.hand.find((c) => c.id === id);
  if (!card) return;
  if (s.phase === 'plan') {
    if (!isPlayable(card)) return;
    if (ui.selected.includes(id)) ui.selected = ui.selected.filter((x) => x !== id);
    else {
      ui.selected.push(id);
      while (ui.selected.length > ui.gear) ui.selected.shift();
    }
    navigator.vibrate?.(8);
    return render();
  }
  if (s.pending?.type === 'discard') {
    if (!isDiscardable(card)) return;
    ui.discardSel = ui.discardSel.includes(id) ? ui.discardSel.filter((x) => x !== id) : [...ui.discardSel, id];
    return render();
  }
  // Mimo výběr ťuknutí na kartu ukáže její popis.
  showInfo(cardDetail(card));
}

installIcons();
renderSetup();
