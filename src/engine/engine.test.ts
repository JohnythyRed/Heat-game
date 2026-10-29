import { describe, expect, it } from 'vitest';
import {
  advance,
  canSlipstream,
  createGame,
  discardCards,
  finishPos,
  humanCar,
  isClutteredForGear,
  isDiscardable,
  isPlayable,
  react,
  shiftOptions,
  submitPlan,
} from './engine';
import type { Card, GameState, Gear } from './types';

const settings = (over = {}) => ({ trackId: 'oval', bots: 3, botBonus: 0, playerColor: 'red' as const, seed: 42, ...over });

function setHand(state: GameState, values: (number | 'stress' | 'heat')[]) {
  const p = humanCar(state).player!;
  p.hand = values.map((v, i): Card => {
    const id = 10000 + i;
    if (v === 'stress') return { id, kind: 'stress' };
    if (v === 'heat') return { id, kind: 'heat' };
    return { id, kind: 'basic', value: v };
  });
  return p.hand;
}

/** Odsune boty z cesty, aby neblokovali a nedávali slipstream. */
function parkBots(state: GameState) {
  state.cars.filter((c) => !c.isHuman).forEach((c, i) => {
    c.pos = -20 - i;
    c.spot = 0;
  });
  state.turnOrder = [0];
  state.adrenalineIds = [];
}

function runUntilPending(state: GameState) {
  let guard = 0;
  while (advance(state) && guard++ < 1000) {
    if (state.pending) return;
  }
}

describe('setup', () => {
  it('rozdá hráči správné karty', () => {
    const s = createGame(settings());
    const p = humanCar(s).player!;
    expect(p.hand.length).toBe(7);
    expect(p.engine.length).toBe(6);
    const all = [...p.hand, ...p.deck];
    expect(all.filter((c) => c.kind === 'basic').length).toBe(12);
    expect(all.filter((c) => c.kind === 'stress').length).toBe(3);
    expect(all.filter((c) => c.kind === 'heat').length).toBe(1);
    expect(all.filter((c) => c.kind === 'upgrade').map((c) => c.value).sort()).toEqual([0, 5]);
    expect(s.cars.length).toBe(4);
    expect(s.phase).toBe('plan');
  });

  it('je deterministický podle seedu', () => {
    const a = createGame(settings());
    const b = createGame(settings());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('adrenalin', () => {
  it('v prvním tahu nikdo, pak poslední auta', () => {
    const s = createGame(settings({ bots: 5 }));
    expect(s.adrenalineIds).toEqual([]);
    let guard = 0;
    while (s.round === 1 && guard++ < 100) {
      if (s.phase === 'plan') {
        const p = humanCar(s).player!;
        submitPlan(s, 0, 1, [p.hand.filter(isPlayable)[0].id]);
      } else if (s.pending?.type === 'react') react(s, 'continue');
      else if (s.pending?.type === 'discard') discardCards(s, []);
      else advance(s);
    }
    expect(s.round).toBe(2);
    expect(s.adrenalineIds).toEqual(s.turnOrder.slice(-2));
  });
});

describe('řazení a hraní karet', () => {
  it('±2 stojí Heat, ±3 nejde', () => {
    const s = createGame(settings());
    const p = humanCar(s).player!;
    p.gear = 1;
    const opts = shiftOptions(p);
    expect(opts.map((o) => o.allowed)).toEqual([true, true, true, false]);
    expect(opts[2].cost).toBe(1);
    p.engine = [];
    expect(shiftOptions(p)[2].allowed).toBe(false);
  });

  it('vyžaduje přesný počet karet a zakazuje Heat', () => {
    const s = createGame(settings());
    const hand = setHand(s, [1, 2, 3, 4, 'heat', 'stress', 2]);
    expect(submitPlan(s, 0, 2, [hand[0].id])).toBeTruthy();
    expect(submitPlan(s, 0, 2, [hand[0].id, hand[4].id])).toBeTruthy();
    expect(submitPlan(s, 0, 2, [hand[0].id, hand[1].id])).toBeUndefined();
    expect(s.phase).toBe('resolve');
  });

  it('ucpaná ruka: auto stojí a převod je 1', () => {
    const s = createGame(settings());
    parkBots(s);
    const p = humanCar(s).player!;
    p.gear = 3;
    const hand = setHand(s, ['heat', 'heat', 'heat', 'heat', 'heat', 'heat', 2]);
    expect(isClutteredForGear(p, 2)).toBe(true);
    const pos = humanCar(s).pos;
    expect(submitPlan(s, 0, 2, [hand[6].id])).toBeUndefined();
    runUntilPending(s);
    expect(humanCar(s).pos).toBe(pos);
    expect(p.gear).toBe(1);
  });
});

describe('pohyb a zatáčky', () => {
  it('pojede o součet karet a zaplatí Heat za překročení', () => {
    const s = createGame(settings());
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 8; // zatáčka limit 5 je za polem 11
    p.gear = 2;
    p.engine = p.engine.slice(0, 6);
    const hand = setHand(s, [4, 3, 1, 1, 1, 1, 1]);
    submitPlan(s, 0, 2, [hand[0].id, hand[1].id]);
    runUntilPending(s);
    expect(s.pending?.type).toBe('react');
    expect(car.pos).toBe(15);
    react(s, 'continue');
    runUntilPending(s);
    expect(p.engine.length).toBe(4); // 7 - 5 = 2 Heat
    expect(s.pending?.type).toBe('discard');
    discardCards(s, []);
    runUntilPending(s);
    expect(p.hand.length).toBe(7);
  });

  it('spin out: vrátí auto před zatáčku, dá Stress a převod 1', () => {
    const s = createGame(settings());
    parkBots(s);
    const car = humanCar(s);
    const p = car.player!;
    car.pos = 30; // zatáčka limit 3 za polem 39
    p.gear = 4;
    p.engine = p.engine.slice(0, 2);
    const hand = setHand(s, [4, 4, 4, 4, 1, 1, 1]);
    submitPlan(s, 0, 4, hand.slice(0, 4).map((c) => c.id));
    runUntilPending(s);
    react(s, 'continue');
    runUntilPending(s);
    expect(car.pos).toBe(39);
    expect(p.engine.length).toBe(0);
    expect(p.gear).toBe(1);
    expect(p.hand.filter((c) => c.kind === 'stress').length).toBe(2);
  });

  it('plné pole: zastaví se za blokujícími auty', () => {
    const s = createGame(settings());
    parkBots(s);
    const car = humanCar(s);
    car.pos = 0;
    const [b1, b2] = s.cars.filter((c) => !c.isHuman);
    b1.pos = 4;
    b1.spot = 0;
    b2.pos = 4;
    b2.spot = 1;
    const hand = setHand(s, [4, 1, 1, 1, 1, 1, 1]);
    humanCar(s).player!.gear = 1;
    submitPlan(s, 0, 1, [hand[0].id]);
    runUntilPending(s);
    expect(car.pos).toBe(3);
    expect(car.spot).toBe(0);
    expect(canSlipstream(s)).toBe(true);
    react(s, 'slipstream');
    // Slipstream na pole 5 (přes plné pole 4)
    expect(car.pos).toBe(5);
  });

  it('slipstream nejde přes cíl', () => {
    const s = createGame(settings());
    parkBots(s);
    const car = humanCar(s);
    const b = s.cars[1];
    car.pos = finishPos(s) - 2;
    b.pos = finishPos(s) - 1;
    s.turn = {
      carId: 0, startPos: car.pos, speed: 3, boostUsed: false, cooldownLeft: 0,
      adrenaline: false, adrenalineMoveUsed: false, adrenalineCoolUsed: false, slipUsed: false, step: 'react',
    };
    expect(canSlipstream(s)).toBe(false);
  });
});

describe('celý závod', () => {
  it('jednoduchá strategie dojede a hra skončí', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const trackId of ['oval', 'hills']) {
        const s = createGame(settings({ seed, trackId, bots: 5 }));
        let guard = 0;
        while (s.phase !== 'gameover' && guard++ < 20000) {
          if (s.phase === 'plan') {
            const p = humanCar(s).player!;
            const opts = shiftOptions(p).filter((o) => o.allowed && o.cost === 0);
            const gear = opts[opts.length - 1].gear as Gear;
            const playable = p.hand.filter(isPlayable).sort((a, b) => (b.value ?? 2) - (a.value ?? 2));
            const ids = isClutteredForGear(p, gear) ? playable.map((c) => c.id) : playable.slice(0, gear).map((c) => c.id);
            expect(submitPlan(s, 0, gear, ids)).toBeUndefined();
          } else if (s.pending?.type === 'react') {
            react(s, 'continue');
          } else if (s.pending?.type === 'discard') {
            const p = humanCar(s).player!;
            discardCards(s, p.hand.filter((c) => isDiscardable(c) && (c.value ?? 0) <= 1).map((c) => c.id));
          } else {
            advance(s);
          }
        }
        expect(s.phase).toBe('gameover');
        expect(s.results.length).toBe(6);
        expect(s.round).toBeLessThan(200);
      }
    }
  });
});
