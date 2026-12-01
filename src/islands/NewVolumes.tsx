// The New & upcoming screen (ADR 0023), a Preact island: the New Volumes of
// the Followed Series, newest first, with Dismiss on each, then the Upcoming
// Volumes in day order. The server computes the list (GET /api/new); the
// device keeps the last one, so offline the screen opens with "As of <day>".
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { reportNetwork } from '../lib/connection';
import { pageLanguage, t } from '../lib/i18n/i18n';
import { releaseDayText } from '../lib/library/day';
import { listFollows, saveFollow } from '../lib/library/follow';
import { savedText } from '../lib/library/library';
import { bookHref } from '../lib/library/model';
import type { NewList } from '../lib/library/new-list';
import { dismissVolume, type ListedVolume, type NewAndUpcoming } from '../lib/library/new-volumes';
import { isNetworkFailure } from '../lib/network';
import { spaceErrorMessage, type Space } from '../lib/space/queued-store';
import { toast } from '../lib/toast';
import { Cover } from './Cover';
import { EmptyState } from './EmptyState';
import { liveNewList } from './new-list-live';

export interface Sources {
  // Undefined when signed out.
  open(): Promise<Space | undefined>;
  // The server's list, else the one kept on the device; undefined offline with none kept.
  newList(): Promise<NewList | undefined>;
  // Keeps on the device a list changed here (Dismiss).
  keep(list: NewAndUpcoming): Promise<void>;
}

export default function NewVolumesIsland() {
  return <NewVolumes sources={liveNewList} />;
}

export function NewVolumes({ sources }: { sources: Sources }) {
  const [shown, setShown] = useState<NewList | null>();
  const [message, setMessage] = useState<string>();
  // The ISBN whose Dismiss is saving.
  const [saving, setSaving] = useState<string>();
  const space = useRef<Space | undefined>(undefined);

  useEffect(() => {
    async function start() {
      const own = await sources.open();
      // No session: the gate (AppShell) is sending the visitor to the sign-in screen.
      if (!own) return;
      space.current = own;
      const [answer, follows] = await Promise.all([sources.newList(), listFollows(own)]);
      if (answer?.kept) reportNetwork(false);
      // A Dismiss of this device that the server has not got yet stays.
      const dismissed = new Set(follows.records.flatMap(({ rkey, value }) => (value.dismissed ?? []).map((volume) => `${rkey}|${volume}`)));
      setShown(answer ? { ...answer, list: { ...answer.list, new: answer.list.new.filter((each) => !dismissed.has(`${each.follow}|${each.volume}`)) } } : null);
    }
    start().catch((error: unknown) => {
      if (isNetworkFailure(error)) reportNetwork(false);
      setMessage(spaceErrorMessage(error));
    });
  }, [sources]);

  async function dismiss(item: ListedVolume) {
    const own = space.current;
    if (!own || !shown || saving) return;
    setSaving(keyOf(item));
    try {
      const follow = (await listFollows(own)).records.find(({ rkey }) => rkey === item.follow);
      if (!follow) return;
      const state = await saveFollow(own, dismissVolume(follow.value, item.volume, new Date()));
      toast(await savedText(own, state), { error: state === 'refused' });
      if (state === 'refused') return;
      const list = { ...shown.list, new: shown.list.new.filter((each) => each !== item) };
      setShown({ ...shown, list });
      await sources.keep(list);
    } catch (error) {
      toast(spaceErrorMessage(error), { error: true });
    } finally {
      setSaving(undefined);
    }
  }

  if (message) return <Say text={message} />;
  if (shown === undefined) return <NewVolumesSkeleton />;
  if (shown === null) return <Say text={t('new.offline')} />;
  const { list, kept } = shown;
  if (list.new.length === 0 && list.upcoming.length === 0) {
    return (
      <div class="new-volumes">
        {kept && <AsOf at={list.asOf} />}
        <EmptyState text={t('new.empty')} action={t('nav.to-buy')} href="/to-buy" />
      </div>
    );
  }
  return (
    <div class="new-volumes">
      {kept && <AsOf at={list.asOf} />}
      {list.new.length > 0 && (
        <Group id="new-volumes-new" title={t('new.new')}>
          {list.new.map((item) => (
            <Row key={keyOf(item)} item={item} day={item.releaseDay ? dayText(item.releaseDay) : item.year ? String(item.year) : ''}>
              <button
                class="button button-quiet new-volumes-dismiss"
                type="button"
                aria-describedby={`new-${keyOf(item)}`}
                aria-busy={saving === keyOf(item) ? 'true' : undefined}
                disabled={saving !== undefined}
                onClick={() => void dismiss(item)}
              >
                {t('new.dismiss')}
              </button>
            </Row>
          ))}
        </Group>
      )}
      {list.upcoming.length > 0 && (
        <Group id="new-volumes-upcoming" title={t('new.upcoming')}>
          {list.upcoming.map((item) => (
            <Row key={keyOf(item)} item={item} day={item.releaseDay ? dayText(item.releaseDay) : t('new.date-not-known')} />
          ))}
        </Group>
      )}
    </div>
  );
}

// A release day (`YYYY-MM-DD`), as the page language writes it.
const dayText = (day: string) => releaseDayText(day, pageLanguage());

function AsOf({ at }: { at: string }) {
  return <p class="new-volumes-as-of">{t('new.as-of', new Intl.DateTimeFormat(pageLanguage(), { dateStyle: 'medium' }).format(new Date(at)))}</p>;
}

function Say({ text }: { text: string }) {
  return (
    <div class="new-volumes">
      <p class="new-volumes-message" role="status">
        {text}
      </p>
    </div>
  );
}

function Group({ id, title, children }: { id: string; title: string; children: ComponentChildren }) {
  return (
    <section class="new-volumes-group" aria-labelledby={id}>
      <h2 class="small-heading" id={id}>
        {title}
      </h2>
      <ul class="card new-volumes-list">{children}</ul>
    </section>
  );
}

// A row: by its ISBN, else (an "Announced" Release Report with no ISBN) by its follow and Volume.
const keyOf = (item: ListedVolume) => item.isbn ?? `${item.follow}-${item.volume}`;

// The link covers the row (new-volumes.astro styles); Dismiss sits over it.
// A Volume with no ISBN has no Book page: its text is not a link.
function Row({ item, day, children }: { item: ListedVolume; day: string; children?: ComponentChildren }) {
  const volume = t('book.volume', item.volume);
  const text = (
    <>
      <span class="new-volumes-series">{item.series}</span>
      <span class="new-volumes-volume">{volume}</span>
      {day && <span class="new-volumes-day">{day}</span>}
      {item.unconfirmed && <span class="chip new-volumes-unconfirmed">{t('report.unconfirmed')}</span>}
    </>
  );
  return (
    <li class="new-volumes-item">
      <Cover class="new-volumes-cover" src={item.cover} title={item.title} series={item.series} volumeTitle={null} volume={volume} />
      {item.work && item.isbn ? (
        <a class="new-volumes-text" id={`new-${keyOf(item)}`} href={bookHref(item.work, item.isbn)}>
          {text}
        </a>
      ) : (
        <span class="new-volumes-text" id={`new-${keyOf(item)}`}>
          {text}
        </span>
      )}
      {children}
    </li>
  );
}

// While the list loads; also the page's fallback before the island starts.
export function NewVolumesSkeleton() {
  return (
    <div class="new-volumes" aria-busy="true">
      <ul class="card new-volumes-list" aria-hidden="true">
        {[0, 1, 2].map((each) => (
          <li key={each} class="new-volumes-item">
            <div class="book-cover new-volumes-cover skeleton" />
            <div class="new-volumes-text">
              <div class="skeleton new-volumes-skeleton-line" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
