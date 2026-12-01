// The Experimental group of Settings, a Preact island (ADR 0023): one switch,
// "Show Unconfirmed Release Reports", kept by the Account on the server
// (src/lib/server/experimental.ts), so every device agrees. On, New & upcoming
// and the Series page of a Followed Series also show the Unconfirmed reports
// of other readers, with no push. The switch stays disabled until the server answers.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../lib/i18n/i18n';

export interface ExperimentalClient {
  // The switch of the Account.
  load(): Promise<boolean>;
  // What the server kept.
  save(on: boolean): Promise<boolean>;
}

const path = '/api/experimental';

async function answer(response: Response): Promise<boolean> {
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  return ((await response.json()) as { othersUnconfirmed: boolean }).othersUnconfirmed;
}

const liveClient: ExperimentalClient = {
  load: async () => answer(await fetch(path, { cache: 'no-store', credentials: 'same-origin' })),
  save: async (on) =>
    answer(
      await fetch(path, {
        method: 'PUT',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ othersUnconfirmed: on }),
      }),
    ),
};

export default function ExperimentalIsland() {
  return <Experimental client={liveClient} />;
}

export function Experimental({ client }: { client: ExperimentalClient }) {
  const [on, setOn] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    client.load().then(setOn, () => setProblem(t('settings.experimental-load-failed')));
  }, [client]);

  function change(input: HTMLInputElement) {
    const wanted = input.checked;
    setBusy(true);
    setProblem(undefined);
    client
      .save(wanted)
      .then(setOn, () => {
        // The switch shows what the server keeps.
        input.checked = on ?? false;
        setProblem(t('settings.experimental-failed'));
      })
      .finally(() => setBusy(false));
  }

  return (
    <>
      <div class="row">
        <div>
          <p class="row-label" id="experimental-unconfirmed">
            {t('settings.experimental-unconfirmed')}
          </p>
          <p class="row-hint" id="experimental-unconfirmed-hint">
            {t('settings.experimental-unconfirmed-hint')}
          </p>
        </div>
        <input
          class="switch"
          type="checkbox"
          role="switch"
          aria-labelledby="experimental-unconfirmed"
          aria-describedby="experimental-unconfirmed-hint"
          checked={on ?? false}
          disabled={on === undefined || busy}
          onChange={(event) => change(event.currentTarget)}
        />
      </div>
      {problem && (
        <p class="row-error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}
