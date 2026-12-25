interface WaveCraftLogoProps {
  accentColor?: string;
  className?: string;
}

/**
 * Brushed-silver WC ribbon with an accent-synced rounded SVG play triangle
 * aligned dead-center inside the C (`left: 69.71%, top: 40.31%, 12.93% x 21.54%`).
 */
export function WaveCraftLogo({
  accentColor = "#10B981",
  className = "h-6",
}: WaveCraftLogoProps) {
  return (
    <span
      className={`relative inline-block shrink-0 select-none ${className}`}
      style={{ aspectRatio: "1423 / 975" }}
    >
      <img
        src="/brand/wavecraft-ribbon.png"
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
          left: "69.71%",
          top: "40.31%",
          width: "12.93%",
          height: "21.54%",
        }}
      >
        <path
          d="M 14 7 Q 6 2 6 12 L 6 88 Q 6 98 14 93 L 90 55 Q 98 50 90 45 Z"
          fill={accentColor}
          className="motion-reduce:transition-none"
          style={{ transition: "fill 250ms ease" }}
        />
      </svg>
    </span>
  );
}
