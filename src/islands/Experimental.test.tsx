// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import { Experimental, type ExperimentalClient } from './Experimental';

// A server that keeps the switch of the Account; `fails` makes the next save fail.
function fakeServer(start = false) {
  const server = { on: start, fails: false, saves: 0 };
  const client: ExperimentalClient = {
    load: () => Promise.resolve(server.on),
    save: (on) => {
      server.saves += 1;
      if (server.fails) return Promise.reject(new TypeError('offline'));
      server.on = on;
      return Promise.resolve(on);
    },
  };
  render(<Experimental client={client} />);
  return server;
}

const toggle = () => screen.findByRole<HTMLInputElement>('switch', { name: 'Show Unconfirmed Release Reports' });

afterEach(cleanup);

describe('Experimental in Settings', () => {
  test('the switch shows what the Account keeps, off at first', async () => {
    fakeServer();

    expect((await toggle()).checked).toBe(false);
  });

  test('turns on for the Account, then off', async () => {
    const server = fakeServer();
    const input = await toggle();
    await waitFor(() => expect(input.disabled).toBe(false));

    fireEvent.click(input);
    await waitFor(() => expect(server.on).toBe(true));
    await waitFor(() => expect(input.checked).toBe(true));

    fireEvent.click(input);
    await waitFor(() => expect(server.on).toBe(false));
    expect(input.checked).toBe(false);
  });

  test('a save that fails puts the switch back and says so', async () => {
    const server = fakeServer(true);
    const input = await toggle();
    await waitFor(() => expect(input.checked).toBe(true));
    server.fails = true;

    fireEvent.click(input);

    expect((await screen.findByRole('alert')).textContent).toBe('This choice could not be saved. Try again.');
    expect(input.checked).toBe(true);
    expect(server.on).toBe(true);
  });
});
