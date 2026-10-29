// Herní data. Tratě a karty Legend jsou ZATÍM VYMYŠLENÉ (oficiální data nejsou veřejně),
// formát je připravený na přepsání skutečných hodnot z krabice.

import type { CarColor, LegendCard, Track } from './types';

export const COLORS: CarColor[] = ['red', 'blue', 'green', 'yellow', 'black', 'white'];

export const COLOR_NAMES: Record<CarColor, string> = {
  red: 'Červený',
  blue: 'Modrý',
  green: 'Zelený',
  yellow: 'Žlutý',
  black: 'Černý',
  white: 'Bílý',
};

export const TRACKS: Track[] = [
  {
    id: 'oval',
    name: 'Speedway (cvičná)',
    length: 56,
    laps: 2,
    heat: 6,
    stress: 3,
    rotate: -90,
    shape: [
      { straight: 10 },
      { turn: 90, spaces: 4 },
      { straight: 6 },
      { turn: 90, spaces: 4 },
      { straight: 14 },
      { turn: 90, spaces: 4 },
      { straight: 6 },
      { turn: 90, spaces: 4 },
      { straight: 4 },
    ],
    corners: [
      { space: 11, limit: 5 },
      { space: 21, limit: 4 },
      { space: 39, limit: 3 },
      { space: 49, limit: 6 },
    ],
  },
  {
    id: 'hills',
    name: 'Kopcovitý okruh',
    length: 66,
    laps: 2,
    heat: 6,
    stress: 3,
    rotate: -90,
    shape: [
      { straight: 9 },
      { turn: 90, spaces: 3 },
      { straight: 8 },
      { turn: 90, spaces: 3 },
      { straight: 3 },
      { turn: -90, spaces: 3 },
      { straight: 3 },
      { turn: 90, spaces: 3 },
      { straight: 6 },
      { turn: 135, spaces: 4 },
      { straight: 8 },
      { turn: -45, spaces: 2 },
      { straight: 2 },
      { turn: 90, spaces: 3 },
      { straight: 6 },
    ],
    corners: [
      { space: 10, limit: 6 },
      { space: 21, limit: 3 },
      { space: 27, limit: 4 },
      { space: 33, limit: 5 },
      { space: 42, limit: 2 },
      { space: 58, limit: 5 },
    ],
  },
];

/**
 * 10 karet Legend. Hodnoty jsou odhad – nahradit opisem z fyzických karet.
 * speed = Top Speed (helma), diamond = číslo nad helmou (0–3).
 */
const L = (s: number[], d: number[]): LegendCard => ({
  red: { speed: s[0], diamond: d[0] },
  blue: { speed: s[1], diamond: d[1] },
  green: { speed: s[2], diamond: d[2] },
  yellow: { speed: s[3], diamond: d[3] },
  black: { speed: s[4], diamond: d[4] },
  white: { speed: s[5], diamond: d[5] },
});

export const LEGEND_CARDS: LegendCard[] = [
  L([12, 13, 11, 14, 12, 13], [1, 2, 0, 3, 1, 2]),
  L([13, 11, 14, 12, 13, 12], [2, 0, 3, 1, 2, 1]),
  L([11, 14, 12, 13, 11, 14], [0, 3, 1, 2, 0, 3]),
  L([14, 12, 13, 11, 14, 11], [3, 1, 2, 0, 3, 0]),
  L([12, 12, 12, 12, 13, 13], [2, 2, 1, 1, 3, 0]),
  L([13, 13, 11, 11, 12, 12], [1, 1, 3, 3, 0, 2]),
  L([11, 12, 13, 14, 15, 10], [2, 1, 0, 1, 2, 3]),
  L([15, 10, 12, 13, 11, 14], [1, 3, 2, 0, 1, 1]),
  L([12, 14, 15, 10, 12, 13], [3, 0, 1, 2, 2, 1]),
  L([13, 12, 11, 13, 14, 12], [0, 2, 2, 3, 1, 2]),
];

export const DIFFICULTIES = [
  { bonus: -1, label: 'Lehká' },
  { bonus: 0, label: 'Normální' },
  { bonus: 1, label: 'Těžká' },
  { bonus: 2, label: 'Legendární' },
];

export const HAND_SIZE = 7;
export const DEFAULT_LEGEND_DIST = 4;
