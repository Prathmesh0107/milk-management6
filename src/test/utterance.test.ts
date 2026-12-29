import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { utterance } from '../lib/utterance';
import { hasProduct, parseCommand } from '../lib/voice';
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
function setup() {
  const finish = vi.fn(),
    preview = vi.fn();
  const buffer = utterance({
    finish,
    preview,
    complete: (s) => {
      const cmd = parseCommand(s);
      return !!cmd && hasProduct(cmd);
    },
  });
  const say = (transcript: string, isFinal = true, confidence = 1) =>
    buffer.result({ resultIndex: 0, results: [{ isFinal, 0: { transcript, confidence } }] });
  return { buffer, finish, preview, say };
}
it('waits through pauses and joins overlapping and cumulative fragments once', () => {
  const { say, finish } = setup();
  say('योगेश');
  vi.advanceTimersByTime(1900);
  say('योगेश Raut');
  say('Raut दो litre milk');
  vi.advanceTimersByTime(800);
  expect(finish).not.toHaveBeenCalled();
  say('milk Hutatma');
  vi.advanceTimersByTime(700);
  say('milk Hutatma');
  vi.runAllTimers();
  expect(finish.mock.calls).toEqual([['योगेश Raut दो litre milk Hutatma', false]]);
});
it('keeps interim guesses out of saved commands', () => {
  const { say, finish, preview } = setup();
  say('Yogesh');
  say('two litres Hutatma', false);
  expect(preview).toHaveBeenLastCalledWith('Yogesh two litres Hutatma');
  vi.advanceTimersByTime(900);
  expect(finish).not.toHaveBeenCalled();
  say('three litres Hutatma');
  vi.runAllTimers();
  expect(finish.mock.calls).toEqual([['Yogesh three litres Hutatma', false]]);
});
it('flags interim-only and uncertain orders', () => {
  const { say, finish, buffer } = setup();
  say('Amit 2 L Hutatma', false);
  vi.runAllTimers();
  buffer.restart();
  say('Amit', true, 0.4);
  say('2 L Hutatma');
  vi.runAllTimers();
  expect(finish.mock.calls).toEqual([
    ['Amit 2 L Hutatma', true],
    ['Amit 2 L Hutatma', true],
  ]);
});
it('cancels pending complete text when the user stops the mic', () => {
  const { say, buffer, finish } = setup();
  say('Amit 2 L Hutatma');
  buffer.cancel();
  vi.runAllTimers();
  expect(finish).not.toHaveBeenCalled();
});
