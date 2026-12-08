// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { TitleError, titleEventIfChanged, titleReducer, type TitleState } from '../src/title.ts';
import { ev } from './helpers/header.ts';

const STATE: TitleState = { title: 'A · binance/perp · paper' };

it('does not append an equal title', () => {
  expect(titleEventIfChanged(STATE, STATE.title)).toBeUndefined();
  expect(titleEventIfChanged(undefined, 'A')).toEqual({ v: 2, type: 'title/title', data: { title: 'A' } });
  expect(titleEventIfChanged(STATE, 'B')).toEqual({ v: 2, type: 'title/title', data: { title: 'B' } });
});

it('emits a pending event without seq or at', () => {
  const event = titleEventIfChanged(undefined, 'A');
  expect(event).toBeDefined();
  expect('seq' in event!).toBe(false);
  expect('at' in event!).toBe(false);
});

it('updates only on title/title and keeps other events by reference', () => {
  expect(titleReducer(STATE, ev(1, 'title/title', { title: 'B' }))).toEqual({ title: 'B' });
  expect(titleReducer(STATE, ev(2, 'cycle/start', { cycleId: 'c1' }))).toBe(STATE);
  expect(titleReducer(undefined, ev(3, 'title/title', { title: 'C' }))).toEqual({ title: 'C' });
});

it('rejects a title event without a title', () => {
  expect(() => titleReducer(STATE, ev(1, 'title/title', {}))).toThrow(TitleError);
});
