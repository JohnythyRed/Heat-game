// Herní engine Heat: kroky kola 1–9, Legendy (core boti), spin out, cíl,
// speciality úseků, speciální karty a Garáž (draft karet před závodem).
// Stav se mutuje na místě; UI po každé akci překreslí a uloží stav.

import {
  ABILITY_INFO,
  ABILITY_TYPES,
  COLOR_NAMES,
  COLORS,
  DEFAULT_LEGEND_DIST,
  HAND_SIZE,
  LEGEND_CARDS,
  SECTOR_INFO,
  SECTOR_TYPES,
  TRACKS,
} from './data';
import { nextRandom, shuffle } from './rng';
import type {
  Ability,
  AbilityType,
  Car,
  Card,
  Corner,
  FxEvent,
  Gear,
  GameState,
  LogEntry,
  PlayerState,
  SectorType,
  Settings,
  TurnCtx,
} from './types';

export const DRAFT_PICKS = 3;
const DRAFT_OFFER = 3;

// ---------- Setup ----------

export function createGame(settings: Settings): GameState {
  const track = TRACKS.find((t) => t.id === settings.trackId) ?? TRACKS[0];
  const state: GameState = {
    version: 2,
    settings,
    track,
    sectors: [],
    cars: [],
    round: 0,
    phase: 'plan',
    turnOrder: [],
    turnIdx: 0,
    adrenalineIds: [],
    legendsDeck: [],
    legendsDiscard: [],
    results: [],
    rng: settings.seed | 0,
    nextCardId: 1,
    log: [],
    fx: [],
    fxCounter: 0,
  };

  // Každý úsek dostane pro tuto hru jednu specialitu (míchaný „pytlík“, aby se moc neopakovaly).
  const bag: SectorType[] = [];
  while (bag.length < track.corners.length) bag.push(...shuffle(state, [...SECTOR_TYPES]));
  state.sectors = bag.slice(0, track.corners.length);

  const botColors = COLORS.filter((c) => c !== settings.playerColor);
  const cars: Car[] = [
    { id: 0, name: 'Ty', color: settings.playerColor, isHuman: true, pos: 0, spot: 0, player: newPlayer(state, settings.garage) },
  ];
  for (let i = 0; i < settings.bots; i++) {
    const color = botColors[i];
    cars.push({ id: i + 1, name: `Legenda ${COLOR_NAMES[color]}`, color, isHuman: false, pos: 0, spot: 0 });
  }

  // Náhodné pořadí na startovním roštu, dvě auta na pole za startovní čarou.
  const grid = shuffle(state, cars.map((c) => c.id));
  grid.forEach((id, i) => {
    const car = cars[id];
    car.pos = -1 - Math.floor(i / 2);
    car.spot = (i % 2) as 0 | 1;
  });
  state.cars = cars;
  state.legendsDeck = shuffle(state, LEGEND_CARDS.map((_, i) => i));

  log(state, `Závod: ${track.name}, ${track.laps} kola, ${cars.length} aut.`);
  if (settings.garage) {
    state.phase = 'draft';
    state.draft = { pick: 1, offer: makeOffer(state) };
  } else startRace(state);
  return state;
}

function startRace(state: GameState) {
  for (const car of state.cars) {
    if (!car.player) continue;
    shuffle(state, car.player.deck);
    refill(state, car.player);
  }
  beginRound(state);
}

function newPlayer(state: GameState, garage: boolean): PlayerState {
  const mk = (kind: Card['kind'], value?: number): Card => ({ id: state.nextCardId++, kind, value });
  const deck: Card[] = [];
  for (let v = 1; v <= 4; v++) for (let i = 0; i < 3; i++) deck.push(mk('basic', v));
  // Starting Upgrades: 0, 5 a jedna Heat karta rovnou do balíčku. V Garáži je nahradí draft.
  if (!garage) deck.push(mk('upgrade', 0), mk('upgrade', 5), mk('heat'));
  for (let i = 0; i < state.track.stress; i++) deck.push(mk('stress'));
  const engine: Card[] = [];
  for (let i = 0; i < state.track.heat; i++) engine.push(mk('heat'));
  return { deck, hand: [], play: [], discard: [], engine, gear: 1 };
}

// ---------- Speciální karty a Garáž ----------

const randInt = (state: GameState, a: number, b: number) => a + Math.floor(nextRandom(state) * (b - a + 1));

/**
 * Vygeneruje speciální kartu: buď 1 schopnost (X podle rozsahu), nebo 2–3 schopnosti s X 1–2.
 * Rychlost je číslo NEBO 1–2 „+“, nikdy obojí; silnější schopnosti = pomalejší karta.
 */
export function generateSpecial(state: GameState): Card {
  const abilities: Ability[] = [];
  if (nextRandom(state) < 0.5) {
    const type = ABILITY_TYPES[randInt(state, 0, ABILITY_TYPES.length - 1)];
    const [a, b] = ABILITY_INFO[type].single;
    abilities.push({ type, x: randInt(state, a, b) });
  } else {
    const n = nextRandom(state) < 0.7 ? 2 : 3;
    const types = shuffle(state, [...ABILITY_TYPES]).slice(0, n);
    for (const type of types) abilities.push({ type, x: type === 'doubleSlip' ? 1 : randInt(state, 1, 2) });
  }
  abilities.sort((a, b) => ABILITY_TYPES.indexOf(a.type) - ABILITY_TYPES.indexOf(b.type));
  const power = abilities.reduce((s, a) => s + ABILITY_INFO[a.type].weight * (a.type === 'doubleSlip' ? 1 : a.x), 0);
  const card: Card = { id: state.nextCardId++, kind: 'special', abilities };
  if (nextRandom(state) < 0.3) card.plus = power <= 2.2 ? randInt(state, 1, 2) : 1;
  else card.value = Math.max(0, Math.min(5, Math.round(5 - power * 0.7 + (nextRandom(state) - 0.5) * 1.6)));
  return card;
}

function makeOffer(state: GameState): Card[] {
  return Array.from({ length: DRAFT_OFFER }, () => generateSpecial(state));
}

export function pickDraft(state: GameState, cardId: number): string | undefined {
  const d = state.draft;
  const p = humanCar(state).player!;
  const card = d?.offer.find((c) => c.id === cardId);
  if (state.phase !== 'draft' || !d || !card) return 'Teď nelze vybírat.';
  p.deck.push(card);
  log(state, `Garáž: bereš kartu ${cardName(card)}.`, 'good', 0);
  if (d.pick >= DRAFT_PICKS) {
    state.draft = undefined;
    startRace(state);
  } else state.draft = { pick: d.pick + 1, offer: makeOffer(state) };
  return undefined;
}

export function cardName(c: Card): string {
  if (c.kind === 'basic') return `Rychlost ${c.value}`;
  if (c.kind === 'stress') return 'Stress';
  if (c.kind === 'heat') return 'Heat';
  if (c.kind === 'upgrade') return `Startovní upgrade ${c.value}`;
  return (c.abilities ?? []).map((a) => ABILITY_INFO[a.type].name).join(' + ');
}

// ---------- Pomocné funkce: trať a auta ----------

export function finishPos(state: GameState): number {
  return state.track.length * state.track.laps;
}

export function activeCars(state: GameState): Car[] {
  return state.cars.filter((c) => !c.retired);
}

/** Auta seřazená od vedoucího (dál na trati, při shodě u Race Line). */
export function raceOrder(state: GameState): Car[] {
  return activeCars(state).sort((a, b) => b.pos - a.pos || a.spot - b.spot);
}

/** Celkové pořadí auta (dojetá auta podle cíle, pak podle pozice na trati). */
export function placeOf(state: GameState, carId: number): number {
  const done = state.results.indexOf(carId);
  if (done >= 0) return done + 1;
  return state.results.length + raceOrder(state).findIndex((c) => c.id === carId) + 1;
}

function occupied(state: GameState, pos: number, spot: number, exceptId: number): boolean {
  return state.cars.some((c) => !c.retired && c.id !== exceptId && c.pos === pos && c.spot === spot);
}

/** Najde první volné místo na `target` nebo za ním (preferuje Race Line). */
function freeSpot(state: GameState, carId: number, target: number, minPos: number): { pos: number; spot: 0 | 1 } {
  for (let p = target; p >= minPos; p--) {
    if (!occupied(state, p, 0, carId)) return { pos: p, spot: 0 };
    if (!occupied(state, p, 1, carId)) return { pos: p, spot: 1 };
  }
  const car = state.cars[carId];
  return { pos: car.pos, spot: car.spot };
}

function placeCar(state: GameState, car: Car, target: number, minPos = car.pos) {
  const s = freeSpot(state, car.id, target, minPos);
  car.pos = s.pos;
  car.spot = s.spot;
}

function moveBy(state: GameState, car: Car, n: number) {
  if (n <= 0) return;
  placeCar(state, car, car.pos + n);
}

export interface CornerRef {
  abs: number;
  idx: number;
  corner: Corner;
}

/** Všechny zatáčky trati v absolutních pozicích (jen před cílem). */
export function allCorners(state: GameState): CornerRef[] {
  const res: CornerRef[] = [];
  for (let lap = 0; lap < state.track.laps; lap++) {
    state.track.corners.forEach((corner, idx) => res.push({ abs: lap * state.track.length + corner.space, idx, corner }));
  }
  return res.sort((a, b) => a.abs - b.abs);
}

/** Nejbližší zatáčka, kterou auto na `pos` ještě neprojelo. */
export function nextCorner(state: GameState, pos: number): CornerRef | undefined {
  return allCorners(state).find((c) => c.abs >= pos);
}

/** Zatáčky projeté při jízdě z `from` na `to`. */
export function cornersBetween(state: GameState, from: number, to: number): CornerRef[] {
  return allCorners(state).filter((c) => c.abs >= from && c.abs < to);
}

/** Limit zatáčky včetně vlivu úseku (mokro −1, nový asfalt +1). */
export function effectiveLimit(state: GameState, idx: number): number {
  const base = state.track.corners[idx].limit;
  const s = state.sectors[idx];
  return Math.max(1, base + (s === 'wet' ? -1 : s === 'fresh' ? 1 : 0));
}

/** Index úseku pro pozici: úsek i končí zatáčkou i. */
export function sectorIndexAt(state: GameState, pos: number): number {
  const L = state.track.length;
  const s = ((pos % L) + L) % L;
  const i = state.track.corners.findIndex((c) => c.space >= s);
  return i < 0 ? 0 : i;
}

export function sectorAt(state: GameState, pos: number): SectorType {
  return state.sectors[sectorIndexAt(state, pos)];
}

/** Vzdálenost (v polích) k Corner Line nejbližší zatáčky; pole těsně před zatáčkou = 0. */
export function distToCorner(state: GameState, space: number): number {
  const L = state.track.length;
  let best = Infinity;
  for (const c of state.track.corners) best = Math.min(best, (((c.space - space) % L) + L) % L);
  return best;
}

export function lapOf(state: GameState, pos: number): number {
  return Math.min(state.track.laps, Math.max(1, Math.floor(pos / state.track.length) + 1));
}

// ---------- Karty ----------

function draw(state: GameState, p: PlayerState): Card | undefined {
  if (p.deck.length === 0) {
    if (p.discard.length === 0) return undefined;
    p.deck = shuffle(state, p.discard);
    p.discard = [];
  }
  return p.deck.pop();
}

/** Mechanika „+“: otáčej z balíčku, ne-Basic do discardu, první Basic do play area. */
function flipPlus(state: GameState, p: PlayerState): number {
  for (let guard = 0; guard < 200; guard++) {
    const c = draw(state, p);
    if (!c) return 0;
    if (c.kind === 'basic') {
      p.play.push(c);
      return c.value ?? 0;
    }
    p.discard.push(c);
  }
  return 0;
}

function refill(state: GameState, p: PlayerState) {
  while (p.hand.length < HAND_SIZE) {
    const c = draw(state, p);
    if (!c) break;
    p.hand.push(c);
  }
}

function payHeat(p: PlayerState, n: number): number {
  const paid = Math.min(n, p.engine.length);
  for (let i = 0; i < paid; i++) p.discard.push(p.engine.pop()!);
  return paid;
}

/** Přesune až n karet daného druhu z jedné hromádky do druhé. */
function moveKind(from: Card[], to: Card[], kind: Card['kind'], n: number): number {
  let done = 0;
  while (done < n) {
    const i = from.findIndex((c) => c.kind === kind);
    if (i < 0) break;
    to.push(from.splice(i, 1)[0]);
    done++;
  }
  return done;
}

export const isPlayable = (c: Card) => c.kind !== 'heat';
export const isDiscardable = (c: Card) => c.kind === 'basic' || c.kind === 'upgrade' || c.kind === 'special';
/** Počet náhodných „+“ na kartě (Stress = 1). */
export const plusCount = (c: Card) => (c.kind === 'stress' ? 1 : c.plus ?? 0);

// ---------- Kolo ----------

function log(state: GameState, text: string, kind?: LogEntry['kind'], carId?: number) {
  state.log.push({ round: state.round, text, kind, carId });
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
}

function fx(state: GameState, type: FxEvent['type'], carId: number, value?: number) {
  state.fx.push({ n: ++state.fxCounter, type, carId, value });
  if (state.fx.length > 30) state.fx.splice(0, state.fx.length - 30);
}

function beginRound(state: GameState) {
  state.round++;
  state.turnOrder = raceOrder(state).map((c) => c.id);
  state.turnIdx = 0;
  state.legendCard = undefined;
  // Adrenalin: poslední auto (při 5+ startujících autech poslední dvě), ne v prvním tahu.
  const n = state.cars.length >= 5 ? 2 : 1;
  state.adrenalineIds = state.round === 1 ? [] : state.turnOrder.slice(-n);
  for (const c of activeCars(state)) if (c.player) c.player.plan = undefined;
  state.phase = activeCars(state).some((c) => c.isHuman) ? 'plan' : 'resolve';
}

export interface ShiftOption {
  gear: Gear;
  cost: number;
  allowed: boolean;
}

export function shiftOptions(p: PlayerState): ShiftOption[] {
  return ([1, 2, 3, 4] as Gear[]).map((g) => {
    const d = Math.abs(g - p.gear);
    const cost = d === 2 ? 1 : 0;
    return { gear: g, cost, allowed: d <= 2 && (cost === 0 || p.engine.length >= 1) };
  });
}

/** Ucpaná ruka: nedá se zahrát dost karet pro zvolený převod. */
export function isClutteredForGear(p: PlayerState, gear: Gear): boolean {
  return p.hand.filter(isPlayable).length < gear;
}

export function submitPlan(state: GameState, carId: number, gear: Gear, cardIds: number[]): string | undefined {
  const car = state.cars[carId];
  const p = car.player;
  if (state.phase !== 'plan' || !p) return 'Teď nelze plánovat.';
  const opt = shiftOptions(p).find((o) => o.gear === gear)!;
  if (!opt.allowed) return 'Tento převod nelze zařadit.';
  const cards = cardIds.map((id) => p.hand.find((c) => c.id === id));
  if (cards.some((c) => !c || !isPlayable(c))) return 'Neplatné karty.';
  const cluttered = isClutteredForGear(p, gear);
  if (cluttered) {
    if (cards.length !== p.hand.filter(isPlayable).length) return 'Zahraj všechny hratelné karty.';
  } else if (cards.length !== gear) {
    return `Musíš zahrát přesně ${gear} karty.`;
  }

  if (opt.cost) payHeat(p, opt.cost);
  if (gear !== p.gear) log(state, `Řadíš ${p.gear} → ${gear}${opt.cost ? ' (1 Heat)' : ''}.`, 'info', carId);
  p.gear = gear;
  const toPlay = cards as Card[];
  if (cluttered) {
    // Doplň Heat kartami do počtu převodu.
    for (const c of p.hand) if (c.kind === 'heat' && toPlay.length < gear) toPlay.push(c);
  }
  p.hand = p.hand.filter((c) => !toPlay.includes(c));
  p.play = toPlay;
  p.plan = { gear, cardIds: toPlay.map((c) => c.id), cluttered };

  if (activeCars(state).every((c) => !c.player || c.player.plan)) {
    state.phase = 'resolve';
    state.turnIdx = 0;
  }
  return undefined;
}

/** Posune vyhodnocení o jeden krok. Vrací false, pokud čeká na vstup nebo není co dělat. */
export function advance(state: GameState): boolean {
  if (state.phase !== 'resolve' || state.pending) return false;
  if (state.turn) {
    continueHuman(state);
    return true;
  }
  if (state.turnIdx >= state.turnOrder.length) {
    endRound(state);
    return true;
  }
  const car = state.cars[state.turnOrder[state.turnIdx]];
  if (car.retired) {
    state.turnIdx++;
    return true;
  }
  if (car.player) startHumanTurn(state, car);
  else {
    legendTurn(state, car);
    state.turnIdx++;
  }
  return true;
}

function endRound(state: GameState) {
  const finished = activeCars(state)
    .filter((c) => c.finishedRound !== undefined)
    .sort((a, b) => b.pos - a.pos || a.spot - b.spot);
  for (const c of finished) {
    c.retired = true;
    state.results.push(c.id);
    log(state, `${c.name} dojel do cíle jako ${state.results.length}.`, c.isHuman ? 'good' : 'info', c.id);
  }
  if (activeCars(state).length === 0 || state.round >= 200) {
    state.phase = 'gameover';
    return;
  }
  beginRound(state);
}

function checkFinish(state: GameState, car: Car) {
  if (car.finishedRound === undefined && car.pos >= finishPos(state)) {
    car.finishedRound = state.round;
    log(state, `${car.name} projíždí cílem!`, car.isHuman ? 'good' : 'info', car.id);
    fx(state, 'finish', car.id);
  }
}

// ---------- Tah hráče ----------

function sumAbility(cards: Card[], type: AbilityType): number {
  let s = 0;
  for (const c of cards) for (const a of c.abilities ?? []) if (a.type === type) s += a.x;
  return s;
}

function startHumanTurn(state: GameState, car: Car) {
  const p = car.player!;
  const plan = p.plan!;
  const played = [...p.play];
  const t: TurnCtx = (state.turn = {
    carId: car.id,
    startPos: car.pos,
    speed: 0,
    boostUsed: false,
    adrenaline: state.adrenalineIds.includes(car.id),
    adrenalineMoveUsed: false,
    draftLeft: sumAbility(played, 'draft'),
    scrapLeft: sumAbility(played, 'scrap'),
    slipBoost: sumAbility(played, 'slipBoost'),
    slipMax: 1 + played.reduce((n, c) => n + (c.abilities ?? []).filter((a) => a.type === 'doubleSlip').length, 0),
    slipCount: 0,
    step: 'react',
  });

  if (plan.cluttered) {
    log(state, 'Ucpaná ruka! Auto stojí, převod klesá na 1.', 'bad', car.id);
    p.gear = 1;
    t.step = 'done';
    continueHuman(state);
    return;
  }

  // Krok 3: nejdřív „+“ (Stress, speciální karty s +), pak součet.
  let speed = 0;
  const parts: string[] = [];
  for (const c of played) {
    const plus = plusCount(c);
    if (plus) {
      for (let i = 0; i < plus; i++) {
        const v = flipPlus(state, p);
        speed += v;
        parts.push(`+${v}`);
      }
    } else {
      speed += c.value ?? 0;
      parts.push(String(c.value ?? 0));
    }
  }
  t.speed = speed;
  moveBy(state, car, speed);
  log(state, `Odhaluješ ${parts.join(' · ')} = rychlost ${speed}.`, 'info', car.id);

  // Krok 5: schopnosti, které nikdy neuškodí, se uplatní samy.
  const cool = (p.gear === 1 ? 3 : p.gear === 2 ? 1 : 0) + (t.adrenaline ? 1 : 0) + sumAbility(played, 'coolHand');
  const done = moveKind(p.hand, p.engine, 'heat', cool);
  if (done) log(state, `Chlazení: ${done} Heat z ruky zpět do motoru.`, 'good', car.id);
  const coolD = moveKind(p.discard, p.engine, 'heat', sumAbility(played, 'coolDiscard'));
  if (coolD) log(state, `Chlazení z odhazu: ${coolD} Heat zpět do motoru.`, 'good', car.id);
  const rs = sumAbility(played, 'reduceStress');
  if (rs) {
    if (sectorAt(state, car.pos) === 'tunnel') log(state, 'V tunelu se Stress odhodit nedá.', 'warn', car.id);
    else {
      const n = moveKind(p.hand, p.discard, 'stress', rs);
      if (n) log(state, `Zbavuješ se ${n} Stress.`, 'good', car.id);
    }
  }
  continueHuman(state);
}

export function boostCost(state: GameState): number {
  const t = state.turn;
  return t && sectorAt(state, state.cars[t.carId].pos) === 'turbo' ? 0 : 1;
}

export function canBoost(state: GameState): boolean {
  const t = state.turn;
  if (!t) return false;
  const p = state.cars[t.carId].player!;
  return !t.boostUsed && t.slipCount === 0 && p.engine.length >= boostCost(state);
}

export function canAdrenalineMove(state: GameState): boolean {
  const t = state.turn;
  return !!t && t.adrenaline && !t.adrenalineMoveUsed && t.slipCount === 0;
}

/** Cíl Dojezdu: pole těsně za nejbližším autem před tebou, je-li v dosahu. */
export function draftTarget(state: GameState): number | undefined {
  const t = state.turn;
  if (!t || t.draftLeft <= 0 || t.slipCount > 0) return undefined;
  const car = state.cars[t.carId];
  const ahead = activeCars(state)
    .filter((c) => c.id !== car.id && c.pos > car.pos)
    .map((c) => c.pos);
  if (!ahead.length) return undefined;
  const target = Math.min(...ahead) - 1;
  return target > car.pos && target - car.pos <= t.draftLeft ? target : undefined;
}

export function slipLength(state: GameState): number {
  const t = state.turn;
  if (!t) return 2;
  return 2 + t.slipBoost + (sectorAt(state, state.cars[t.carId].pos) === 'wind' ? 1 : 0);
}

export function canSlipstream(state: GameState): boolean {
  const t = state.turn;
  if (!t || t.slipCount >= t.slipMax) return false;
  const car = state.cars[t.carId];
  if (sectorAt(state, car.pos) === 'fog') return false;
  if (car.pos + slipLength(state) >= finishPos(state)) return false;
  return activeCars(state).some((c) => c.id !== car.id && (c.pos === car.pos || c.pos === car.pos + 1));
}

export function canScrap(state: GameState): boolean {
  return !!state.turn && state.turn.scrapLeft > 0;
}

function continueHuman(state: GameState) {
  const t = state.turn!;
  const car = state.cars[t.carId];
  const p = car.player!;
  for (;;) {
    switch (t.step) {
      case 'react':
        if (canBoost(state) || canAdrenalineMove(state) || canSlipstream(state) || draftTarget(state) !== undefined || canScrap(state)) {
          state.pending = { type: 'react', carId: car.id };
          return;
        }
        t.step = 'corner';
        break;
      case 'corner':
        checkCorners(state, car);
        checkFinish(state, car);
        t.step = 'discard';
        break;
      case 'discard':
        if (sectorAt(state, car.pos) === 'tunnel' && car.finishedRound === undefined) {
          if (p.hand.some(isDiscardable)) log(state, 'Tunel: odhazovat nelze.', 'warn', car.id);
        } else if (p.hand.some(isDiscardable)) {
          state.pending = { type: 'discard', carId: car.id };
          return;
        }
        t.step = 'done';
        break;
      case 'done':
        endOfTurnSector(state, car);
        p.discard.push(...p.play);
        p.play = [];
        refill(state, p);
        state.turn = undefined;
        state.turnIdx++;
        return;
    }
  }
}

function endOfTurnSector(state: GameState, car: Car) {
  if (car.finishedRound !== undefined) return;
  const p = car.player!;
  const s = sectorAt(state, car.pos);
  if (s === 'gravel' && payHeat(p, 1)) log(state, 'Štěrk: platíš 1 Heat.', 'warn', car.id);
  if (s === 'cool' && moveKind(p.hand, p.engine, 'heat', 1)) log(state, 'Chladná zóna: 1 Heat zpět do motoru.', 'good', car.id);
}

export type ReactAction = 'boost' | 'adrenaline' | 'slipstream' | 'draft' | 'scrap' | 'continue';

export function react(state: GameState, action: ReactAction): string | undefined {
  const t = state.turn;
  if (!t || state.pending?.type !== 'react') return 'Teď nelze.';
  const car = state.cars[t.carId];
  const p = car.player!;
  switch (action) {
    case 'boost': {
      if (!canBoost(state)) return 'Boost nelze.';
      const cost = boostCost(state);
      payHeat(p, cost);
      const v = flipPlus(state, p);
      t.boostUsed = true;
      t.speed += v;
      moveBy(state, car, v);
      log(state, `Boost${cost ? ' za 1 Heat' : ' zdarma (turbo)'}: +${v} (rychlost ${t.speed}).`, 'info', car.id);
      fx(state, 'boost', car.id, v);
      return;
    }
    case 'adrenaline':
      if (!canAdrenalineMove(state)) return 'Adrenalin nelze.';
      t.adrenalineMoveUsed = true;
      t.speed += 1;
      moveBy(state, car, 1);
      log(state, `Adrenalin: +1 pole (rychlost ${t.speed}).`, 'info', car.id);
      return;
    case 'draft': {
      const target = draftTarget(state);
      if (target === undefined) return 'Dojezd nelze.';
      const n = target - car.pos;
      placeCar(state, car, target);
      t.draftLeft = 0;
      log(state, `Dojezd: +${n} pole za auto před tebou.`, 'info', car.id);
      fx(state, 'draft', car.id, n);
      return;
    }
    case 'scrap': {
      if (!canScrap(state)) return 'Koš nelze.';
      let n = 0;
      for (; n < t.scrapLeft; n++) {
        const c = draw(state, p);
        if (!c) break;
        p.discard.push(c);
      }
      t.scrapLeft = 0;
      log(state, `Koš: ${n} ${n === 1 ? 'karta' : 'karty'} z balíčku do odhazu.`, 'info', car.id);
      return;
    }
    case 'slipstream': {
      if (!canSlipstream(state)) return 'Předjetí nelze.';
      const len = slipLength(state);
      t.slipCount++;
      moveBy(state, car, len);
      log(state, `Předjetí (slipstream): +${len} pole.`, 'info', car.id);
      fx(state, 'slip', car.id, len);
      return;
    }
    case 'continue':
      break;
  }
  state.pending = undefined;
  t.step = 'corner';
  return;
}

export function discardCards(state: GameState, cardIds: number[]): string | undefined {
  const t = state.turn;
  if (!t || state.pending?.type !== 'discard') return 'Teď nelze.';
  const p = state.cars[t.carId].player!;
  const cards = p.hand.filter((c) => cardIds.includes(c.id));
  if (cards.some((c) => !isDiscardable(c))) return 'Stress ani Heat odhodit nelze.';
  p.hand = p.hand.filter((c) => !cards.includes(c));
  p.discard.push(...cards);
  if (cards.length) log(state, `Odhazuješ ${cards.length} ${cards.length === 1 ? 'kartu' : 'karty'}.`, 'info', t.carId);
  state.pending = undefined;
  t.step = 'done';
  return;
}

export interface CornerCheck {
  abs: number;
  limit: number;
  over: number;
}

/** Náhled zatáček pro danou jízdu (bez placení). */
export function previewCorners(state: GameState, from: number, to: number, speed: number): CornerCheck[] {
  return cornersBetween(state, from, to).map((c) => {
    const limit = effectiveLimit(state, c.idx);
    return { abs: c.abs, limit, over: Math.max(0, speed - limit) };
  });
}

/** Vyhodnotí náhled: kolik Heat by se zaplatilo a jestli by byl smyk. */
export function evalCorners(checks: CornerCheck[], heat: number): { cost: number; spin: boolean; spinAt?: number } {
  let cost = 0;
  for (const c of checks) {
    if (cost + c.over > heat) return { cost: heat, spin: true, spinAt: c.abs };
    cost += c.over;
  }
  return { cost, spin: false };
}

function checkCorners(state: GameState, car: Car) {
  const t = state.turn!;
  const p = car.player!;
  for (const c of cornersBetween(state, t.startPos, car.pos)) {
    const limit = effectiveLimit(state, c.idx);
    const over = t.speed - limit;
    if (over <= 0) {
      log(state, `Zatáčka (limit ${limit}) v pohodě.`, 'good', car.id);
      continue;
    }
    if (p.engine.length >= over) {
      payHeat(p, over);
      log(state, `Zatáčka (limit ${limit}): platíš ${over} Heat.`, 'warn', car.id);
      fx(state, 'corner', car.id, over);
      continue;
    }
    // Spin out
    const paid = payHeat(p, over);
    placeCar(state, car, c.abs, -Infinity);
    const stress = p.gear <= 2 ? 1 : 2;
    for (let i = 0; i < stress; i++) p.hand.push({ id: state.nextCardId++, kind: 'stress' });
    p.gear = 1;
    log(state, `SMYK v zatáčce (limit ${limit})! Platíš ${paid} Heat, dostáváš ${stress} Stress, převod 1.`, 'bad', car.id);
    fx(state, 'spin', car.id);
    break;
  }
}

// ---------- Legendy ----------

export function legendDist(c: Corner): number {
  return c.legendDist ?? DEFAULT_LEGEND_DIST;
}

function legendTurn(state: GameState, car: Car) {
  if (state.legendCard === undefined) {
    if (state.legendsDeck.length === 0) {
      state.legendsDeck = shuffle(state, state.legendsDiscard);
      state.legendsDiscard = [];
    }
    state.legendCard = state.legendsDeck.pop()!;
    state.legendsDiscard.push(state.legendCard);
  }
  const card = LEGEND_CARDS[state.legendCard][car.color];
  const top = card.speed + state.settings.botBonus;
  const dia = card.diamond;
  const from = car.pos;
  const next = nextCorner(state, car.pos);
  let target: number;
  if (next && next.abs - car.pos < legendDist(next.corner)) {
    // A) Clearing – projetí zatáčky rychlostí limit + diamant, ne přes další zatáčku.
    target = car.pos + effectiveLimit(state, next.idx) + dia;
    const next2 = nextCorner(state, next.abs + 1);
    if (next2 && target > next2.abs) target = next2.abs;
  } else if (next && car.pos + top > next.abs) {
    // B) Approaching – zastav na poli s číslem diamantu před zatáčkou.
    target = Math.max(car.pos, next.abs - dia);
  } else {
    target = car.pos + top;
  }
  placeCar(state, car, target);
  log(state, `${car.name}: ${car.pos - from} polí.`, undefined, car.id);
  checkFinish(state, car);
}

// ---------- Ostatní ----------

export function humanCar(state: GameState): Car {
  return state.cars.find((c) => c.isHuman)!;
}

export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export function sectorName(s: SectorType): string {
  return SECTOR_INFO[s].name;
}
