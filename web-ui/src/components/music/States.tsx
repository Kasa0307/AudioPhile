import { PrefetchLink } from '@/components/PrefetchLink';
import { useDownloads } from '@/state/downloads';

/** A page-sized message, centred: also the Spotify page's sign-in invitation. */
export const stateStyles = {
  state: 'mx-auto my-20 flex max-w-[420px] flex-col items-center gap-2 px-(--body-gutter) text-center',
  title: 'type-title-2-emphasized',
  detail: 'type-body-tall text-secondary',
  button: 'mt-3 inline-flex h-8 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white',
};

/** Fallback state if YouTube bridge is unavailable. */
export function NeedsExtension({ what = 'Audiophile' }: { what?: string }) {
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>Browse {what} on Audiophile</p>
      <p className={stateStyles.detail}>
        Connecting to Audiophile servers. Please reload if this takes a moment.
      </p>
      <PrefetchLink to="/home" className={stateStyles.button}>
        Reload Home
      </PrefetchLink>
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const offlineCount = useDownloads((s) => s.tracks.length);
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>{isOffline ? 'You’re Offline' : 'Couldn’t load this page'}</p>
      <p className={stateStyles.detail}>
        {isOffline
          ? 'Connect to the internet to browse, or play your downloaded songs offline.'
          : error instanceof Error
            ? error.message
            : String(error)}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
        <button className="inline-flex h-9 items-center rounded-pill bg-key-bg px-4 type-body-emphasized text-white" onClick={onRetry}>
          Try Again
        </button>
        {(isOffline || offlineCount > 0) && (
          <PrefetchLink
            to="/library/downloads"
            className="inline-flex h-9 items-center rounded-pill border border-white/[0.15] bg-white/[0.07] px-4 type-body-emphasized text-primary"
          >
            Downloaded Music{offlineCount > 0 ? ` (${offlineCount})` : ''}
          </PrefetchLink>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className={stateStyles.state}>
      <p className={stateStyles.title}>{title}</p>
      {detail && <p className={stateStyles.detail}>{detail}</p>}
    </div>
  );
}

/** A later page of a long list failed: what's loaded stays, with a way to try again. */
export function LoadMoreError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex items-center justify-center gap-2.5 px-(--body-gutter) pt-6 pb-10 type-callout text-secondary">
      <span>Couldn’t load more.</span>
      <button className="type-callout-emphasized text-key" onClick={onRetry}>
        Try Again
      </button>
    </div>
  );
}
