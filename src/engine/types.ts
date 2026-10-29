// Datový model hry. Stav je čistý JSON (kvůli ukládání do localStorage).

export type CardKind = 'basic' | 'stress' | 'heat' | 'upgrade';

export interface Card {
  id: number;
  kind: CardKind;
  /** Rychlost karty (basic 1–4, startovní upgrady 0 a 5). Stress/Heat nemají. */
  value?: number;
}

export type Gear = 1 | 2 | 3 | 4;

export interface PlayerState {
  deck: Card[];
  hand: Card[];
  play: Card[];
  discard: Card[];
  engine: Card[];
  gear: Gear;
  /** Naplánovaný tah (kroky 1–2), čeká na vyhodnocení. */
  plan?: { gear: Gear; cardIds: number[]; cluttered: boolean };
}

export interface Car {
  id: number;
  name: string;
  color: CarColor;
  isHuman: boolean;
  /** Absolutní pozice (počet polí od startovní čáry, může přesáhnout délku kola). */
  pos: number;
  /** 0 = místo u Race Line (vpředu), 1 = vnější místo. */
  spot: 0 | 1;
  player?: PlayerState;
  /** Kolo (round), ve kterém auto projelo cílem. */
  finishedRound?: number;
  /** Auto už je v Hall of Fame (není na trati). */
  retired?: boolean;
}

export type CarColor = 'red' | 'blue' | 'green' | 'yellow' | 'black' | 'white';

export interface Corner {
  /** Index pole, ZA kterým je Corner Line (auto na tomto poli zatáčku ještě neprojelo). */
  space: number;
  limit: number;
  /** Kolik polí před zatáčkou je Legends Line (pole 0..legendDist-1 jsou „za čarou“). */
  legendDist?: number;
}

export type TrackSegment =
  | { straight: number }
  | { turn: number; spaces: number };

export interface Track {
  id: string;
  name: string;
  /** Počet polí na kolo. */
  length: number;
  laps: number;
  heat: number;
  stress: number;
  corners: Corner[];
  /** Tvar trati pro vykreslení (želví grafika; musí dát dohromady `length` polí). */
  shape: TrackSegment[];
  /** Otočení tvaru ve stupních. */
  rotate?: number;
}

/** Jedna karta balíčku Legend: pro každou barvu Top Speed a Diamond (0–3). */
export type LegendCard = Record<CarColor, { speed: number; diamond: number }>;

export interface Settings {
  trackId: string;
  bots: number;
  /** Bonus k Top Speed Legend (obtížnost). */
  botBonus: number;
  playerColor: CarColor;
  seed: number;
}

export interface TurnCtx {
  carId: number;
  startPos: number;
  speed: number;
  boostUsed: boolean;
  cooldownLeft: number;
  adrenaline: boolean;
  adrenalineMoveUsed: boolean;
  adrenalineCoolUsed: boolean;
  slipUsed: boolean;
  step: 'react' | 'slipstream' | 'corner' | 'discard' | 'done';
}

export type Pending =
  | { type: 'react'; carId: number }
  | { type: 'slipstream'; carId: number }
  | { type: 'discard'; carId: number };

export interface LogEntry {
  round: number;
  carId?: number;
  text: string;
  kind?: 'info' | 'warn' | 'bad' | 'good';
}

export interface GameState {
  version: 1;
  settings: Settings;
  track: Track;
  cars: Car[];
  round: number;
  phase: 'plan' | 'resolve' | 'gameover';
  turnOrder: number[];
  turnIdx: number;
  adrenalineIds: number[];
  turn?: TurnCtx;
  pending?: Pending;
  legendsDeck: number[];
  legendsDiscard: number[];
  legendCard?: number;
  /** Pořadí v cíli (id aut). */
  results: number[];
  rng: number;
  nextCardId: number;
  log: LogEntry[];
}
