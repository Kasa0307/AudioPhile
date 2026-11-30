import { CheckCircle2, Download, ListChecks, Loader2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useParams } from 'react-router';
import { DetailHeader, detailButton } from '@/components/music/DetailHeader';
import { playList, shuffleList } from '@/components/music/play';
import { LoadError, LoadMoreError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { usePlaylist, useYouTubeReady } from '@/data/music/queries';
import { useArtworkColor } from '@/lib/artworkColor';
import { triggerHaptic } from '@/lib/haptics';
import { usePageTint } from '@/lib/usePageTint';
import { PlaylistSkeleton } from '@/skeletons/PageSkeletons';
import { useBatchSelect } from '@/state/batchSelect';
import { useDownloads } from '@/state/downloads';
import { detailFooter } from './pageStyles';

/** A playlist (report §14): header, then the artwork track list, loading on as you scroll. */
export default function PlaylistPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const { missing } = useYouTubeReady();
  const playlist = usePlaylist(id);
  const header = playlist.data?.pages[0]?.header ?? null;
  usePageTint(useArtworkColor(header?.thumbnail));

  const selecting = useBatchSelect((s) => s.selecting);
  const offlineTracks = useDownloads((s) => s.tracks);
  const activeDownloads = useDownloads((s) => s.active);
  const [preparingAll, setPreparingAll] = useState(false);

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = playlist;
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  if (missing) return <NeedsExtension />;
  if (playlist.isError && !playlist.data) return <LoadError error={playlist.error} onRetry={() => void playlist.refetch()} />;
  if (!playlist.data || !header) return <PlaylistSkeleton />;

  const tracks = playlist.data.pages.flatMap((page) => page.tracks);
  const playableTracks = tracks.filter((t) => t.videoId && !t.unavailable);
  const offlineSet = new Set(offlineTracks.map((t) => t.videoId));
  const downloadedCount = playableTracks.filter((t) => offlineSet.has(t.videoId)).length;
  const allDownloaded = playableTracks.length > 0 && downloadedCount === playableTracks.length && !hasNextPage;
  const anyDownloading =
    preparingAll ||
    playableTracks.some((t) => {
      const job = activeDownloads[t.videoId];
      return !!job && job.status !== 'error';
    });

  const handleDownloadWholePlaylist = async () => {
    if (preparingAll) return;
    triggerHaptic('medium');
    setPreparingAll(true);
    try {
      let latestPages = playlist.data?.pages ?? [];
      let more = playlist.hasNextPage;
      let guard = 0;
      while (more && guard < 6) {
        guard++;
        const next = await playlist.fetchNextPage();
        latestPages = next.data?.pages ?? latestPages;
        more = Boolean(next.hasNextPage);
      }
      const allTracks = latestPages.flatMap((page) => page.tracks).filter((t) => t.videoId && !t.unavailable);
      useDownloads.getState().downloadMany(allTracks, header.title);
    } finally {
      setPreparingAll(false);
    }
  };

  const context = { source: { title: header.title, type: 'playlist' as const, id } };
  return (
    <>
      <DetailHeader
        info={header}
        canPlay={tracks.length > 0}
        onPlay={() => playList(tracks, 0, context)}
        onShuffle={() => shuffleList(tracks, context)}
        extra={
          <>
            <button
              type="button"
              className={detailButton.circle}
              disabled={!playableTracks.length || preparingAll}
              aria-label={allDownloaded ? 'Playlist downloaded offline' : 'Download whole playlist'}
              title={allDownloaded ? 'All songs downloaded offline' : 'Download whole playlist'}
              onClick={() => void handleDownloadWholePlaylist()}
              style={
                allDownloaded
                  ? {
                      borderColor: 'rgba(52, 211, 153, 0.45)',
                      backgroundColor: 'rgba(52, 211, 153, 0.16)',
                      color: '#34d399',
                    }
                  : undefined
              }
            >
              {anyDownloading ? (
                <Loader2 size={17} className="animate-spin" />
              ) : allDownloaded ? (
                <CheckCircle2 size={18} />
              ) : (
                <Download size={18} />
              )}
            </button>
            <button
              type="button"
              className={detailButton.circle}
              disabled={!playableTracks.length}
              aria-label={selecting ? 'Exit song selection' : 'Select songs to download'}
              aria-pressed={selecting}
              title={selecting ? 'Done selecting' : 'Select songs'}
              onClick={() => {
                if (selecting) useBatchSelect.getState().stopSelecting();
                else useBatchSelect.getState().startSelecting();
              }}
              style={
                selecting
                  ? {
                      borderColor: 'rgba(var(--accent-rgb), 0.65)',
                      backgroundColor: 'rgba(var(--accent-rgb), 0.24)',
                      color: 'var(--accent-bright)',
                    }
                  : undefined
              }
            >
              <ListChecks size={18} />
            </button>
          </>
        }
      />

      {selecting && playableTracks.length > 0 && (
        <div className="mx-(--body-gutter) mb-3 flex items-center justify-between gap-2 rounded-[14px] border border-white/[0.1] bg-white/[0.04] px-3.5 py-2">
          <span className="text-[12.5px] font-semibold text-primary">Tap songs to pick for download</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => useBatchSelect.getState().selectMany(playableTracks)}
              className="rounded-full border border-white/[0.14] bg-white/[0.08] px-3 py-1 text-[11.5px] font-semibold text-primary active:scale-95"
            >
              Select All ({playableTracks.length})
            </button>
            <button
              type="button"
              onClick={() => useBatchSelect.getState().stopSelecting()}
              className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-secondary hover:text-primary"
            >
              Done
            </button>
          </div>
        </div>
      )}

      <TrackList tracks={tracks} variant="playlist" onNearEnd={onNearEnd} source={context.source} />
      {isFetchingNextPage && <div className="flex justify-center py-5 type-callout text-secondary">Loading more songs…</div>}
      {playlist.isFetchNextPageError && <LoadMoreError onRetry={() => void fetchNextPage()} />}
      <footer className={detailFooter}>
        <p>{header.meta}</p>
      </footer>
    </>
  );
}
