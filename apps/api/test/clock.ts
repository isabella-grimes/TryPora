import { onTestFinished, vi } from 'vitest';

/** For a test that counts tries: limits start again with every new minute, hour and day, and one could begin in the middle of the test. */
export function holdClock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
}
