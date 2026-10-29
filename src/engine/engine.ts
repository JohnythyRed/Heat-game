// Herní engine Heat: kroky kola 1–9, Legendy (core boti), spin out, cíl.
// Stav se mutuje na místě; UI po každé akci překreslí a uloží stav.

import { COLOR_NAMES, COLORS, DEFAULT_LEGEND_DIST, HAND_SIZE, LEGEND_CARDS, TRACKS } from './data';
import { shuffle } from './rng';
import type { Car, Card, Corner, Gear, GameState, LogEntry, PlayerState, Settings, TurnCtx } from './types';

// ---------- Setup ----------

export function createGame(settings: Settings): GameState {
  const track = TRACKS.find((t) => t.id === settings.trackId) ?? TRACKS[0];
  const state: GameState = {
    version: 1,
    settings,
    track,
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
  };

  const botColors = COLORS.filter((c) => c !== settings.playerColor);
  const cars: Car[] = [
    { id: 0, name: 'Ty', color: settings.playerColor, isHuman: true, pos: 0, spot: 0, player: newPlayer(state) },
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

  for (const car of cars) {
    if (car.player) refill(state, car.player);
  }
  log(state, `Závod: ${track.name}, ${track.laps} kola, ${cars.length} aut.`);
  beginRound(state);
  return state;
}

function newPlayer(state: GameState): PlayerState {
  const mk = (kind: Card['kind'], value?: number): Card => ({ id: state.nextCardId++, kind, value });
  const deck: Card[] = [];
  for (let v = 1; v <= 4; v++) for (let i = 0; i < 3; i++) deck.push(mk('basic', v));
  // Starting Upgrades: 0, 5 a jedna Heat karta rovnou do balíčku.
  deck.push(mk('upgrade', 0), mk('upgrade', 5), mk('heat'));
  for (let i = 0; i < trackOf(state).stress; i++) deck.push(mk('stress'));
  const engine: Card[] = [];
  for (let i = 0; i < trackOf(state).heat; i++) engine.push(mk('heat'));
  shuffle(state, deck);
  return { deck, hand: [], play: [], discard: [], engine, gear: 1 };
}

function trackOf(state: GameState) {
  return state.track;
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
  corner: Corner;
}

/** Všechny zatáčky trati v absolutních pozicích (jen před cílem). */
export function allCorners(state: GameState): CornerRef[] {
  const res: CornerRef[] = [];
  for (let lap = 0; lap < state.track.laps; lap++) {
    for (const corner of state.track.corners) res.push({ abs: lap * state.track.length + corner.space, corner });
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

function cooldown(p: PlayerState, n: number): number {
  let done = 0;
  while (done < n) {
    const i = p.hand.findIndex((c) => c.kind === 'heat');
    if (i < 0) break;
    p.engine.push(p.hand.splice(i, 1)[0]);
    done++;
  }
  return done;
}

export const isPlayable = (c: Card) => c.kind !== 'heat';
export const isDiscardable = (c: Card) => c.kind === 'basic' || c.kind === 'upgrade';

// ---------- Kolo ----------

function log(state: GameState, text: string, kind?: LogEntry['kind'], carId?: number) {
  state.log.push({ round: state.round, text, kind, carId });
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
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

/** Ucpaná ruka: nedá se zahrát dost karet ani při nejnižším dosažitelném převodu. */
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
  }
}

// ---------- Tah hráče ----------

function startHumanTurn(state: GameState, car: Car) {
  const p = car.player!;
  const plan = p.plan!;
  const t: TurnCtx = (state.turn = {
    carId: car.id,
    startPos: car.pos,
    speed: 0,
    boostUsed: false,
    cooldownLeft: 0,
    adrenaline: state.adrenalineIds.includes(car.id),
    adrenalineMoveUsed: false,
    adrenalineCoolUsed: false,
    slipUsed: false,
    step: 'react',
  });

  if (plan.cluttered) {
    log(state, 'Ucpaná ruka! Auto stojí, převod klesá na 1.', 'bad', car.id);
    p.gear = 1;
    state.turn.step = 'done';
    continueHuman(state);
    return;
  }

  // Krok 3: nejdřív „+“ za Stress karty, pak součet.
  let speed = 0;
  const parts: string[] = [];
  for (const c of [...p.play]) {
    if (c.kind === 'stress') {
      const v = flipPlus(state, p);
      speed += v;
      parts.push(`Stress→${v}`);
    } else {
      speed += c.value ?? 0;
      parts.push(String(c.value ?? 0));
    }
  }
  t.speed = speed;
  moveBy(state, car, speed);
  log(state, `Odhaluješ ${parts.join(' + ')} = rychlost ${speed}.`, 'info', car.id);

  // Krok 5: Cooldown z převodu (+ z Adrenalinu) se uplatní automaticky – nikdy neuškodí.
  const cool = (p.gear === 1 ? 3 : p.gear === 2 ? 1 : 0) + (t.adrenaline ? 1 : 0);
  if (t.adrenaline) t.adrenalineCoolUsed = true;
  const done = cooldown(p, cool);
  if (done) log(state, `Cooldown: ${done} Heat zpět do motoru.`, 'good', car.id);
  continueHuman(state);
}

export function canBoost(state: GameState): boolean {
  const t = state.turn;
  if (!t) return false;
  const p = state.cars[t.carId].player!;
  return !t.boostUsed && !t.slipUsed && p.engine.length > 0;
}

export function canAdrenalineMove(state: GameState): boolean {
  const t = state.turn;
  return !!t && t.adrenaline && !t.adrenalineMoveUsed && !t.slipUsed;
}

export function canSlipstream(state: GameState): boolean {
  const t = state.turn;
  if (!t || t.slipUsed) return false;
  const car = state.cars[t.carId];
  if (car.pos + 2 >= finishPos(state)) return false;
  return activeCars(state).some((c) => c.id !== car.id && (c.pos === car.pos || c.pos === car.pos + 1));
}

function continueHuman(state: GameState) {
  const t = state.turn!;
  const car = state.cars[t.carId];
  const p = car.player!;
  for (;;) {
    switch (t.step) {
      case 'react':
        if (canBoost(state) || canAdrenalineMove(state) || canSlipstream(state)) {
          state.pending = { type: 'react', carId: car.id };
          return;
        }
        t.step = 'corner';
        break;
      case 'slipstream':
        t.step = 'corner';
        break;
      case 'corner':
        checkCorners(state, car);
        checkFinish(state, car);
        t.step = 'discard';
        break;
      case 'discard':
        if (p.hand.some(isDiscardable)) {
          state.pending = { type: 'discard', carId: car.id };
          return;
        }
        t.step = 'done';
        break;
      case 'done':
        p.discard.push(...p.play);
        p.play = [];
        refill(state, p);
        state.turn = undefined;
        state.turnIdx++;
        return;
    }
  }
}

export type ReactAction = 'boost' | 'adrenaline' | 'slipstream' | 'continue';

export function react(state: GameState, action: ReactAction): string | undefined {
  const t = state.turn;
  if (!t || state.pending?.type !== 'react') return 'Teď nelze.';
  const car = state.cars[t.carId];
  const p = car.player!;
  switch (action) {
    case 'boost': {
      if (!canBoost(state)) return 'Boost nelze.';
      payHeat(p, 1);
      const v = flipPlus(state, p);
      t.boostUsed = true;
      t.speed += v;
      moveBy(state, car, v);
      log(state, `Boost za 1 Heat: +${v} (rychlost ${t.speed}).`, 'info', car.id);
      return;
    }
    case 'adrenaline':
      if (!canAdrenalineMove(state)) return 'Adrenalin nelze.';
      t.adrenalineMoveUsed = true;
      t.speed += 1;
      moveBy(state, car, 1);
      log(state, `Adrenalin: +1 pole (rychlost ${t.speed}).`, 'info', car.id);
      return;
    case 'slipstream':
      if (!canSlipstream(state)) return 'Slipstream nelze.';
      t.slipUsed = true;
      moveBy(state, car, 2);
      log(state, 'Slipstream: +2 pole.', 'info', car.id);
      break;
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
  return cornersBetween(state, from, to).map((c) => ({
    abs: c.abs,
    limit: c.corner.limit,
    over: Math.max(0, speed - c.corner.limit),
  }));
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
    const over = t.speed - c.corner.limit;
    if (over <= 0) {
      log(state, `Zatáčka (limit ${c.corner.limit}) v pohodě.`, 'good', car.id);
      continue;
    }
    if (p.engine.length >= over) {
      payHeat(p, over);
      log(state, `Zatáčka (limit ${c.corner.limit}): platíš ${over} Heat.`, 'warn', car.id);
      continue;
    }
    // Spin out
    const paid = payHeat(p, over);
    placeCar(state, car, c.abs, -Infinity);
    const stress = p.gear <= 2 ? 1 : 2;
    for (let i = 0; i < stress; i++) p.hand.push({ id: state.nextCardId++, kind: 'stress' });
    p.gear = 1;
    log(
      state,
      `SMYK v zatáčce (limit ${c.corner.limit})! Platíš ${paid} Heat, dostáváš ${stress} Stress, převod 1.`,
      'bad',
      car.id,
    );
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
    target = car.pos + next.corner.limit + dia;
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
