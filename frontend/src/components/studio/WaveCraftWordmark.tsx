interface WaveCraftWordmarkProps {
  accentColor?: string;
  className?: string;
}

/**
 * Brushed-silver WAVECRAFT wordmark with accent-synced SVG triangles
 * inside both A letters:
 * - A1 (WAVE):  left 20.41%, top 41.01%, 4.75% x 50.00%
 * - A2 (CRAFT): left 72.27%, top 35.39%, 4.69% x 55.62%
 */
export function WaveCraftWordmark({
  accentColor = "#10B981",
  className = "h-[17px]",
}: WaveCraftWordmarkProps) {
  const triStyle = { fill: accentColor, transition: "fill 250ms ease" } as const;

  return (
    <span
      role="img"
      aria-label="WaveCraft"
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{ aspectRatio: "1832 / 178" }}
    >
      <img
        src="/brand/wavecraft-wordmark.png"
        alt=""
        draggable={false}
        className="block size-full object-contain"
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="pointer-events-none absolute"
        style={{
          left: "20.41%",
          top: "41.01%",
          width: "4.75%",
          height: "50.00%",
        }}
      >
        <path
          d="M 46 8 Q 50 2 54 8 L 95 90 Q 98 96 91 96 L 9 96 Q 2 96 5 90 Z"
          className="motion-reduce:transition-none"
          style={triStyle}
        />
      </svg>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="pointer-events-none absolute"
        style={{
          left: "72.27%",
          top: "35.39%",
          width: "4.69%",
          height: "55.62%",
        }}
      >
        <path
          d="M 46 8 Q 50 2 54 8 L 95 90 Q 98 96 91 96 L 9 96 Q 2 96 5 90 Z"
          className="motion-reduce:transition-none"
          style={triStyle}
        />
      </svg>
    </span>
  );
}
