import { useEffect, useState } from "react";
import { trackCoverUrl } from "../api/client";

interface CoverArtProps {
  trackId: string;
  title: string;
  hasCover?: boolean;
  className?: string;
  textClassName?: string;
}

export function CoverArt({
  trackId,
  title,
  hasCover,
  className = "h-10 w-10 rounded-md",
  textClassName = "text-xs",
}: CoverArtProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [trackId, hasCover]);

  const initials =
    title
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "WC";

  if (hasCover && !imgFailed) {
    return (
      <img
        src={trackCoverUrl(trackId)}
        alt={`${title} cover`}
        onError={() => setImgFailed(true)}
        className={`${className} object-cover border border-white/10 shrink-0 bg-zinc-900`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${className} shrink-0 flex items-center justify-center border border-white/10 bg-gradient-to-br from-emerald-950/80 via-zinc-900 to-zinc-950 font-mono font-semibold text-emerald-300/90 select-none ${textClassName}`}
    >
      {initials}
    </div>
  );
}
