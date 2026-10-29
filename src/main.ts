import './ui/styles.css';
import { COLOR_NAMES, COLORS, DIFFICULTIES, TRACKS } from './engine/data';
import {
  advance,
  canAdrenalineMove,
  canBoost,
  canSlipstream,
  createGame,
  discardCards,
  evalCorners,
  finishPos,
  humanCar,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  lapOf,
  nextCorner,
  previewCorners,
  raceOrder,
  randomSeed,
  react,
  shiftOptions,
  submitPlan,
  type ReactAction,
} from './engine/engine';
import type { Card, CarColor, GameState, Gear, Settings } from './engine/types';
import { CAR_FILL, TrackView } from './ui/trackView';

const SAVE_KEY = 'heat-save-v1';
const PREFS_KEY = 'heat-prefs-v1';

const app = document.getElementById('app')!;
let state: GameState | null = null;
let view: TrackView | null = null;
let timer = 0;

const ui = {
  round: -1,
  gear: 1 as Gear,
  selected: [] as number[],
  discardSel: [] as number[],
  overlay: null as null | 'log' | 'menu' | 'help',
  confirmQuit: false,
  error: '',
};

interface Prefs {
  trackId: string;
  bots: number;
  botBonus: number;
  playerColor: CarColor;
  zoom: boolean;
  fast: boolean;
}

const prefs: Prefs = {
  trackId: TRACKS[0].id,
  bots: 4,
  botBonus: 0,
  playerColor: 'red',
  zoom: true,
  fast: false,
  ...load<Partial<Prefs>>(PREFS_KEY),
};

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

// ---------- Úvodní obrazovka ----------

function renderSetup() {
  clearTimeout(timer);
  state = null;
  view = null;
  const saved = load<GameState>(SAVE_KEY);
  const canResume = saved && saved.version === 1 && saved.phase !== 'gameover';
  app.innerHTML = `
    <div class="setup">
      <h1><span>HEAT</span> závod</h1>
      ${canResume ? `<button class="primary big" data-action="resume">Pokračovat v rozehrané hře</button>` : ''}
      <section>
        <h2>Trať</h2>
        <div class="choices">
          ${TRACKS.map((t) => `<button class="choice ${prefs.trackId === t.id ? 'on' : ''}" data-action="track" data-v="${t.id}">
            ${esc(t.name)}<small>${t.length} polí · ${t.laps} kola · ${t.corners.length} zatáček</small></button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Počet botů (Legendy)</h2>
        <div class="stepper">
          <button data-action="bots" data-v="-1" aria-label="Méně">−</button>
          <b>${prefs.bots}</b>
          <button data-action="bots" data-v="1" aria-label="Více">+</button>
        </div>
      </section>
      <section>
        <h2>Obtížnost</h2>
        <div class="choices row">
          ${DIFFICULTIES.map((d) => `<button class="choice ${prefs.botBonus === d.bonus ? 'on' : ''}" data-action="diff" data-v="${d.bonus}">${d.label}</button>`).join('')}
        </div>
      </section>
      <section>
        <h2>Tvoje barva</h2>
        <div class="swatches">
          ${COLORS.map((c) => `<button class="swatch ${prefs.playerColor === c ? 'on' : ''}" style="--c:${CAR_FILL[c]}" data-action="color" data-v="${c}" aria-label="${COLOR_NAMES[c]}"></button>`).join('')}
        </div>
      </section>
      <button class="primary big" data-action="start">Start závodu</button>
      <button class="link" data-action="help">Jak se hraje</button>
    </div>
    ${ui.overlay === 'help' ? helpOverlay() : ''}`;
}

// ---------- Hra ----------

function startGame() {
  const settings: Settings = {
    trackId: prefs.trackId,
    bots: prefs.bots,
    botBonus: prefs.botBonus,
    playerColor: prefs.playerColor,
    seed: randomSeed(),
  };
  state = createGame(settings);
  ui.round = -1;
  mountGame();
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
          <button data-action="zoom" id="zoomBtn" aria-label="Přiblížení"></button>
          <button data-action="log" aria-label="Záznam">≡</button>
        </div>
      </div>
      <div class="dash" id="dash"></div>
      <div class="panel" id="panel"></div>
      <div id="overlay"></div>
    </div>`;
  view = new TrackView(document.getElementById('track') as unknown as SVGSVGElement);
  view.zoom = prefs.zoom;
  view.animSpeed = prefs.fast ? 2.2 : 1;
  view.setTrack(state!);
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
  const human = humanCar(state);
  if (human.retired) {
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
  timer = window.setTimeout(pump, moved ? (prefs.fast ? 380 : 800) : 60);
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
  const order = raceOrder(s);
  const place = me.retired ? s.results.indexOf(me.id) + 1 : s.results.length + order.findIndex((c) => c.id === me.id) + 1;
  document.getElementById('topbar')!.innerHTML = `
    <button class="icon" data-action="menu" aria-label="Menu">☰</button>
    <div class="tb-item"><small>Tah</small><b>${s.round}</b></div>
    <div class="tb-item"><small>Kolo</small><b>${lapOf(s, Math.max(0, me.pos))}/${s.track.laps}</b></div>
    <div class="tb-item"><small>Pořadí</small><b>${place}./${s.cars.length}</b></div>
    <div class="tb-item"><small>Do cíle</small><b>${Math.max(0, finishPos(s) - me.pos)}</b></div>`;

  // Pořadí
  const done = s.results.map((id) => s.cars[id]);
  document.getElementById('standings')!.innerHTML = [...done, ...order]
    .map((c, i) => `<span class="chip ${c.isHuman ? 'me' : ''} ${c.retired ? 'fin' : ''} ${s.turn?.carId === c.id ? 'active' : ''}">
      <i style="--c:${CAR_FILL[c.color]}"></i>${i + 1}${c.retired ? '🏁' : ''}</span>`)
    .join('');

  // HUD: příští zatáčka
  const nc = nextCorner(s, me.pos);
  document.getElementById('hud')!.innerHTML = me.retired
    ? ''
    : nc
      ? `<span class="corner-chip"><b>${nc.corner.limit}</b> zatáčka za ${nc.abs - me.pos + 1} ${plural(nc.abs - me.pos + 1, 'pole', 'pole', 'polí')}</span>`
      : `<span class="corner-chip fin">🏁 cíl za ${finishPos(s) - me.pos}</span>`;
  document.getElementById('zoomBtn')!.textContent = view.zoom ? '⤢' : '⌖';

  // Palubní deska
  document.getElementById('dash')!.innerHTML = `
    <div class="gauge heat" title="Heat v motoru"><small>Motor</small><b>🔥 ${p.engine.length}</b></div>
    <div class="gauge"><small>Balíček</small><b>${p.deck.length}</b></div>
    <div class="gauge"><small>Odhoz</small><b>${p.discard.length}</b></div>
    <div class="gauge gear"><small>Převod</small><b>${p.gear}</b></div>`;

  view.update(s);
  renderPanel();
  renderOverlay();
}

function plural(n: number, one: string, few: string, many: string) {
  return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

function sortHand(cards: Card[]): Card[] {
  const rank = (c: Card) => (c.kind === 'basic' ? 0 : c.kind === 'upgrade' ? 1 : c.kind === 'stress' ? 2 : 3);
  return [...cards].sort((a, b) => rank(a) - rank(b) || (a.value ?? 0) - (b.value ?? 0));
}

function cardHtml(c: Card, cls = '') {
  const inner =
    c.kind === 'heat'
      ? `<b>🔥</b><i>Heat</i>`
      : c.kind === 'stress'
        ? `<b>S</b><i>+1–4</i>`
        : c.kind === 'upgrade'
          ? `<b>${c.value}</b><i>upgrade</i>`
          : `<b>${c.value}</b>`;
  return `<button class="card ${c.kind} ${cls}" data-card="${c.id}">${inner}</button>`;
}

function handHtml(cards: Card[], mode: 'plan' | 'discard' | 'view') {
  return `<div class="hand">${sortHand(cards)
    .map((c) => {
      let cls = '';
      if (mode === 'plan') cls = !isPlayable(c) ? 'disabled' : ui.selected.includes(c.id) ? 'selected' : '';
      else if (mode === 'discard') cls = !isDiscardable(c) ? 'disabled' : ui.discardSel.includes(c.id) ? 'selected discard' : '';
      else cls = 'static';
      return cardHtml(c, cls);
    })
    .join('')}</div>`;
}

function cornersHtml(from: number, to: number, speed: number, heat: number, label = ''): string {
  const s = state!;
  const checks = previewCorners(s, from, to, speed);
  if (!checks.length) return '';
  const ev = evalCorners(checks, heat);
  const parts = checks.map((c) => `<span class="cz ${c.over ? 'over' : 'ok'}">zatáčka ${c.limit}: ${c.over ? `🔥${c.over}` : 'OK'}</span>`);
  return `<div class="corners">${label}${parts.join('')}${ev.spin ? `<span class="cz spin">SMYK!</span>` : ''}</div>`;
}

function renderPanel() {
  const s = state!;
  const me = humanCar(s);
  const p = me.player!;
  const panel = document.getElementById('panel')!;
  view!.setGhosts([], me.color);

  if (s.phase === 'gameover') {
    panel.innerHTML = `
      <div class="results">
        <h2>Výsledky</h2>
        <ol>${s.results.map((id) => {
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
      preview = `<div class="warn">Ucpaná ruka – málo hratelných karet pro ${ui.gear}. převod. Auto se nepohne a převod spadne na 1.</div>`;
    } else if (sel.length) {
      const fixed = sel.reduce((a, c) => a + (c.kind === 'stress' ? 0 : c.value ?? 0), 0);
      const k = sel.filter((c) => c.kind === 'stress').length;
      const min = fixed + k;
      const max = fixed + 4 * k;
      const heat = p.engine.length - opt.cost;
      preview = `<div class="speed">Rychlost <b>${min === max ? min : `${min}–${max}`}</b>${sel.length < need ? ` <small>(vyber ještě ${need - sel.length})</small>` : ''}</div>
        ${cornersHtml(me.pos, me.pos + max, max, heat)}`;
      const ghosts = [{ pos: me.pos + max, lane: 0 }];
      if (min !== max) ghosts.push({ pos: me.pos + min, lane: 1 });
      view!.setGhosts(ghosts, me.color);
    } else {
      preview = `<div class="hint">Zvol převod a vyber ${ui.gear} ${plural(ui.gear, 'kartu', 'karty', 'karet')}.</div>`;
    }
    const ready = cluttered || sel.length === ui.gear;
    panel.innerHTML = `
      <div class="gears">
        ${opts.map((o) => `<button class="gearbtn ${o.gear === ui.gear ? 'on' : ''} ${o.gear === p.gear ? 'cur' : ''}" data-action="gear" data-v="${o.gear}" ${o.allowed ? '' : 'disabled'}>
          ${o.gear}${o.cost ? '<i>🔥1</i>' : ''}</button>`).join('')}
      </div>
      <div class="preview">${preview}</div>
      ${handHtml(p.hand, 'plan')}
      ${ui.error ? `<div class="error">${esc(ui.error)}</div>` : ''}
      <button class="primary go" data-action="go" ${ready ? '' : 'disabled'}>${cluttered ? 'Pokračovat (ucpaná ruka)' : 'Odhalit a jet'}</button>`;
    return;
  }

  if (s.pending?.type === 'react' && s.turn) {
    const t = s.turn;
    const heat = p.engine.length;
    const slip = canSlipstream(s);
    panel.innerHTML = `
      <div class="sheet-title">Rychlost <b>${t.speed}</b>${t.adrenaline ? ' · <span class="adr">Adrenalin</span>' : ''}</div>
      <div class="preview">
        ${cornersHtml(t.startPos, me.pos, t.speed, heat) || '<div class="hint">Žádná zatáčka v tomto tahu.</div>'}
        ${slip ? cornersHtml(t.startPos, me.pos + 2, t.speed, heat, '<span class="lbl">se slipstreamem:</span>') : ''}
      </div>
      <div class="actions">
        <button class="act" data-action="react" data-v="boost" ${canBoost(s) ? '' : 'disabled'}>Boost<small>🔥1 · +1–4</small></button>
        ${t.adrenaline ? `<button class="act" data-action="react" data-v="adrenaline" ${canAdrenalineMove(s) ? '' : 'disabled'}>Adrenalin<small>+1 pole</small></button>` : ''}
        <button class="act slip" data-action="react" data-v="slipstream" ${slip ? '' : 'disabled'}>Slipstream<small>+2 pole</small></button>
      </div>
      ${handHtml(p.hand, 'view')}
      <button class="primary go" data-action="react" data-v="continue">Pokračovat</button>`;
    if (slip) view!.setGhosts([{ pos: me.pos + 2, lane: 0 }], me.color);
    return;
  }

  if (s.pending?.type === 'discard') {
    const n = ui.discardSel.length;
    panel.innerHTML = `
      <div class="sheet-title">Odhoď karty, které nechceš <small>(nepovinné)</small></div>
      ${handHtml(p.hand, 'discard')}
      <button class="primary go" data-action="discard">${n ? `Odhodit ${n} a dobrat` : 'Nic neodhazovat'}</button>`;
    return;
  }

  // Čekání na ostatní
  const active = s.turn ? s.cars[s.turn.carId] : s.cars[s.turnOrder[s.turnIdx]];
  panel.innerHTML = `
    <div class="sheet-title wait">${active && !active.isHuman ? `Jede <i class="dot" style="--c:${CAR_FILL[active.color]}"></i> ${esc(active.name)}…` : 'Vyhodnocuji…'}</div>
    ${handHtml(p.hand, 'view')}
    <button class="secondary" data-action="fast">${prefs.fast ? 'Normální rychlost' : 'Zrychlit ⏩'}</button>`;
}

function renderOverlay() {
  const o = document.getElementById('overlay');
  if (!o) return;
  if (ui.overlay === 'log' && state) {
    const s = state;
    o.innerHTML = `<div class="overlay" data-action="close"><div class="drawer" data-stop>
      <div class="drawer-head"><b>Záznam závodu</b><button class="icon" data-action="close">✕</button></div>
      <ul class="log">${[...s.log].reverse().slice(0, 120).map((e) => {
        const c = e.carId !== undefined ? s.cars[e.carId] : undefined;
        return `<li class="${e.kind ?? ''}"><span class="r">${e.round}</span>${c ? `<i class="dot" style="--c:${CAR_FILL[c.color]}"></i>` : ''}${esc(e.text)}</li>`;
      }).join('')}</ul></div></div>`;
  } else if (ui.overlay === 'menu') {
    o.innerHTML = `<div class="overlay" data-action="close"><div class="drawer menu" data-stop>
      <button class="secondary" data-action="help">Jak se hraje</button>
      <button class="secondary" data-action="fast">${prefs.fast ? 'Animace: normální' : 'Animace: rychlé'}</button>
      <button class="secondary danger" data-action="quit">${ui.confirmQuit ? 'Opravdu ukončit? Ťukni znovu' : 'Ukončit závod'}</button>
      <button class="primary" data-action="close">Zpět do hry</button>
    </div></div>`;
  } else if (ui.overlay === 'help') {
    o.innerHTML = helpOverlay();
  } else o.innerHTML = '';
}

function helpOverlay() {
  return `<div class="overlay" data-action="close"><div class="drawer help" data-stop>
    <div class="drawer-head"><b>Jak se hraje</b><button class="icon" data-action="close">✕</button></div>
    <ol>
      <li><b>Převod</b> = kolik karet zahraješ. Řadit o 1 je zdarma, o 2 stojí 🔥1.</li>
      <li><b>Karty</b>: součet = rychlost = počet polí. Heat karty hrát nejde, Stress přidá náhodně 1–4.</li>
      <li><b>Zatáčky</b>: projedeš-li rychleji než limit (číslo v kolečku), zaplatíš rozdíl v 🔥 z motoru. Když nemáš dost → <b>smyk</b>: zpět před zatáčku, Stress do ruky, převod 1.</li>
      <li><b>Po pohybu</b>: Boost (🔥1, +1–4 polí, zvýší rychlost), Slipstream (+2 pole, když stojíš vedle auta nebo těsně za ním – rychlost nezvyšuje).</li>
      <li><b>Cooldown</b>: na 1. převodu vrátíš 3 Heat z ruky do motoru, na 2. převodu 1 (děje se automaticky).</li>
      <li><b>Adrenalin</b>: poslední auto (při 5+ autech poslední dvě) má +1 pole a +1 Cooldown.</li>
      <li>Na konci tahu můžeš odhodit nechtěné karty (ne Stress a Heat) a dobereš na 7.</li>
      <li>Vnitřní (světlejší) pruh je ideální stopa – kdo na ní stojí, je vpředu.</li>
    </ol>
    <p class="note">Tratě a karty Legend jsou zatím vymyšlené – nahradíme je daty z krabice.</p>
  </div></div>`;
}

// ---------- Ovládání ----------

app.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  const stop = target.closest('[data-stop]');
  const actEl = target.closest<HTMLElement>('[data-action],[data-card]');
  // Klik uvnitř šuplíku nesmí probublat na „zavřít“ na pozadí overlaye.
  if (!actEl || (stop && !stop.contains(actEl))) return;
  ui.error = '';

  const cardId = actEl.dataset.card ? Number(actEl.dataset.card) : undefined;
  if (cardId !== undefined) return onCard(cardId);

  const v = actEl.dataset.v ?? '';
  switch (actEl.dataset.action) {
    case 'track':
      prefs.trackId = v;
      store(PREFS_KEY, prefs);
      return renderSetup();
    case 'bots':
      prefs.bots = Math.min(5, Math.max(1, prefs.bots + Number(v)));
      store(PREFS_KEY, prefs);
      return renderSetup();
    case 'diff':
      prefs.botBonus = Number(v);
      store(PREFS_KEY, prefs);
      return renderSetup();
    case 'color':
      prefs.playerColor = v as CarColor;
      store(PREFS_KEY, prefs);
      return renderSetup();
    case 'start':
      ui.overlay = null;
      return startGame();
    case 'resume': {
      state = load<GameState>(SAVE_KEY);
      ui.round = -1;
      return mountGame();
    }
    case 'help':
      ui.overlay = 'help';
      return state ? renderOverlay() : renderSetup();
    case 'close':
      ui.overlay = null;
      return state ? renderOverlay() : renderSetup();
    case 'menu':
      ui.overlay = 'menu';
      ui.confirmQuit = false;
      return renderOverlay();
    case 'log':
      ui.overlay = 'log';
      return renderOverlay();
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
    case 'zoom':
      prefs.zoom = !prefs.zoom;
      store(PREFS_KEY, prefs);
      view?.setZoom(prefs.zoom);
      return render();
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
}

renderSetup();
