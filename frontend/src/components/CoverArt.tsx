import { useEffect, useState } from "react";
import { trackCoverUrl } from "../api/client";

interface CoverArtProps {
  trackId: string;
  title: string;
  hasCover?: boolean;
  coverVersion?: number | null;
  className?: string;
  textClassName?: string;
}

export function getTrackInitials(title: string): string {
  const cleaned = title
    .replace(/[([][^)\]]*[)\]]/g, " ")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return title.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "WC";
}

export function CoverArt({
  trackId,
  title,
  hasCover,
  coverVersion,
  className = "h-10 w-10 rounded-md",
  textClassName = "text-xs",
}: CoverArtProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [trackId, hasCover, coverVersion]);

  const initials = getTrackInitials(title);

  if (hasCover && !imgFailed) {
    return (
      <img
        src={trackCoverUrl(trackId, coverVersion)}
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
