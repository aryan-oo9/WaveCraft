import type { VinylMood } from "./VinylDock";

export const MOOD_ACCENT: Record<VinylMood, string> = {
  original: "#10B981",
  slowed: "#6366F1",
  lofi: "#F59E0B",
  energy: "#F43F5E",
  spatial: "#06B6D4",
  custom: "#8B5CF6",
};

export interface PresetVisualMeta {
  imageUrl: string;
  accentColor: string;
}

export const PRESET_ACCENT_MAP: Record<string, string> = {
  "Club / DJ Edit": "#10B981",
  "Gentle Headphone Reverb": "#06B6D4",
  "Gentle Reverb": "#06B6D4",
  "Gym / Bass Boost": "#FF4D6D",
  "In Another Room": "#38BDF8",
  "Instrumental Only": "#8B5CF6",
  "Late Night Drive": "#F59E0B",
  "Lo-Fi Chill": "#C08457",
  Nightcore: "#F472B6",
  "Old Radio": "#D4AF37",
  "Phonk / Drift": "#DC2626",
  "Sad / Heartbreak": "#6366F1",
  "Slowed + Reverb": "#A78BFA",
  "Speed Up": "#FB923C",
  Underwater: "#2DD4BF",
  "Vocal Focus": "#A3E635",
};

export const PRESET_IMAGE_MAP: Record<string, string> = {
  "Club / DJ Edit": "/presets/club-dj-edit.webp",
  "Gentle Headphone Reverb": "/presets/gentle-headphone-reverb.webp",
  "Gentle Reverb": "/presets/gentle-headphone-reverb.webp",
  "Gym / Bass Boost": "/presets/gym-bass-boost.webp",
  "In Another Room": "/presets/in-another-room.webp",
  "Instrumental Only": "/presets/instrumental-only.webp",
  "Late Night Drive": "/presets/late-night-drive.webp",
  "Lo-Fi Chill": "/presets/lofi-chill.webp",
  Nightcore: "/presets/nightcore.webp",
  "Old Radio": "/presets/old-radio.webp",
  "Phonk / Drift": "/presets/phonk-drift.webp",
  "Sad / Heartbreak": "/presets/sad-heartbreak.webp",
  "Slowed + Reverb": "/presets/slowed-reverb.webp",
  "Speed Up": "/presets/speed-up.webp",
  Underwater: "/presets/underwater.webp",
  "Vocal Focus": "/presets/vocal-focus.webp",
};

export const PRESET_DESCRIPTION_MAP: Record<string, string> = {
  "Club / DJ Edit":
    "Built for the floor — punchy kicks, clean transitions, and rhythmic energy that swells into every drop.",
  "Gentle Headphone Reverb":
    "A soft cushion of air around the mix, adding subtle warmth and depth without washing out the clarity.",
  "Gentle Reverb":
    "A soft cushion of air around the mix, adding subtle warmth and depth without washing out the clarity.",
  "Gym / Bass Boost":
    "Hits harder in the chest with tighter, heavier low-end drive made for workouts and loud speakers.",
  "In Another Room":
    "Softened highs and warm low rumble that sounds like your favorite track drifting in from down the hall.",
  "Instrumental Only":
    "Strips away the vocals to leave a crisp, open backing track ready for covers, focus, or late-night loops.",
  "Late Night Drive":
    "Wide, atmospheric, and unhurried — smooth stereo depth tailored for empty highways and city lights.",
  "Lo-Fi Chill":
    "Rolled-off warmth, cozy grain, and relaxed pacing that turns any track into a rainy-window study vibe.",
  Nightcore:
    "Bright, breathless, and full of spark — pitched-up adrenaline built for high-energy gaming and rush edits.",
  "Old Radio":
    "Nostalgic narrow-band warmth with vintage mid-range character that feels pulled straight from an AM dial.",
  "Phonk / Drift":
    "Raw, aggressive grit with boosted sub-pressure and hard-hitting punch made for midnight speed.",
  "Sad / Heartbreak":
    "Stripped back and intimate, soaking the track in quiet space and heavy, lingering melancholy.",
  "Slowed + Reverb":
    "Stretched out and floating in deep shimmer — dreamy, echoing ambience made for headphones after dark.",
  "Speed Up":
    "An instant upbeat lift that keeps vocals crisp and lively while pushing the groove into feel-good territory.",
  Underwater:
    "Submerged, velvety depth with muted highs and liquid echo that feels like listening beneath the surface.",
  "Vocal Focus":
    "Pulls the singer right up front with crisp presence, tucking the heavy instrumentation cleanly behind them.",
};

const SLUG_TO_CANONICAL: Record<string, string> = {
  club_dj: "Club / DJ Edit",
  club_dj_edit: "Club / DJ Edit",
  ambient_chill: "Gentle Reverb",
  gentle_headphone_reverb: "Gentle Reverb",
  gentle_reverb: "Gentle Reverb",
  gym_bass: "Gym / Bass Boost",
  gym_bass_boost: "Gym / Bass Boost",
  another_room: "In Another Room",
  in_another_room: "In Another Room",
  instrumental: "Instrumental Only",
  instrumental_only: "Instrumental Only",
  late_night_drive: "Late Night Drive",
  lofi: "Lo-Fi Chill",
  lofi_chill: "Lo-Fi Chill",
  lo_fi_chill: "Lo-Fi Chill",
  nightcore: "Nightcore",
  old_radio: "Old Radio",
  phonk_drift: "Phonk / Drift",
  sad_heartbreak: "Sad / Heartbreak",
  slowed_reverb: "Slowed + Reverb",
  speed_up: "Speed Up",
  underwater: "Underwater",
  vocal_focus: "Vocal Focus",
};

function normalizeKey(raw?: string | null): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function resolvePresetVisual(
  input?:
    | string
    | {
        name?: string | null;
        style?: string | null;
        presetLabel?: string | null;
      }
    | null,
): PresetVisualMeta | null {
  if (!input) return null;
  const candidates =
    typeof input === "string"
      ? [input]
      : [input.style, input.presetLabel, input.name];

  for (const raw of candidates) {
    if (!raw) continue;
    if (PRESET_IMAGE_MAP[raw] && PRESET_ACCENT_MAP[raw]) {
      return {
        imageUrl: PRESET_IMAGE_MAP[raw],
        accentColor: PRESET_ACCENT_MAP[raw],
      };
    }
    const key = normalizeKey(raw);
    if (!key || key === "custom" || key === "custom_remix" || key === "original") {
      continue;
    }
    const canonical = SLUG_TO_CANONICAL[key];
    if (canonical) {
      return {
        imageUrl: PRESET_IMAGE_MAP[canonical],
        accentColor: PRESET_ACCENT_MAP[canonical],
      };
    }
  }
  return null;
}

export function resolveActiveAccentColor(
  effectiveMode: "original" | "remix",
  activeRemix?: {
    mode?: string;
    prompt_text?: string | null;
    intent?: { style?: string | null } | null;
  } | null,
  fallbackMood: VinylMood = "original",
): string {
  if (effectiveMode === "original" || !activeRemix) {
    return "#10B981";
  }
  const visual = resolvePresetVisual({
    style: activeRemix.intent?.style,
    name: activeRemix.prompt_text,
  });
  if (visual) {
    return visual.accentColor;
  }
  return MOOD_ACCENT[fallbackMood] ?? "#8B5CF6";
}
