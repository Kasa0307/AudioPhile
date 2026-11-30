import { create } from 'zustand';
import type { ArtistRef, Track } from '@/data/music/types';
import { sizedArtwork } from '@/lib/artwork';
import { cleanTrackTitle } from '@/lib/cleanTitle';
import { triggerHaptic } from '@/lib/haptics';
import { useBatchSelect } from './batchSelect';

export interface OfflineTrack {
  videoId: string;
  title: string;
  artists: ArtistRef[];
  album: { name: string; id: string | null } | null;
  durationSec: number | null;
  explicit: boolean;
  thumbnail: string | null;
  mimeType: string;
  sizeBytes: number;
  downloadedAt: number;
  hasArtwork: boolean;
}

export interface DownloadJob {
  videoId: string;
  title: string;
  progress: number;
  status: 'resolving' | 'downloading' | 'error';
  detail?: string;
}

interface NativeOfflineBridge {
  getOfflineTracksJson?: () => string;
  hasOfflineTrack?: (videoId: string) => boolean;
  getOfflineStorageBytes?: () => number;
  downloadOfflineTrack?: (
    videoId: string,
    audioUrl: string,
    mimeType: string,
    artworkUrl: string,
    metadataJson: string,
  ) => void;
  deleteOfflineTrack?: (videoId: string) => boolean;
  clearAllOfflineTracks?: () => boolean;
}

function getNative(): NativeOfflineBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { AudiophileNative?: NativeOfflineBridge }).AudiophileNative ?? null;
}

export function isNativeOfflineSupported(): boolean {
  return typeof getNative()?.downloadOfflineTrack === 'function';
}

export function offlineAudioUrl(videoId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ren-62c.pages.dev';
  return `${origin}/__offline__/audio/${encodeURIComponent(videoId)}`;
}

export function offlineArtworkUrl(videoId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ren-62c.pages.dev';
  return `${origin}/__offline__/art/${encodeURIComponent(videoId)}`;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseOfflineTracks(raw: string | null | undefined): OfflineTrack[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw.replace(/^\uFEFF/, '').trim());
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && typeof item.videoId === 'string')
      .map((item) => {
        const videoId = String(item.videoId);
        const hasArtwork = Boolean(item.hasArtwork);
        const artists: ArtistRef[] = Array.isArray(item.artists)
          ? item.artists
              .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object' && typeof a.name === 'string')
              .map((a) => ({ name: String(a.name), id: typeof a.id === 'string' ? a.id : null }))
          : [];
        const rawAlbum = item.album && typeof item.album === 'object' ? (item.album as Record<string, unknown>) : null;
        const album =
          rawAlbum && typeof rawAlbum.name === 'string'
            ? { name: rawAlbum.name, id: typeof rawAlbum.id === 'string' ? rawAlbum.id : null }
            : null;
        return {
          videoId,
          title: typeof item.title === 'string' ? item.title : 'Untitled Track',
          artists,
          album,
          durationSec: typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) ? item.durationSec : null,
          explicit: Boolean(item.explicit),
          thumbnail: hasArtwork ? offlineArtworkUrl(videoId) : typeof item.thumbnail === 'string' ? item.thumbnail : null,
          mimeType: typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'audio/mp4',
          sizeBytes: typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) ? item.sizeBytes : 0,
          downloadedAt: typeof item.downloadedAt === 'number' ? item.downloadedAt : Date.now(),
          hasArtwork,
        };
      });
  } catch {
    return [];
  }
}

export function offlineTrackAsTrack(entry: OfflineTrack): Track {
  return {
    videoId: entry.videoId,
    title: entry.title,
    artists: entry.artists,
    album: entry.album,
    durationSec: entry.durationSec,
    explicit: entry.explicit,
    thumbnail: entry.hasArtwork ? offlineArtworkUrl(entry.videoId) : entry.thumbnail,
    index: null,
    plays: null,
  };
}

function readNativeSnapshot(): { tracks: OfflineTrack[]; totalBytes: number } {
  const bridge = getNative();
  if (!bridge?.getOfflineTracksJson) return { tracks: [], totalBytes: 0 };
  try {
    const tracks = parseOfflineTracks(bridge.getOfflineTracksJson());
    const nativeBytes = bridge.getOfflineStorageBytes ? Number(bridge.getOfflineStorageBytes()) : 0;
    const totalBytes =
      Number.isFinite(nativeBytes) && nativeBytes > 0
        ? nativeBytes
        : tracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
    return { tracks, totalBytes };
  } catch {
    return { tracks: [], totalBytes: 0 };
  }
}

function proxyStreamUrl(rawUrl: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://ren-62c.pages.dev';
  return `${origin}/api/stream?url=${encodeURIComponent(rawUrl)}`;
}

async function resolveDownloadableStream(
  track: Track,
): Promise<{ audioUrl: string; mimeType: string }> {
  const [
    { getInnertube, getSignedInnertube },
    { CLIENT_ATTEMPTS, resolvePlayer, UnplayableError, usesWebPo },
    { findPlayableYouTubeCounterpart, resolveJioSaavnStream },
    { botguard },
    { ytAuthSnapshot },
  ] = await Promise.all([
    import('@/playback/youtube/innertube'),
    import('@/playback/youtube/resolver'),
    import('@/playback/youtube/fallbackStream'),
    import('@/playback/youtube/botguard'),
    import('@/extension/useYtAuth'),
  ]);

  const hint = {
    title: track.title,
    artists: track.artists.map((a) => a.name).filter(Boolean),
    durationSec: track.durationSec,
  };

  const pickDirectFromInfo = async (
    resolved: Awaited<ReturnType<typeof resolvePlayer>>,
  ): Promise<{ audioUrl: string; mimeType: string } | null> => {
    const candidates = (resolved.info.streaming_data?.adaptive_formats ?? []).filter(
      (f) => f.has_audio && !f.has_video && (f.url || f.signature_cipher || f.cipher) && !f.is_drc,
    );
    if (!candidates.length) return null;

    const isMp4 = (mime: string | undefined) => !!mime && /mp4a|audio\/mp4/i.test(mime);
    const sorted = [...candidates].sort((a, b) => {
      const mp4Diff = Number(isMp4(b.mime_type)) - Number(isMp4(a.mime_type));
      if (mp4Diff !== 0) return mp4Diff;
      return (b.average_bitrate ?? b.bitrate ?? 0) - (a.average_bitrate ?? a.bitrate ?? 0);
    });
    const best = sorted[0]!;
    const raw = await best.decipher(resolved.yt.session.player);
    if (!raw) return null;

    const parsed = new URL(raw);
    if (usesWebPo(resolved.client)) {
      const pot = await botguard.mint(resolved.videoId).catch(() => null);
      if (pot) parsed.searchParams.set('pot', pot);
    }
    const mime = (best.mime_type ?? 'audio/mp4').split(';')[0]!.trim() || 'audio/mp4';
    return { audioUrl: proxyStreamUrl(parsed.toString()), mimeType: mime };
  };

  let yt = await getInnertube();
  let signed = false;
  const skip = new Set<Parameters<typeof resolvePlayer>[2] extends ReadonlySet<infer T> | undefined ? T : never>();

  for (let attempt = 0; attempt < CLIENT_ATTEMPTS; attempt++) {
    let resolved: Awaited<ReturnType<typeof resolvePlayer>>;
    try {
      resolved = await resolvePlayer(yt, track.videoId, skip, signed);
    } catch (error) {
      if (error instanceof UnplayableError && error.ageGated && !signed && ytAuthSnapshot().signedIn) {
        yt = await getSignedInnertube();
        signed = true;
        skip.clear();
        attempt = -1;
        continue;
      }
      break;
    }

    const picked = await pickDirectFromInfo(resolved);
    if (picked) return picked;
    skip.add(resolved.client);
  }

  if (hint.title) {
    const counterpart = await findPlayableYouTubeCounterpart(yt, track.videoId, hint).catch(() => null);
    if (counterpart) {
      const picked = await pickDirectFromInfo(counterpart);
      if (picked) return picked;
    }

    const saavn = await resolveJioSaavnStream(hint).catch(() => null);
    if (saavn?.url) {
      return { audioUrl: proxyStreamUrl(saavn.url), mimeType: 'audio/mp4' };
    }
  }

  throw new Error('Could not resolve a downloadable audio stream for this track');
}

export interface BatchDownloadProgress {
  label: string;
  total: number;
  done: number;
  failed: number;
}

const MAX_CONCURRENT_DOWNLOADS = 2;
let bridgeWired = false;
let pendingQueue: Track[] = [];
let inFlightCount = 0;

function updateBatchAfterFinish(succeeded: boolean): void {
  const cur = useDownloads.getState().batch;
  if (!cur) return;
  const done = cur.done + (succeeded ? 1 : 0);
  const failed = cur.failed + (succeeded ? 0 : 1);
  if (done + failed >= cur.total) {
    useDownloads.setState({ batch: null, queuedCount: pendingQueue.length });
    triggerHaptic('medium');
    if (done > 0) {
      useBatchSelect
        .getState()
        .showToast(
          failed > 0
            ? `Saved ${done} songs offline (${failed} skipped)`
            : `Saved ${done} ${done === 1 ? 'song' : 'songs'} for offline listening`,
        );
    } else {
      useBatchSelect.getState().showToast('Could not download selected songs');
    }
  } else {
    useDownloads.setState({
      batch: { ...cur, done, failed },
      queuedCount: pendingQueue.length,
    });
  }
}

function pumpDownloadQueue(): void {
  while (inFlightCount < MAX_CONCURRENT_DOWNLOADS && pendingQueue.length > 0) {
    const next = pendingQueue.shift()!;
    useDownloads.setState({ queuedCount: pendingQueue.length });
    const state = useDownloads.getState();
    if (state.tracks.some((t) => t.videoId === next.videoId)) {
      updateBatchAfterFinish(true);
      continue;
    }
    if (state.active[next.videoId] && state.active[next.videoId]!.status !== 'error') {
      continue;
    }
    inFlightCount++;
    void startSingleNativeDownload(next, true);
  }
}

async function startSingleNativeDownload(track: Track, isBatch: boolean): Promise<void> {
  ensureNativeProgressHook();
  const bridge = getNative();
  if (!bridge?.downloadOfflineTrack) {
    if (isBatch) {
      inFlightCount = Math.max(0, inFlightCount - 1);
      updateBatchAfterFinish(false);
    }
    useBatchSelect.getState().showToast('Offline downloads are available in the Android app');
    return;
  }

  const artistLine = track.artists.map((a) => a.name).filter(Boolean).join(', ');
  const displayTitle = cleanTrackTitle(track.title, artistLine);

  useDownloads.setState({
    active: {
      ...useDownloads.getState().active,
      [track.videoId]: {
        videoId: track.videoId,
        title: displayTitle,
        progress: 1,
        status: 'resolving',
        detail: 'Preparing audio…',
      },
    },
  });

  try {
    const { audioUrl, mimeType } = await resolveDownloadableStream(track);
    const artUrl = track.thumbnail ? sizedArtwork(track.thumbnail, 512) : '';
    const metadata = {
      videoId: track.videoId,
      title: track.title,
      artists: track.artists,
      album: track.album,
      durationSec: track.durationSec,
      explicit: !!track.explicit,
      thumbnail: track.thumbnail,
    };
    bridge.downloadOfflineTrack(track.videoId, audioUrl, mimeType, artUrl, JSON.stringify(metadata));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Download failed';
    const next = { ...useDownloads.getState().active };
    delete next[track.videoId];
    useDownloads.setState({ active: next });
    if (isBatch) {
      inFlightCount = Math.max(0, inFlightCount - 1);
      updateBatchAfterFinish(false);
      pumpDownloadQueue();
    } else {
      useBatchSelect.getState().showToast(msg);
    }
  }
}

function ensureNativeProgressHook(): void {
  if (bridgeWired || typeof window === 'undefined') return;
  bridgeWired = true;
  const w = window as unknown as {
    __audiophileOfflineProgress?: (videoId: string, percent: number, status: string, detail: string) => void;
  };
  w.__audiophileOfflineProgress = (videoId, percent, status, detail) => {
    const state = useDownloads.getState();
    const existing = state.active[videoId];

    if (status === 'done') {
      const nextActive = { ...state.active };
      delete nextActive[videoId];
      const snap = readNativeSnapshot();
      const wasBatch = state.batch !== null;
      useDownloads.setState({
        active: nextActive,
        tracks: snap.tracks,
        totalBytes: snap.totalBytes,
      });
      if (inFlightCount > 0) inFlightCount = Math.max(0, inFlightCount - 1);
      if (wasBatch) {
        updateBatchAfterFinish(true);
        pumpDownloadQueue();
      } else {
        triggerHaptic('medium');
        const label = existing?.title ? `Saved offline: ${existing.title}` : 'Saved for offline playback';
        useBatchSelect.getState().showToast(label);
      }
      return;
    }

    if (status === 'error') {
      const nextActive = { ...state.active };
      const wasBatch = state.batch !== null;
      nextActive[videoId] = {
        videoId,
        title: existing?.title ?? 'Track',
        progress: 0,
        status: 'error',
        detail: detail || 'Download failed',
      };
      useDownloads.setState({ active: nextActive });
      if (inFlightCount > 0) inFlightCount = Math.max(0, inFlightCount - 1);
      if (wasBatch) {
        updateBatchAfterFinish(false);
        pumpDownloadQueue();
      } else {
        useBatchSelect.getState().showToast(detail ? `Download failed: ${detail}` : 'Download failed');
      }
      window.setTimeout(() => {
        const cur = useDownloads.getState().active;
        if (cur[videoId]?.status === 'error') {
          const cleaned = { ...cur };
          delete cleaned[videoId];
          useDownloads.setState({ active: cleaned });
        }
      }, 3500);
      return;
    }

    const nextActive = { ...state.active };
    nextActive[videoId] = {
      videoId,
      title: existing?.title ?? 'Track',
      progress: Math.max(0, Math.min(99, Number(percent) || 0)),
      status: 'downloading',
      detail: detail || undefined,
    };
    useDownloads.setState({ active: nextActive });
  };
}

interface DownloadsState {
  tracks: OfflineTrack[];
  totalBytes: number;
  active: Record<string, DownloadJob>;
  queuedCount: number;
  batch: BatchDownloadProgress | null;
  refresh: () => void;
  downloadTrack: (track: Track) => Promise<void>;
  downloadMany: (tracks: Track[], label?: string) => void;
  cancelQueue: () => void;
  removeTrack: (videoId: string) => void;
  clearAll: () => void;
}

const initial = readNativeSnapshot();

export const useDownloads = create<DownloadsState>()((set, get) => ({
  tracks: initial.tracks,
  totalBytes: initial.totalBytes,
  active: {},
  queuedCount: 0,
  batch: null,

  refresh() {
    const snap = readNativeSnapshot();
    set({ tracks: snap.tracks, totalBytes: snap.totalBytes });
  },

  async downloadTrack(track: Track) {
    const { tracks, active } = get();
    if (tracks.some((t) => t.videoId === track.videoId)) {
      useBatchSelect.getState().showToast('Already saved offline');
      return;
    }
    if (active[track.videoId] && active[track.videoId]!.status !== 'error') {
      return;
    }
    triggerHaptic('light');
    await startSingleNativeDownload(track, false);
  },

  downloadMany(list: Track[], label = 'Selected songs') {
    const bridge = getNative();
    if (!bridge?.downloadOfflineTrack) {
      useBatchSelect.getState().showToast('Offline downloads are available in the Android app');
      return;
    }

    const { tracks, active, batch } = get();
    const downloadedIds = new Set(tracks.map((t) => t.videoId));
    const queuedIds = new Set(pendingQueue.map((t) => t.videoId));
    const seen = new Set<string>();
    const fresh: Track[] = [];
    for (const t of list) {
      if (!t.videoId || t.unavailable) continue;
      if (seen.has(t.videoId) || downloadedIds.has(t.videoId) || queuedIds.has(t.videoId)) continue;
      if (active[t.videoId] && active[t.videoId]!.status !== 'error') continue;
      seen.add(t.videoId);
      fresh.push(t);
    }

    if (!fresh.length) {
      useBatchSelect.getState().showToast('All selected songs are already downloaded');
      return;
    }

    triggerHaptic('medium');
    pendingQueue.push(...fresh);
    const nextBatch: BatchDownloadProgress = batch
      ? { ...batch, total: batch.total + fresh.length }
      : { label, total: fresh.length, done: 0, failed: 0 };
    set({ batch: nextBatch, queuedCount: pendingQueue.length });
    useBatchSelect
      .getState()
      .showToast(`Downloading ${fresh.length} ${fresh.length === 1 ? 'song' : 'songs'} offline…`);
    pumpDownloadQueue();
  },

  cancelQueue() {
    pendingQueue = [];
    set({ queuedCount: 0, batch: null });
    triggerHaptic('light');
    useBatchSelect.getState().showToast('Cancelled remaining queued downloads');
  },

  removeTrack(videoId: string) {
    const bridge = getNative();
    if (bridge?.deleteOfflineTrack) {
      bridge.deleteOfflineTrack(videoId);
    }
    const snap = readNativeSnapshot();
    const nextTracks = bridge?.getOfflineTracksJson
      ? snap.tracks
      : get().tracks.filter((t) => t.videoId !== videoId);
    const nextBytes = bridge?.getOfflineTracksJson
      ? snap.totalBytes
      : nextTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
    set({ tracks: nextTracks, totalBytes: nextBytes });
    triggerHaptic('light');
    useBatchSelect.getState().showToast('Removed from Downloaded Music');
  },

  clearAll() {
    pendingQueue = [];
    inFlightCount = 0;
    const bridge = getNative();
    if (bridge?.clearAllOfflineTracks) {
      bridge.clearAllOfflineTracks();
    }
    set({ tracks: [], totalBytes: 0, active: {}, queuedCount: 0, batch: null });
    triggerHaptic('medium');
    useBatchSelect.getState().showToast('Cleared all Downloaded Music');
  },
}));

/** Fast synchronous lookup used by YouTubeEngine.load() before touching the network. */
export function getOfflineTrack(videoId: string): OfflineTrack | null {
  const inStore = useDownloads.getState().tracks.find((t) => t.videoId === videoId);
  if (inStore) {
    const bridge = getNative();
    if (!bridge?.hasOfflineTrack || bridge.hasOfflineTrack(videoId)) {
      return inStore;
    }
  }
  const bridge = getNative();
  if (bridge?.hasOfflineTrack?.(videoId)) {
    const snap = readNativeSnapshot();
    useDownloads.setState({ tracks: snap.tracks, totalBytes: snap.totalBytes });
    return snap.tracks.find((t) => t.videoId === videoId) ?? null;
  }
  return null;
}
