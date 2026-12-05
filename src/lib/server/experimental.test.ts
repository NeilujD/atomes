import { describe, expect, test } from 'vitest';
import type { AccountId } from './accounts';
import { createExperimental, handleExperimentalRequest } from './experimental';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';

const reader = 'account-reader' as AccountId;
const other = 'account-other' as AccountId;

function setup() {
  const experimental = createExperimental(openDatabase(':memory:', librarySteps));
  const ask = async (account: AccountId, method = 'GET', body?: unknown) => {
    const request = new Request('http://atomes.test/api/experimental', {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    const response = await handleExperimentalRequest(request, { account, experimental });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return { experimental, ask };
}

describe('/api/experimental', () => {
  test('the switch is off at first', async () => {
    const { ask } = setup();

    expect(await ask(reader)).toEqual({ status: 200, body: { othersUnconfirmed: false } });
  });

  test('a reader turns it on, then off, for their Account only', async () => {
    const { ask } = setup();

    expect(await ask(reader, 'PUT', { othersUnconfirmed: true })).toEqual({ status: 200, body: { othersUnconfirmed: true } });
    expect((await ask(reader)).body).toEqual({ othersUnconfirmed: true });
    expect((await ask(other)).body).toEqual({ othersUnconfirmed: false });

    await ask(reader, 'PUT', { othersUnconfirmed: false });
    expect((await ask(reader)).body).toEqual({ othersUnconfirmed: false });
  });

  test.each([['no body', undefined], ['a value that is not true or false', { othersUnconfirmed: 'yes' }]])('refuses %s', async (_name, body) => {
    const { ask } = setup();

    expect(await ask(reader, 'PUT', body)).toMatchObject({ status: 400, body: { error: 'InvalidSetting' } });
    expect((await ask(reader)).body).toEqual({ othersUnconfirmed: false });
  });

  test('an Account delete forgets the switch', async () => {
    const { experimental, ask } = setup();
    await ask(reader, 'PUT', { othersUnconfirmed: true });

    experimental.forget(reader);

    expect((await ask(reader)).body).toEqual({ othersUnconfirmed: false });
  });
});
