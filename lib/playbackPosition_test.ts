import { assertEquals } from "$std/assert/mod.ts";
import { PlaybackPosition } from "./playbackPosition.ts";
import { publicPlayerTrack } from "./preferredPlayer.ts";

const snapshot = (
  elapsed: number,
  title = "Song",
  device = "Orange Pi Zero 3W",
) => ({
  source: "rocksky" as const,
  track: publicPlayerTrack(
    { title, elapsed, length: 120000, is_playing: true },
    device,
  ),
});
const clock = (positionMs: number, latencyMs = 6000) => ({
  positionMs,
  latencyMs,
});

Deno.test("progress follows buffered audio through stalls, snapshots and catch-up", () => {
  const progress = new PlaybackPosition();
  assertEquals(progress.observe(snapshot(30000), clock(100000), 0), 24000);
  assertEquals(progress.read(clock(101000), 2000), 25000);
  assertEquals(progress.observe(snapshot(33000), null, 3000), 25000);
  assertEquals(progress.read(null, 5000), 25000);
  assertEquals(
    progress.observe(snapshot(35000), clock(101000, 10000), 5000),
    25000,
  );
  assertEquals(progress.read(clock(104000), 6000), 28000);
  assertEquals(
    progress.observe(snapshot(1000, "Next"), clock(105000), 7000),
    0,
  );
});
Deno.test("audio joining mid-track and switching to another device use their respective clocks", () => {
  const progress = new PlaybackPosition();
  assertEquals(progress.observe(snapshot(30000), null, 0), 30000);
  assertEquals(progress.read(clock(10000), 2000), 26000);
  assertEquals(
    progress.observe(
      snapshot(15000, "Song", "Other device"),
      clock(10000),
      3000,
    ),
    15000,
  );
  assertEquals(progress.read(null, 4500), 16500);
});
