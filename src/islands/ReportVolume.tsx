// The sheet of a Release Report (ADR 0023): the reader says a Volume of the
// Edition Line is out (its ISBN, scanned or typed, and the day, today by
// default) or announced (a day, ISBN optional). The report stays Unconfirmed,
// seen by its reporter only, until BnF or the Admin confirms it. The Series
// page mounts it to open it: from "Report a Volume" and from "It's out" on an
// Upcoming Volume.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ReportKind, ShownReport } from '../lib/catalog/release-reports';
import { t } from '../lib/i18n/i18n';
import { deviceToday } from '../lib/library/day';
import { readIsbn } from '../lib/library/ids';
import type { ReportSent, ReportSources } from '../lib/library/report-client';
import { toast } from '../lib/toast';
import { IsbnCamera, useIsbnCamera } from './IsbnCamera';

export interface ReportVolumeProps {
  // An Edition of the Edition Line.
  line: string;
  // What the sheet opens with.
  kind: ReportKind;
  volume: number;
  isbn?: string;
  // The Volume numbers the Edition Line holds in shops: a report of one would change nothing.
  inShops: number[];
  // "Report a Volume": the last Volume the line knows, the number before the one proposed.
  last?: number;
  onSent: (report: ShownReport) => unknown;
  onClose: () => void;
  sources: ReportSources;
}

export function ReportVolume({ line, kind: firstKind, volume: firstVolume, isbn: firstIsbn = '', inShops, last, onSent, onClose, sources }: ReportVolumeProps) {
  const sheet = useRef<HTMLDialogElement>(null);
  const isbnField = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ReportKind>(firstKind);
  const [volume, setVolume] = useState(String(firstVolume));
  const [typed, setTyped] = useState(firstIsbn);
  const [day, setDay] = useState(deviceToday());
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { camera, video, scan, stop } = useIsbnCamera({
    onIsbn: setTyped,
    onMisread: setProblem,
    onFailed: (reason) => {
      setProblem(reason);
      isbnField.current?.focus();
    },
  });

  useEffect(() => {
    sheet.current?.showModal();
  }, []);

  // The report of the form, or the problem to show.
  function read(): ReportSent | string {
    const number = Number(volume);
    if (!volume.trim() || !Number.isFinite(number) || number < 1 || number >= 10_000) return t('report.bad-volume');
    if (inShops.includes(number)) return t('report.in-line', number);
    let isbn: string | null = null;
    if (typed.trim()) {
      const found = readIsbn(typed);
      if ('problem' in found) return t(`isbn.${found.problem}`);
      isbn = found.isbn;
    } else if (kind === 'out') return t('report.isbn-needed');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return t('report.bad-day');
    return { line, kind, volume: number, isbn, day };
  }

  async function submit(event: Event) {
    event.preventDefault();
    if (busy) return;
    const report = read();
    if (typeof report === 'string') return setProblem(report);
    setBusy(true);
    setProblem(undefined);
    try {
      const answer = await sources.send(report);
      if ('inShops' in answer) return setProblem(t('report.in-line', report.volume));
      if (!('report' in answer)) return setProblem(t('signedOut' in answer ? 'auth.session-ended' : 'report.failed'));
      sheet.current?.close();
      toast(t('report.sent'));
      await onSent(answer.report);
    } catch {
      setProblem(t('report.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    // A tap on the backdrop closes it, as Escape does.
    <dialog
      ref={sheet}
      class="correction-sheet"
      aria-labelledby="report-volume-title"
      onClose={() => {
        stop();
        onClose();
      }}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
    >
      <div class="correction-body">
        <div class="correction-head">
          <h2 class="correction-title" id="report-volume-title">
            {t('report.new')}
          </h2>
          <button class="button button-quiet" type="button" onClick={() => sheet.current?.close()}>
            {t('common.close')}
          </button>
        </div>
        <form class="correction-form" onSubmit={(event) => void submit(event)} noValidate>
          <fieldset class="report-kinds">
            <legend class="label">{t('report.kind')}</legend>
            {(['out', 'announced'] as const).map((each) => (
              <label key={each} class="chip report-kind">
                <input type="radio" name="report-kind" value={each} checked={kind === each} onChange={() => setKind(each)} />
                {t(each === 'out' ? 'report.its-out' : 'report.announced')}
              </label>
            ))}
          </fieldset>
          <div class="correction-field">
            <label class="correction-field">
              <span class="label">{t('report.volume')}</span>
              <input
                class="field"
                type="number"
                inputMode="numeric"
                min={1}
                max={9999}
                value={volume}
                aria-describedby={last ? 'report-volume-hint' : undefined}
                onInput={(event) => setVolume(event.currentTarget.value)}
              />
            </label>
            {last ? (
              <span class="hint" id="report-volume-hint">
                {t('report.last-known', last)}
              </span>
            ) : null}
          </div>
          <label class="correction-field">
            <span class="label">{t(kind === 'out' ? 'add.isbn' : 'report.isbn-optional')}</span>
            <input
              ref={isbnField}
              class="field"
              inputMode="numeric"
              autoComplete="off"
              maxLength={20}
              value={typed}
              onInput={(event) => setTyped(event.currentTarget.value)}
            />
          </label>
          <IsbnCamera
            camera={camera}
            video={video}
            onScan={() => {
              setProblem(undefined);
              void scan();
            }}
            onStop={stop}
          />
          <label class="correction-field">
            <span class="label">{t('report.day')}</span>
            <input class="field" type="date" value={day} onInput={(event) => setDay(event.currentTarget.value)} />
          </label>
          <p class="hint">{t('report.hint')}</p>
          <p class="hint" data-error={problem ? '' : undefined} aria-live="polite">
            {problem}
          </p>
          <div class="correction-actions">
            <button class="button button-main" type="submit" disabled={busy} aria-busy={busy}>
              {t('report.send')}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
