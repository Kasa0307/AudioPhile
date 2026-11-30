import { CheckCircle2, Download, ListChecks, Loader2 } from 'lucide-react';
import { useParams } from 'react-router';
import { DetailHeader, detailButton } from '@/components/music/DetailHeader';
import { playList, shuffleList } from '@/components/music/play';
import { Shelves } from '@/components/music/ShelfView';
import { LoadError, NeedsExtension } from '@/components/music/States';
import { TrackList } from '@/components/music/TrackList';
import { useAlbumMotion } from '@/data/apple/motionArt';
import { useAlbum, useYouTubeReady } from '@/data/music/queries';
import { useArtworkColor } from '@/lib/artworkColor';
import { usePageTint } from '@/lib/usePageTint';
import { AlbumSkeleton } from '@/skeletons/PageSkeletons';
import { useBatchSelect } from '@/state/batchSelect';
import { useDownloads } from '@/state/downloads';
import { detailFooter } from './pageStyles';

/** An album (report §3): header, numbered tracks, footer, "more" shelves. */
export default function AlbumPage() {
  const id = decodeURIComponent(useParams().id ?? '');
  const { missing } = useYouTubeReady();
  const album = useAlbum(id);
  usePageTint(useArtworkColor(album.data?.thumbnail));
  const motion = useAlbumMotion(album.data?.title, album.data?.artists.map((a) => a.name).join(', '));
  const selecting = useBatchSelect((s) => s.selecting);
  const offlineTracks = useDownloads((s) => s.tracks);
  const activeDownloads = useDownloads((s) => s.active);

  if (missing) return <NeedsExtension />;
  if (album.isError) return <LoadError error={album.error} onRetry={() => void album.refetch()} />;
  if (!album.data) return <AlbumSkeleton />;

  const data = album.data;
  const artists = data.artists.map((a) => a.name).join(', ');
  const tracks = data.tracks;
  const normalizedTracks = tracks
    .filter((t) => t.videoId && !t.unavailable)
    .map((t) => ({
      ...t,
      thumbnail: t.thumbnail ?? data.thumbnail,
      artists: t.artists.length ? t.artists : data.artists,
      album: t.album ?? { name: data.title, id: data.id },
    }));
  const offlineSet = new Set(offlineTracks.map((t) => t.videoId));
  const allDownloaded =
    normalizedTracks.length > 0 && normalizedTracks.every((t) => offlineSet.has(t.videoId));
  const anyDownloading = normalizedTracks.some((t) => {
    const job = activeDownloads[t.videoId];
    return !!job && job.status !== 'error';
  });

  // Album tracks carry no artist or artwork of their own; the queue credits the album's.
  const context = {
    source: { title: data.title, type: 'album' as const, id: data.id },
    fallbackArtwork: data.thumbnail,
    fallbackArtists: data.artists,
  };
  return (
    <>
      <DetailHeader
        info={data}
        canPlay={tracks.length > 0}
        motion={motion}
        onPlay={() => playList(tracks, 0, context)}
        onShuffle={() => shuffleList(tracks, context)}
        extra={
          <>
            <button
              type="button"
              className={detailButton.circle}
              disabled={!normalizedTracks.length}
              aria-label={allDownloaded ? 'Album downloaded offline' : 'Download whole album'}
              title={allDownloaded ? 'All songs downloaded offline' : 'Download whole album'}
              onClick={() => useDownloads.getState().downloadMany(normalizedTracks, data.title)}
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
              disabled={!normalizedTracks.length}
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

      {selecting && normalizedTracks.length > 0 && (
        <div className="mx-(--body-gutter) mb-3 flex items-center justify-between gap-2 rounded-[14px] border border-white/[0.1] bg-white/[0.04] px-3.5 py-2">
          <span className="text-[12.5px] font-semibold text-primary">Tap songs to pick for download</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => useBatchSelect.getState().selectMany(normalizedTracks)}
              className="rounded-full border border-white/[0.14] bg-white/[0.08] px-3 py-1 text-[11.5px] font-semibold text-primary active:scale-95"
            >
              Select All ({normalizedTracks.length})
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

      <TrackList
        tracks={tracks}
        variant="album"
        fallbackArtwork={data.thumbnail}
        fallbackArtists={data.artists}
        source={context.source}
      />
      <footer className={detailFooter}>
        <p>{data.subtitle}</p>
        <p>{data.meta}</p>
        {artists && <p>{artists}</p>}
      </footer>
      {data.more.length > 0 && (
        // "More By" and friends sit on the alternate shelf background (report §3, section--alternate).
        <div className="bg-shelf pb-5">
          <Shelves shelves={data.more} />
        </div>
      )}
    </>
  );
}
