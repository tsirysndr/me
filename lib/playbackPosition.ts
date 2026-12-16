import type { NowPlayingSnapshot } from "./nowPlayingFeed.ts";
import type { StreamClock } from "./trackLabel.ts";
import { canStreamFromDevice } from "./liveAudio.ts";

export class PlaybackPosition {
  private snapshot: NowPlayingSnapshot | undefined;
  private receivedAt = 0;
  private mediaStart: number | undefined;
  private lastPosition = 0;
  private lastSample: number | undefined;

  observe(
    snapshot: NowPlayingSnapshot,
    clock: StreamClock | null,
    now: number,
  ) {
    const previous = this.snapshot;
    const track = snapshot.track;
    if (
      previous?.source !== snapshot.source ||
      previous?.track?.device_name !== track?.device_name ||
      previous?.track?.song_uri !== track?.song_uri ||
      previous?.track?.title !== track?.title ||
      previous?.track?.artist !== track?.artist
    ) {
      this.mediaStart = undefined;
      this.lastSample = undefined;
      this.lastPosition = 0;
    }
    this.snapshot = snapshot;
    this.receivedAt = now;
    if (clock && track?.is_playing && canStreamFromDevice(track.device_name)) {
      // SSE describes the source at the live edge. Locate track zero on
      // the media timeline, retaining that mapping while the audio stalls.
      if (
        clock.positionMs !== this.lastSample || this.mediaStart === undefined
      ) {
        this.mediaStart = clock.positionMs + clock.latencyMs - track.elapsed;
      }
      this.lastSample = clock.positionMs;
    }
    return this.read(clock, now);
  }

  read(clock: StreamClock | null, now: number) {
    const track = this.snapshot?.track;
    if (!track) return 0;
    let elapsed = track.elapsed +
      (track.is_playing ? now - this.receivedAt : 0);
    if (track.is_playing && canStreamFromDevice(track.device_name)) {
      if (clock) {
        this.mediaStart ??= clock.positionMs + clock.latencyMs - elapsed;
        elapsed = clock.positionMs - this.mediaStart;
      } else if (this.mediaStart !== undefined) {
        elapsed = this.lastPosition;
      }
    }
    this.lastPosition = Math.max(
      0,
      Math.min(track.length || Infinity, elapsed),
    );
    return this.lastPosition;
  }
}
