import { useId, useMemo } from "preact/hooks";

export function Waveform(
  { samples, progress }: { samples: number[]; progress: number },
) {
  const gradient = useId();
  const path = useMemo(() => {
    const bars = [];
    // Pool neighboring RMS levels so the gaps stay legible on narrow screens.
    for (let i = 0; i < samples.length; i += 4) {
      const peak = Math.max(...samples.slice(i, i + 4));
      const height = Math.max(1, Math.sqrt(peak / 255) * 20);
      bars.push(`M${i + 0.5} ${21 - height}h3v${height * 1.35}h-3Z`);
    }
    return bars.join(" ");
  }, [samples]);
  return (
    <svg
      class="music-waveform"
      viewBox={`0 0 ${samples.length} 30`}
      preserveAspectRatio="none"
      role="progressbar"
      aria-label="Track progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
    >
      <defs>
        <linearGradient
          id={gradient}
          gradientUnits="userSpaceOnUse"
          x2={samples.length}
        >
          <stop offset={`${progress}%`} stop-color="var(--text)" />
          <stop
            offset={`${progress}%`}
            stop-color="var(--muted)"
            stop-opacity="0.55"
          />
        </linearGradient>
      </defs>
      <path d={path} fill={`url(#${gradient})`} />
    </svg>
  );
}
