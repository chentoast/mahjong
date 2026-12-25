import type { Action, GameView, Settings } from './game.ts';

export const CODE_LENGTH = 6; // letters in a table's code

export type ToServer =
  | { t: 'hello'; pid: string; seen?: Seen } // pid is a private random id kept in this browser: 32 hex digits
  | { t: 'sit'; name: string }
  | { t: 'resume'; name: string } // carry on, from another device, in the seat held under this name
  | { t: 'settings'; settings: Partial<Settings> }
  | { t: 'start' }
  | { t: 'act'; step: number; a: Action }
  | { t: 'pause'; on: boolean }
  | { t: 'ready' }
  | { t: 'lobby' }
  | { t: 'leave' }; // give up the seat for good

/** The last moment of a game that this page showed someone, so that they can be shown what happened after it. */
export interface Seen {
  hand: number;
  step: number;
}

export interface SeatInfo {
  name: string;
  bot: boolean;
  away: number | null; // when they were last here, if they aren't now
  ready: boolean;
  host: boolean;
}
export interface RoomView {
  code: string;
  seats: (SeatInfo | null)[];
  settings: Settings;
  you: number | null; // your seat
  host: boolean;
  canSit: boolean;
  paused: string | null; // who paused the game
  ended: string | null; // who gave up their seat and so ended the last game early
  game: GameView | null;
  timer: { left: number; total: number } | null; // for whatever you have to do now, if there is a limit
}
// `missed` comes with the answer to a hello: the table as it was last seen, then after each move since.
// `seat` answers a resume: the id to say hello with at this table from now on.
export type ToClient = { t: 'state'; room: RoomView; missed?: GameView[] } | { t: 'gone' } | { t: 'error'; message: string } | { t: 'note'; message: string } | { t: 'seat'; pid: string };
