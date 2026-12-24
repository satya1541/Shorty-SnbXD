import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

import { resolveVideoStreamForTrack } from '@/services/api';
import type { Track } from '@/types/music';

export interface VideoContextValue {
  activeVideoTrack: Track | null;
  videoStreamUrl: string | null;
  isVideoMode: boolean;
  isLoadingVideo: boolean;
  error: string | null;
  openVideoForTrack: (track: Track) => Promise<void>;
  closeVideo: () => void;
  switchAudioToVideo: (track?: Track) => Promise<void>;
  switchVideoToAudio: () => Promise<void>;
}

const VideoContext = createContext<VideoContextValue | null>(null);

export interface VideoProviderProps {
  children: React.ReactNode;
}

export function VideoProvider({ children }: VideoProviderProps) {
  const [activeVideoTrack, setActiveVideoTrack] = useState<Track | null>(null);
  const [videoStreamUrl, setVideoStreamUrl] = useState<string | null>(null);
  const [isVideoMode, setIsVideoMode] = useState(false);
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestIdRef = useRef(0);

  const openVideoForTrack = useCallback(async (track: Track): Promise<void> => {
    const reqId = ++requestIdRef.current;
    setActiveVideoTrack(track);
    setVideoStreamUrl(null);
    setIsVideoMode(true);
    setIsLoadingVideo(true);
    setError(null);

    try {
      const resolved = await resolveVideoStreamForTrack(track);
      if (reqId !== requestIdRef.current) return;

      const url = resolved?.videoUrl ?? resolved?.url ?? null;
      if (!url) {
        setError('Unable to find a playable video stream for this track.');
        setVideoStreamUrl(null);
        return;
      }

      setVideoStreamUrl(url);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      const message =
        err instanceof Error ? err.message : 'Failed to load video stream.';
      setError(message);
      setVideoStreamUrl(null);
    } finally {
      if (reqId === requestIdRef.current) {
        setIsLoadingVideo(false);
      }
    }
  }, []);

  const closeVideo = useCallback((): void => {
    requestIdRef.current += 1;
    setIsVideoMode(false);
    setActiveVideoTrack(null);
    setVideoStreamUrl(null);
    setIsLoadingVideo(false);
    setError(null);
  }, []);

  const switchAudioToVideo = useCallback(
    async (track?: Track): Promise<void> => {
      const target = track ?? activeVideoTrack;
      if (!target) {
        setError('No track selected for video playback.');
        return;
      }
      if (activeVideoTrack?.id === target.id && videoStreamUrl) {
        setError(null);
        setIsVideoMode(true);
        return;
      }
      await openVideoForTrack(target);
    },
    [activeVideoTrack, openVideoForTrack, videoStreamUrl]
  );

  const switchVideoToAudio = useCallback(async (): Promise<void> => {
    requestIdRef.current += 1;
    setIsLoadingVideo(false);
    setError(null);
    setIsVideoMode(false);
  }, []);

  const value = useMemo<VideoContextValue>(
    () => ({
      activeVideoTrack,
      videoStreamUrl,
      isVideoMode,
      isLoadingVideo,
      error,
      openVideoForTrack,
      closeVideo,
      switchAudioToVideo,
      switchVideoToAudio,
    }),
    [
      activeVideoTrack,
      videoStreamUrl,
      isVideoMode,
      isLoadingVideo,
      error,
      openVideoForTrack,
      closeVideo,
      switchAudioToVideo,
      switchVideoToAudio,
    ]
  );

  return <VideoContext.Provider value={value}>{children}</VideoContext.Provider>;
}

export function useVideo(): VideoContextValue {
  const ctx = useContext(VideoContext);
  if (!ctx) {
    throw new Error('useVideo must be used inside a <VideoProvider>.');
  }
  return ctx;
}
