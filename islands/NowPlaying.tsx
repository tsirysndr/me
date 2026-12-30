import { Waveform } from "../components/Waveform.tsx";
import { useEffect, useRef, useState } from "preact/hooks";
import { useTimeFormat } from "../hooks/useFormat.tsx";
import Progressbar from "./Progressbar.tsx";
import { AsciiFrame } from "../components/AsciiFrame.tsx";
import LiveAudio from "./LiveAudio.tsx";
import { canStreamFromDevice } from "../lib/liveAudio.ts";
import { AudioEqualizer } from "../components/AudioEqualizer.tsx";
import { formatAudioDetails } from "../lib/audioFormat.ts";
import type { NowPlayingSnapshot } from "../lib/nowPlayingFeed.ts";
import { TrackLabelState } from "../lib/trackLabel.ts";
import { PlaybackPosition } from "../lib/playbackPosition.ts";
import { PlaybackEvents } from "../lib/playbackEvents.ts";

function NowPlaying() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const latencyRef = useRef<() => number>(null);
  const trackLabels = useRef(new TrackLabelState());
  const [liveAvailable, setLiveAvailable] = useState(false);
  const streamingRef = useRef(false);
  const holdRef = useRef<
    { timer: ReturnType<typeof setTimeout>; pending: NowPlayingSnapshot } | null
  >(null);
  const playbackPosition = useRef(new PlaybackPosition());
  const [position, setPosition] = useState(0);
  const { formatTime } = useTimeFormat();
  const [label, setLabel] = useState("Now Playing");
  const [isPlaying, setIsPlaying] = useState(false);
  const [song, setSong] = useState<
    {
      title: string;
      artist: string;
      albumArt?: string | null;
      albumUri?: string | null;
      songUri?: string | null;
      artistUri?: string | null;
      waveform?: number[];
      duration?: number;
      deviceName?: string | null;
      audioFormat?: string;
    } | null
  >(null);
  const readStreamClock = () => {
    const audio = audioRef.current;
    if (!audio || audio.paused || audio.ended || audio.readyState < 2) {
      return null;
    }
    let latency;
    try {
      latency = latencyRef.current?.();
    } catch {
      return null;
    }
    if (latency === undefined || !Number.isFinite(latency)) return null;
    return { positionMs: audio.currentTime * 1000, latencyMs: latency * 1000 };
  };

  const render = (snapshot: NowPlayingSnapshot) => {
    const clock = readStreamClock();
    setLabel(trackLabels.current.observe(snapshot, clock));
    setPosition(
      playbackPosition.current.observe(snapshot, clock, performance.now()),
    );
    const data = snapshot.track;
    if (!data) {
      setSong(null);
      setIsPlaying(false);
      return;
    }
    const lastPlayed = snapshot.source === "last-played";
    setIsPlaying(!lastPlayed);
    setSong({
      title: data.title,
      artist: data.album_artist || data.artist,
      albumArt: data.album_art,
      albumUri: data.album_uri
        ? `https://rocksky.app/${data.album_uri.split("at://")[1]}`
        : null,
      songUri: data.song_uri
        ? `https://rocksky.app/${data.song_uri.split("at://")[1]}`
        : null,
      artistUri: data.artist_uri
        ? `https://rocksky.app/${data.artist_uri.split("at://")[1]}`
        : null,
      waveform: data.waveform,
      duration: data.length,
      deviceName: data.device_name.trim() || null,
      audioFormat: formatAudioDetails(data),
    });
  };

  // Metadata lags the audio by several relays; while the stream is playing, a
  // short gap keeps the player mounted instead of tearing the audio down.
  const HOLD_MS = 20_000;
  const applySnapshot = (snapshot: NowPlayingSnapshot) => {
    const gap = !snapshot.track || snapshot.source === "last-played";
    if (gap && streamingRef.current) {
      if (holdRef.current) {
        holdRef.current.pending = snapshot;
      } else {
        holdRef.current = {
          pending: snapshot,
          timer: setTimeout(() => {
            const held = holdRef.current;
            holdRef.current = null;
            if (held) render(held.pending);
          }, HOLD_MS),
        };
      }
      return;
    }
    if (holdRef.current) {
      clearTimeout(holdRef.current.timer);
      holdRef.current = null;
    }
    render(snapshot);
  };

  useEffect(() => {
    const events = new PlaybackEvents(applySnapshot);
    events.restart();
    // This checks the existing connection, not a playback API polling loop.
    const watchdog = setInterval(() => events.check(), 5000);
    const visible = () => {
      if (document.visibilityState === "visible") events.restart();
    };
    const online = () => events.restart();
    const pageshow = (event: PageTransitionEvent) => {
      if (event.persisted) events.restart();
    };
    const pagehide = () => events.stop();
    document.addEventListener("visibilitychange", visible);
    globalThis.addEventListener("online", online);
    globalThis.addEventListener("pageshow", pageshow);
    globalThis.addEventListener("pagehide", pagehide);
    return () => {
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", visible);
      globalThis.removeEventListener("online", online);
      globalThis.removeEventListener("pageshow", pageshow);
      globalThis.removeEventListener("pagehide", pagehide);
      if (holdRef.current) clearTimeout(holdRef.current.timer);
      events.stop();
    };
  }, []);

  useEffect(() => {
    streamingRef.current = Boolean(
      song && canStreamFromDevice(song.deviceName) && liveAvailable,
    );
  }, [song, liveAvailable]);

  useEffect(() => {
    const interval = setInterval(() => {
      const clock = readStreamClock();
      setLabel(trackLabels.current.tick(clock));
      setPosition(playbackPosition.current.read(clock, performance.now()));
    }, 100);
    return () => clearInterval(interval);
  }, []);

  const elapsed = label === "Up Next" ? 0 : position;
  const progress = song?.duration
    ? Math.min(100, Math.max(0, elapsed / song.duration * 100))
    : 0;

  return song && (
    <AsciiFrame class="music-player">
      <div class="music-player-tools">
        {song.deviceName && (
          <p class="music-device">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="12" cy="14" r="4" />
              <circle
                cx="12"
                cy="7"
                r="0.75"
                fill="currentColor"
                stroke="none"
              />
            </svg>
            <span class="sr-only">Playback device:</span>
            <span>{song.deviceName}</span>
            {canStreamFromDevice(song.deviceName) && liveAvailable && (
              <AudioEqualizer audioRef={audioRef} />
            )}
          </p>
        )}
        {canStreamFromDevice(song.deviceName) && (
          <LiveAudio
            audioRef={audioRef}
            available={liveAvailable}
            setAvailable={setLiveAvailable}
            latencyRef={latencyRef}
          />
        )}
      </div>
      <div class="music-row">
        {song.albumArt && (
          song.albumUri
            ? (
              <a
                class="music-artwork-link"
                href={song.albumUri.replace("app.rocksky.", "")}
                target="_blank"
                rel="noopener noreferrer"
              >
                <img
                  class="music-artwork"
                  src={song.albumArt}
                  alt={`${song.title} album artwork`}
                  width="64"
                  height="64"
                />
              </a>
            )
            : (
              <img
                class="music-artwork"
                src={song.albumArt}
                alt={`${song.title} album artwork`}
                width="64"
                height="64"
              />
            )
        )}
        <div class="music-details">
          <div class="music-label-row">
            <p class="music-label">
              {label} on{" "}
              <a
                href="https://rocksky.app/profile/tsiry-sandratraina.com"
                target="_blank"
                rel="noopener noreferrer"
              >
                Rocksky ↗
              </a>
            </p>
            {canStreamFromDevice(song.deviceName) && liveAvailable &&
              song.audioFormat && (
              <p
                class="music-format"
                title="Source audio format"
                aria-label={`Source audio format: ${song.audioFormat}`}
              >
                {song.audioFormat}
              </p>
            )}
          </div>
          {song.songUri
            ? (
              <a
                class="music-title"
                href={song.songUri.replace("app.rocksky.", "")}
                target="_blank"
                rel="noopener noreferrer"
              >
                {song.title}
              </a>
            )
            : <p class="music-title">{song.title}</p>}
          {song.artistUri
            ? (
              <a
                class="music-artist"
                href={song.artistUri.replace("app.rocksky.", "")}
                target="_blank"
                rel="noopener noreferrer"
              >
                {song.artist}
              </a>
            )
            : <p class="music-artist">{song.artist}</p>}
        </div>
      </div>
      {isPlaying && (
        <div class="music-progress">
          <span class="music-time">{formatTime(elapsed)}</span>
          {song.waveform
            ? <Waveform samples={song.waveform} progress={progress} />
            : <Progressbar progress={Math.floor(progress)} />}
          <span class="music-time">{formatTime(song.duration || 0)}</span>
        </div>
      )}
    </AsciiFrame>
  );
}

export default NowPlaying;
