import { useId } from "react";
import type { CSSProperties } from "react";

interface FrostedGlassLayerProps {
  accentColor: string;
  radiusClass?: string;
  borderClass?: string;
  sheenClassName?: string;
  sheenStyle?: CSSProperties;
}

/**
 * Shared FloatingTransportDock frosted-glass surface:
 * backdrop blur/saturate, top-edge accent light, diagonal sheen,
 * sandblasted SVG grain, and dual bevel rim.
 */
export function FrostedGlassLayer({
  accentColor,
  radiusClass = "rounded-full",
  borderClass = "border border-white/[0.14]",
  sheenClassName = "",
  sheenStyle,
}: FrostedGlassLayerProps) {
  const grainId = `wc-glass-grain-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden bg-[#0d1118]/60 backdrop-blur-2xl backdrop-saturate-150 ${radiusClass}`}
    >
      {/* Mood light along the top edge */}
      <div
        className="absolute inset-x-0 top-0 h-10 opacity-[0.16] transition-[background-color] duration-500 [mask-image:linear-gradient(to_bottom,black,transparent)] motion-reduce:transition-none"
        style={{ backgroundColor: accentColor }}
      />

      {/* Diagonal frosted sheen */}
      <div
        className={`absolute inset-y-0 -inset-x-1/4 bg-[linear-gradient(112deg,transparent_30%,rgba(255,255,255,0.07)_45%,rgba(255,255,255,0.015)_52%,transparent_66%)] ${sheenClassName}`}
        style={sheenStyle}
      />

      {/* Sandblasted grain */}
      <svg className="absolute inset-0 size-full">
        <filter
          id={grainId}
          x="0"
          y="0"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.75"
            numOctaves="3"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncR type="linear" slope="2.4" intercept="-0.7" />
            <feFuncG type="linear" slope="2.4" intercept="-0.7" />
            <feFuncB type="linear" slope="2.4" intercept="-0.7" />
            <feFuncA type="linear" slope="0" intercept="1" />
          </feComponentTransfer>
        </filter>
        <rect
          width="100%"
          height="100%"
          filter={`url(#${grainId})`}
          className="opacity-[0.13] mix-blend-overlay"
        />
        <rect
          width="100%"
          height="100%"
          filter={`url(#${grainId})`}
          className="opacity-[0.025]"
        />
      </svg>

      {/* Dual bevel rim */}
      <div
        className={`absolute inset-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-1px_0_rgba(0,0,0,0.45)] ${borderClass} ${radiusClass}`}
      />
    </div>
  );
}

export function activeGlassPillStyle(accentColor: string): CSSProperties {
  return {
    background: `linear-gradient(180deg, color-mix(in srgb, ${accentColor} 28%, rgba(255,255,255,0.10)) 0%, color-mix(in srgb, ${accentColor} 14%, rgba(13,17,24,0.65)) 100%)`,
    boxShadow: `inset 0 1px 0 rgba(255,255,255,0.24), 0 0 16px color-mix(in srgb, ${accentColor} 22%, transparent)`,
  };
}
