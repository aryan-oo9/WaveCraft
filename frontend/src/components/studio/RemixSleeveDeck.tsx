import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { FrostedGlassLayer } from "./FrostedGlassSurface";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export interface RemixRecipeMetric {
  label: string; // e.g. "Tempo", "Reverb", "Delay", "LPF"
  value: string; // e.g. "0.82×", "25%", "625 ms", "10045 Hz"
}

export interface RemixSleeveItem {
  id: string;
  name: string;
  /** Fallback display title. */
  presetLabel?: string;
  mood: VinylMood;
  accentColor?: string;
  status: "queued" | "running" | "completed" | "failed";
  tempoRatio?: number | null;
  summaryTag?: string;
  artworkUrl?: string | null;
  metrics: RemixRecipeMetric[];
  rationale?: string[];
  /** True if currently loaded into the A/B player. */
  isLoaded?: boolean;
}

export interface RemixSleeveDeckProps {
  remixes: RemixSleeveItem[];
  /** Sleeve to bring to the front. Browsing afterwards is handled internally. */
  activeRemixId: string | null;
  onCreateFirst?: () => void;
  onLoadRemix: (remixId: string) => void;
  onDownloadRemix: (remixId: string) => void;
  onExportRecipe?: (remixId: string) => void;
  onRenameRemix?: (remixId: string, nextName: string) => Promise<void> | void;
  onDeleteRemix: (remixId: string) => void;
  className?: string;
}

const MOODS: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" }, // emerald
  slowed: { accent: "#6366f1", deep: "#312e81" }, // indigo
  lofi: { accent: "#f59e0b", deep: "#78350f" }, // amber
  energy: { accent: "#f43f5e", deep: "#881337" }, // rose
  spatial: { accent: "#06b6d4", deep: "#164e63" }, // cyan
  custom: { accent: "#8b5cf6", deep: "#4c1d95" }, // violet
};

const SLEEVE_W = 148; // front face width, px (~3:4 vertical rectangle)
const SLEEVE_H = 196; // front face height, px
const BACK_SCALE = 1.16; // gentle scale on flip so 3:4 liner notes fit cleanly inside stage
const DECK = "var(--wc-deck-accent)";
const mix = (color: string, amount: number) => `color-mix(in srgb, ${color} ${amount}%, transparent)`;

/** Position of a sleeve by distance from the front: [resting, fanned]. */
const FAN = [
  { x: [0, 0], y: [0, -6], angle: [0, 0], scale: [1, 1.02], opacity: [1, 1], dim: 0 },
  { x: [52, 68], y: [6, 2], angle: [10, 16], scale: [0.86, 0.86], opacity: [1, 1], dim: 0.38 },
  { x: [74, 96], y: [14, 10], angle: [13, 21], scale: [0.72, 0.74], opacity: [0.35, 0.75], dim: 0.55 },
  { x: [80, 100], y: [18, 14], angle: [14, 22], scale: [0.66, 0.66], opacity: [0, 0], dim: 0.6 },
];

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
@property --wc-deck-accent { syntax: "<color>"; inherits: true; initial-value: #10b981; }
.wc-deck { transition: --wc-deck-accent 600ms; }
.wc-deck-sleeve { transition: transform 320ms cubic-bezier(.22,1,.36,1), opacity 320ms cubic-bezier(.22,1,.36,1); }
.wc-deck-fade { transition: opacity 320ms, border-color 320ms, box-shadow 320ms; }
.wc-deck-ui { transition: opacity 180ms, scale 180ms, translate 180ms, rotate 260ms, color 180ms, background-color 180ms, border-color 180ms; }
.wc-deck-notes { transition: grid-template-rows 260ms cubic-bezier(.22,1,.36,1), opacity 180ms; }
.wc-deck-flip { transform-style: preserve-3d; transition: transform 520ms cubic-bezier(.22,1,.36,1); }
.wc-deck-flip[data-flipped="true"] { transform: rotateY(180deg) scale(${BACK_SCALE}); }
.wc-deck-face { backface-visibility: hidden; -webkit-backface-visibility: hidden; }
.wc-deck-back { transform: rotateY(180deg) scale(${1 / BACK_SCALE}); }
@keyframes wc-pop-in { from { opacity: 0; transform: translateY(4px) scale(0.96); } to { opacity: 1; transform: translateY(0) scale(1); } }
.wc-pop-in { animation: wc-pop-in 150ms cubic-bezier(.22,1,.36,1) both; }
@keyframes wc-deck-in { from { opacity: 0; } }
@keyframes wc-deck-out { to { opacity: 0; translate: 0 14px; scale: .92; } }
@keyframes wc-deck-shimmer { from { background-position: 180% 0; } to { background-position: -80% 0; } }
.wc-deck-in { animation: wc-deck-in 260ms ease-out; }
.wc-deck-out { animation: wc-deck-out 240ms ease-in forwards; }
.wc-deck-shimmer { background-image: linear-gradient(100deg, transparent 35%, rgba(255,255,255,.35) 50%, transparent 65%); background-size: 220% 100%; animation: wc-deck-shimmer 1.6s linear infinite; }
@media (prefers-reduced-motion: reduce) {
  .wc-deck, .wc-deck-sleeve, .wc-deck-fade, .wc-deck-ui, .wc-deck-notes { transition: none !important; }
  .wc-deck-in, .wc-deck-shimmer { animation: none; }
  .wc-deck-out { animation-duration: 1ms; }
  /* No 3D: the two faces simply crossfade. */
  .wc-deck-flip, .wc-deck-flip[data-flipped="true"] { transform: none; transform-style: flat; transition: none; }
  .wc-deck-face { transition: opacity 150ms; }
  .wc-deck-back { transform: none; opacity: 0; }
  .wc-deck-flip[data-flipped="true"] .wc-deck-back { opacity: 1; }
  .wc-deck-flip[data-flipped="true"] .wc-deck-front { opacity: 0; }
}
`;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-white/70";
const PRESS = `wc-deck-ui cursor-pointer enabled:active:scale-95 disabled:cursor-default disabled:opacity-35 ${FOCUS}`;

const ICONS = {
  stack: "m12 3 9 5-9 5-9-5 9-5ZM3 12.5l9 5 9-5M3 17l9 5 9-5",
  plus: "M12 5v14M5 12h14",
  play: "M8 5v14l11-7z",
  load: "M4 7h13m-4-4 4 4-4 4M20 17H7m4 4-4-4 4-4",
  check: "m5 12.5 4.5 4.5L19 7.5",
  download: "M12 4v11m-5-4 5 5 5-5M5 20h14",
  code: "m8 7-5 5 5 5m8-10 5 5-5 5M14 5l-4 14",
  trash: "M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5",
  left: "m15 6-6 6 6 6",
  right: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M18 6 6 18",
};

const titleOf = (item: RemixSleeveItem) => item.presetLabel || item.name;

export default function RemixSleeveDeck({
  remixes,
  activeRemixId,
  onCreateFirst,
  onLoadRemix,
  onDownloadRemix,
  onExportRecipe,
  onRenameRemix,
  onDeleteRemix,
  className = "",
}: RemixSleeveDeckProps) {
  const count = remixes.length;

  /* Which sleeve is in front: browsing is local, `activeRemixId` overrides it. */
  const [frontId, setFrontId] = useState(activeRemixId);
  const [seenActive, setSeenActive] = useState(activeRemixId);
  const [lastIndex, setLastIndex] = useState(0);
  if (seenActive !== activeRemixId) {
    setSeenActive(activeRemixId);
    setFrontId(activeRemixId);
  }
  const found = remixes.findIndex((item) => item.id === frontId);
  // If the front sleeve was deleted, its neighbour takes its place.
  const index = found >= 0 ? found : Math.max(0, Math.min(lastIndex, count - 1));
  const front = remixes[index] as RemixSleeveItem | undefined;
  if (found >= 0 && lastIndex !== found) setLastIndex(found);
  if (front && frontId !== front.id) setFrontId(front.id);

  const [flippedId, setFlippedId] = useState<string | null>(null);
  // Changing sleeves always returns to the front face.
  if (flippedId !== null && flippedId !== front?.id) setFlippedId(null);
  const flipped = front !== undefined && flippedId === front.id;

  const [fanned, setFanned] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [menuState, setMenuState] = useState<{
    remix: RemixSleeveItem;
    step: "menu" | "rename" | "confirm";
    rect: { top: number; bottom: number; left: number; right: number };
  } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  /* Removed sleeves stay just long enough to fade out. */
  const [previous, setPrevious] = useState({ remixes, index });
  const [leaving, setLeaving] = useState<RemixSleeveItem[]>([]);
  if (previous.remixes !== remixes) {
    const gone = previous.remixes[previous.index];
    setPrevious({ remixes, index });
    if (gone && !remixes.some((item) => item.id === gone.id)) setLeaving([gone]);
  } else if (previous.index !== index) {
    setPrevious({ remixes, index });
  }

  const stageRef = useRef<HTMLDivElement>(null);
  const recipeRef = useRef<HTMLButtonElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuState) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (savingRename) return;
      const target = event.target as HTMLElement | null;
      if (portalRef.current?.contains(target)) return;
      if (target?.closest("[data-remix-menu-trigger='true']")) return;
      setMenuState(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !savingRename) {
        event.preventDefault();
        setMenuState(null);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuState, savingRename]);

  useEffect(() => {
    if (menuState?.step === "rename") {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [menuState?.step]);

  const openRemixMenu = (remix: RemixSleeveItem, buttonEl: HTMLButtonElement) => {
    const r = buttonEl.getBoundingClientRect();
    setRenameDraft(titleOf(remix));
    setMenuState((prev) =>
      prev && prev.remix.id === remix.id
        ? null
        : {
            remix,
            step: "menu",
            rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
          },
    );
  };

  const submitRename = async () => {
    if (!menuState || !onRenameRemix || savingRename) return;
    const clean = renameDraft.trim();
    if (!clean) return;
    setSavingRename(true);
    try {
      await onRenameRemix(menuState.remix.id, clean);
      setMenuState(null);
    } finally {
      setSavingRename(false);
    }
  };

  const show = (next: number) => {
    if (count) setFrontId(remixes[(next + count) % count].id);
  };
  const ready = front?.status === "completed";
  const toggleFlip = () => front && setFlippedId(flipped ? null : front.id);
  const closeRecipe = () => {
    setFlippedId(null);
    recipeRef.current?.focus({ preventScroll: true });
  };

  const handleKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !front) return;
    if (event.key === "ArrowLeft") show(index - 1);
    else if (event.key === "ArrowRight") show(index + 1);
    else if (event.key === "r" || event.key === "R") toggleFlip();
    else if (event.key === "Escape" && flipped) closeRecipe();
    // Enter loads only from the deck itself, so buttons keep their own behaviour.
    else if (event.key === "Enter" && event.target === stageRef.current && ready) onLoadRemix(front.id);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  /** Shortest way round the deck, so sleeves sit on both sides of the front one. */
  const offsetOf = (i: number) => {
    let offset = (i - index + count) % count;
    if (offset > count / 2) offset -= count;
    return offset;
  };

  const accent = front?.accentColor ?? MOODS[front?.mood ?? "original"].accent;

  return (
    <section
      aria-label="Your Remix Collection"
      onKeyDown={handleKey}
      className={`wc-deck relative flex h-full min-h-0 w-full flex-col overflow-hidden border-l bg-[#08090c] p-4 text-white ${className}`}
      style={{ "--wc-deck-accent": accent, borderLeftColor: mix(accent, 28) } as CSSProperties}
    >
      <style href="wavecraft-remix-deck" precedence="default">
        {CSS}
      </style>

      <header className="flex shrink-0 items-center gap-2.5">
        <Icon d={ICONS.stack} className="size-4 text-white/70" />
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">Your Remix Collection</h2>
        <span className="text-[11px] whitespace-nowrap text-white/50 tabular-nums">
          {count} {count === 1 ? "edition" : "editions"}
        </span>
      </header>

      {!front ? (
        <EmptyState onCreateFirst={onCreateFirst} />
      ) : (
        <div className="wc-deck-in flex min-h-0 flex-1 flex-col">
          {/* Deck */}
          <div
            ref={stageRef}
            tabIndex={0}
            role="group"
            aria-roledescription="carousel"
            aria-label={`${titleOf(front)}, ${index + 1} of ${count}. Arrow keys browse, Enter loads, R shows the recipe.`}
            onPointerEnter={(event) => event.pointerType !== "touch" && setFanned(true)}
            onPointerLeave={() => setFanned(false)}
            className="relative mt-2 h-[228px] shrink-0 rounded-2xl outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            {/* Ambient aura and wave */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-6 inset-y-8 rounded-full opacity-30 blur-3xl"
              style={{ backgroundColor: DECK }}
            />
            <svg aria-hidden viewBox="0 0 320 80" preserveAspectRatio="none" className="pointer-events-none absolute -inset-x-4 top-1/2 h-20 w-[calc(100%+2rem)] -translate-y-1/2 opacity-40" fill="none">
              <path d="M0 55C50 55 60 18 110 30s70 34 115 14 60-24 95-18" style={{ stroke: DECK }} strokeWidth="1.5" />
              <path d="M0 62C60 58 80 34 130 42s80 20 120 2 50-14 70-12" style={{ stroke: DECK }} strokeOpacity=".45" />
            </svg>

            {remixes.map((item, i) => {
              const offset = offsetOf(i);
              if (Math.abs(offset) > 3) return null;
              return (
                <Sleeve
                  key={item.id}
                  item={item}
                  offset={offset}
                  fanned={fanned && !flipped}
                  flipped={flipped && offset === 0}
                  hidden={flipped && offset !== 0}
                  onSelect={() => {
                    stageRef.current?.focus({ preventScroll: true });
                    setFrontId(item.id);
                  }}
                  onLoad={() => onLoadRemix(item.id)}
                  back={
                    <LinerNotes
                      item={item}
                      onClose={closeRecipe}
                      onExport={onExportRecipe ? () => onExportRecipe(item.id) : undefined}
                    />
                  }
                />
              );
            })}

            {leaving.map((item) => (
              <div
                key={`gone-${item.id}`}
                aria-hidden
                onAnimationEnd={() => setLeaving([])}
                className="wc-deck-out pointer-events-none absolute top-1/2 left-1/2 z-40 overflow-hidden rounded-[22px]"
                style={{
                  width: SLEEVE_W,
                  height: SLEEVE_H,
                  marginLeft: -SLEEVE_W / 2,
                  marginTop: -SLEEVE_H / 2,
                }}
              >
                <Artwork item={item} />
              </div>
            ))}

            {count > 1 &&
              ([-1, 1] as const).map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => show(index + step)}
                  aria-label={step < 0 ? "Previous remix" : "Next remix"}
                  className={`absolute top-1/2 z-50 grid size-8 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-[#0b0e14]/85 text-white/75 hover:bg-white/10 hover:text-white ${step < 0 ? "left-0" : "right-0"} ${PRESS}`}
                >
                  <Icon d={step < 0 ? ICONS.left : ICONS.right} className="size-4" />
                </button>
              ))}
          </div>

          <p className="sr-only" aria-live="polite">
            {titleOf(front)}, {index + 1} of {count}
          </p>

          {count > 1 && (
            <div className="flex h-4 items-center justify-center gap-1">
              {count <= 10 ? (
                remixes.map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => show(i)}
                    aria-label={`Show ${titleOf(item)}`}
                    aria-current={i === index}
                    className={`grid h-4 w-3.5 cursor-pointer place-items-center rounded-full ${FOCUS}`}
                  >
                    <span
                      className={`wc-deck-ui size-1.5 rounded-full ${i === index ? "scale-125" : "bg-white/25"}`}
                      style={i === index ? { backgroundColor: DECK } : undefined}
                    />
                  </button>
                ))
              ) : (
                <span className="font-mono text-[10px] text-white/45 tabular-nums">
                  {index + 1} / {count}
                </span>
              )}
            </div>
          )}

          {/* Action bar */}
          <div className="mt-2 flex shrink-0 items-stretch gap-1.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => onLoadRemix(front.id)}
              disabled={!ready}
              aria-pressed={front.isLoaded ?? false}
              className={`relative flex h-8 min-w-0 flex-auto items-center justify-center gap-1 overflow-hidden rounded-lg px-2.5 text-[11.5px] font-medium whitespace-nowrap text-zinc-100 transition duration-150 hover:brightness-115 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`}
              style={
                front.isLoaded
                  ? { boxShadow: `0 0 12px ${mix(DECK, 35)}` }
                  : undefined
              }
            >
              <FrostedGlassLayer accentColor={accent} radiusClass="rounded-lg" />
              <span className="relative z-10 inline-flex items-center gap-1">
                <Icon d={front.isLoaded ? ICONS.check : ICONS.load} className="size-3 shrink-0" />
                {front.isLoaded ? "Loaded A/B" : "Load A/B"}
              </span>
            </button>
            <ActionButton onClick={() => onDownloadRemix(front.id)} disabled={!ready} icon={ICONS.download}>
              Download
            </ActionButton>
            <ActionButton buttonRef={recipeRef} onClick={toggleFlip} icon={ICONS.code} active={flipped} aria-pressed={flipped}>
              Recipe
            </ActionButton>
            <button
              type="button"
              data-remix-menu-trigger="true"
              onClick={(e) => {
                e.stopPropagation();
                openRemixMenu(front, e.currentTarget);
              }}
              aria-label={`More actions for ${titleOf(front)}`}
              aria-expanded={menuState?.remix.id === front.id}
              className={`grid w-8 shrink-0 place-items-center rounded-xl border border-white/10 text-white/60 hover:border-white/25 hover:bg-white/[0.08] hover:text-white ${PRESS}`}
            >
              <svg viewBox="0 0 16 16" className="size-3.5 fill-current" aria-hidden="true">
                <circle cx="8" cy="3.2" r="1.25" />
                <circle cx="8" cy="8" r="1.25" />
                <circle cx="8" cy="12.8" r="1.25" />
              </svg>
            </button>
          </div>

          <div key={front.id} className="wc-deck-in flex min-h-0 flex-1 flex-col">
            {/* Summary pills */}
            <ul aria-label="Recipe summary" className="mt-2.5 flex shrink-0 flex-wrap justify-center gap-1.5">
              {front.metrics.map((metric) => (
                <li key={metric.label} className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] whitespace-nowrap text-white/50">
                  {metric.label} <span className="font-mono text-white/90 tabular-nums">{metric.value}</span>
                </li>
              ))}
            </ul>

            {/* Selected details */}
            <div className="mt-3 shrink-0 border-t border-white/[0.08] pt-2.5">
              <button
                type="button"
                onClick={() => setNotesOpen(!notesOpen)}
                disabled={!front.rationale?.length}
                aria-expanded={notesOpen && Boolean(front.rationale?.length)}
                className={`flex w-full items-center gap-2 rounded-lg text-left enabled:cursor-pointer ${FOCUS}`}
              >
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{titleOf(front)}</span>
                <StatusBadge status={front.status} color={accent} />
                {Boolean(front.rationale?.length) && (
                  <Icon d={ICONS.down} className={`wc-deck-ui size-3.5 text-white/50 ${notesOpen ? "rotate-180" : "rotate-0"}`} />
                )}
              </button>
              <div
                inert={!notesOpen}
                className={`wc-deck-notes grid ${notesOpen && front.rationale?.length ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
              >
                <div className="min-h-0 overflow-hidden">
                  <ul className="mt-2 divide-y divide-white/[0.07] rounded-xl border border-white/[0.08] bg-black/20">
                    {front.rationale?.map((note, i) => (
                      <li key={i} className="px-2.5 py-1.5 text-[11px] leading-snug text-white/70">
                        {note}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {count >= 2 && (
              <div className="mt-3 flex min-h-0 flex-1 flex-col border-t border-white/[0.08] pt-3">
                <div className="mb-2 flex shrink-0 items-center justify-between">
                  <span className="text-[10px] font-semibold tracking-[0.08em] text-white/45 uppercase">
                    All Editions
                  </span>
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/60 tabular-nums">
                    {count}
                  </span>
                </div>
                <ul
                  onScroll={() => {
                    if (!savingRename) setMenuState(null);
                  }}
                  className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]"
                >
                  {remixes.map((item) => {
                    const isFront = item.id === front.id;
                    const itemAccent = item.accentColor ?? MOODS[item.mood].accent;
                    const menuOpenForItem = menuState?.remix.id === item.id;
                    return (
                      <li key={item.id}>
                        <div
                          style={
                            isFront
                              ? {
                                  borderColor: mix(itemAccent, 55),
                                  backgroundColor: mix(itemAccent, 14),
                                }
                              : undefined
                          }
                          className={`group/ed flex min-h-[42px] w-full items-stretch gap-1 overflow-hidden rounded-xl border pl-2 pr-0 py-0 transition-colors ${
                            isFront
                              ? "text-white"
                              : "border-white/[0.05] bg-[#0d0f13] text-white/75 hover:border-white/[0.10] hover:bg-[#12151b] hover:text-white"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              stageRef.current?.focus({ preventScroll: true });
                              setFrontId(item.id);
                            }}
                            className={`flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 text-left ${FOCUS}`}
                          >
                            <span className="flex min-w-0 flex-1 items-center gap-2.5">
                              {item.artworkUrl ? (
                                <img
                                  src={item.artworkUrl}
                                  alt=""
                                  draggable={false}
                                  className="size-7 shrink-0 rounded-md object-cover border border-white/10"
                                />
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="size-7 shrink-0 rounded-md border border-white/10"
                                  style={{
                                    background: `radial-gradient(90% 80% at 25% 20%, ${mix(itemAccent, 55)}, transparent 70%), linear-gradient(155deg, ${MOODS[item.mood].deep}, #07090d 85%)`,
                                  }}
                                />
                              )}
                              <span className="truncate text-xs font-medium">{titleOf(item)}</span>
                              {item.tempoRatio != null && (
                                <span className="shrink-0 font-mono text-[11px] text-white/50 tabular-nums">
                                  {item.tempoRatio.toFixed(2)}×
                                </span>
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            data-remix-menu-trigger="true"
                            aria-label={`Edition actions for ${titleOf(item)}`}
                            aria-expanded={menuOpenForItem}
                            onClick={(e) => {
                              e.stopPropagation();
                              openRemixMenu(item, e.currentTarget);
                            }}
                            className={`mr-1 grid size-6 shrink-0 self-center cursor-pointer place-items-center rounded-lg text-white/50 transition-opacity hover:bg-white/[0.08] hover:text-white ${FOCUS} ${
                              menuOpenForItem
                                ? "opacity-100 bg-white/[0.08] text-white"
                                : "opacity-0 group-hover/ed:opacity-100 focus-visible:opacity-100"
                            }`}
                          >
                            <svg viewBox="0 0 16 16" className="size-3.5 fill-current" aria-hidden="true">
                              <circle cx="8" cy="3.2" r="1.25" />
                              <circle cx="8" cy="8" r="1.25" />
                              <circle cx="8" cy="12.8" r="1.25" />
                            </svg>
                          </button>
                          <span
                            className="flex w-[76px] shrink-0 items-center justify-center border-l px-1.5 text-[10.5px] font-semibold whitespace-nowrap"
                            style={
                              item.isLoaded
                                ? {
                                    backgroundColor: `color-mix(in srgb, ${itemAccent} 26%, #12151d)`,
                                    borderLeftColor: `color-mix(in srgb, ${itemAccent} 45%, #1e2330)`,
                                    color: "#ffffff",
                                  }
                                : item.status === "completed"
                                  ? {
                                      backgroundColor: `color-mix(in srgb, ${itemAccent} 10%, #10131a)`,
                                      borderLeftColor: `color-mix(in srgb, ${itemAccent} 22%, #181c26)`,
                                      color: itemAccent,
                                    }
                                  : item.status === "failed"
                                    ? {
                                        backgroundColor: "#261219",
                                        borderLeftColor: "#3d1d27",
                                        color: "#fda4af",
                                      }
                                    : {
                                        backgroundColor: "#14171f",
                                        borderLeftColor: "#1f2430",
                                        color: "rgba(255,255,255,0.75)",
                                      }
                            }
                          >
                            {item.isLoaded ? "Loaded" : STATUS[item.status].label}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Portal menu / rename / delete confirmation popover */}
      {menuState &&
        typeof document !== "undefined" &&
        createPortal(
          (() => {
            const step = menuState.step;
            const width = step === "rename" ? 248 : step === "confirm" ? 210 : 148;
            const estHeight = step === "rename" ? 116 : step === "confirm" ? 96 : 80;
            const flipAbove =
              menuState.rect.bottom + estHeight + 14 > window.innerHeight;
            const left = Math.min(
              window.innerWidth - width - 12,
              Math.max(12, menuState.rect.right - width + 6),
            );
            const top = flipAbove
              ? Math.max(12, menuState.rect.top - estHeight - 8)
              : menuState.rect.bottom + 8;
            const caretRight = Math.max(
              10,
              Math.min(
                width - 20,
                left + width - (menuState.rect.left + menuState.rect.right) / 2 - 5,
              ),
            );

            return (
              <div
                ref={portalRef}
                role="dialog"
                aria-label={
                  step === "rename"
                    ? "Rename remix"
                    : step === "confirm"
                      ? "Confirm delete remix"
                      : "Remix actions"
                }
                style={{ position: "fixed", top, left, width, zIndex: 60 }}
                className="wc-pop-in rounded-xl border border-white/[0.08] bg-[#0f1116] p-1.5 text-white shadow-2xl"
              >
                {step === "menu" ? (
                  <div className="space-y-0.5">
                    {onRenameRemix && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameDraft(titleOf(menuState.remix));
                          setMenuState((prev) => (prev ? { ...prev, step: "rename" } : null));
                        }}
                        className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white ${FOCUS}`}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className="size-3.5 shrink-0 fill-none stroke-current"
                          strokeWidth={1.9}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                        Rename
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setMenuState((prev) => (prev ? { ...prev, step: "confirm" } : null))
                      }
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-zinc-200 transition-colors hover:bg-rose-500/10 hover:text-rose-300 ${FOCUS}`}
                    >
                      <Icon d={ICONS.trash} className="size-3.5 shrink-0" />
                      Delete
                    </button>
                  </div>
                ) : step === "rename" ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitRename();
                    }}
                    className="p-1.5"
                  >
                    <p className="text-[12px] font-semibold text-white">Rename remix</p>
                    <input
                      ref={renameInputRef}
                      type="text"
                      maxLength={120}
                      value={renameDraft}
                      disabled={savingRename}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setMenuState(null);
                        }
                      }}
                      aria-label="Remix name"
                      className="mt-2 w-full rounded-lg border border-white/[0.12] bg-[#08090c] px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-white/[0.3]"
                    />
                    <div className="mt-2.5 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={savingRename}
                        onClick={() => setMenuState(null)}
                        className={`inline-flex h-7 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161922] px-2.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/[0.18] hover:text-white disabled:opacity-40 ${FOCUS}`}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingRename || !renameDraft.trim()}
                        style={{ backgroundColor: accent }}
                        className={`inline-flex h-7 items-center justify-center rounded-lg px-2.5 text-[11px] font-semibold text-[#050608] transition-all hover:brightness-110 active:scale-95 disabled:opacity-40 ${FOCUS}`}
                      >
                        {savingRename ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="p-1.5">
                    <p className="text-[12.5px] font-semibold text-white">Delete remix?</p>
                    <div className="mt-2.5 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMenuState(null)}
                        className={`inline-flex h-7 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161922] px-2.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/[0.18] hover:text-white ${FOCUS}`}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetId = menuState.remix.id;
                          setMenuState(null);
                          onDeleteRemix(targetId);
                        }}
                        className={`inline-flex h-7 items-center justify-center rounded-lg bg-[#f43f5e] px-2.5 text-[11px] font-semibold text-white transition-all hover:brightness-110 active:scale-95 ${FOCUS}`}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )}
                <span
                  aria-hidden="true"
                  style={{ right: caretRight }}
                  className={`absolute size-2.5 rotate-45 border-white/[0.08] bg-[#0f1116] ${
                    flipAbove ? "-bottom-[5px] border-r border-b" : "-top-[5px] border-l border-t"
                  }`}
                />
              </div>
            );
          })(),
          document.body,
        )}
    </section>
  );
}

function Sleeve({
  item,
  offset,
  fanned,
  flipped,
  hidden,
  onSelect,
  onLoad,
  back,
}: {
  item: RemixSleeveItem;
  offset: number;
  fanned: boolean;
  flipped: boolean;
  hidden: boolean;
  onSelect: () => void;
  onLoad: () => void;
  back: ReactNode;
}) {
  // A sleeve wrapping from one side to the other re-appears instead of flying across.
  const [track, setTrack] = useState({ offset, epoch: 0 });
  if (track.offset !== offset) {
    setTrack({ offset, epoch: track.epoch + (Math.abs(offset - track.offset) > 2 ? 1 : 0) });
  }

  const front = offset === 0;
  const depth = Math.min(Math.abs(offset), 3);
  const side = Math.sign(offset);
  const pose = FAN[depth];
  const state = fanned ? 1 : 0;
  const accent = item.accentColor ?? MOODS[item.mood].accent;
  const opacity = hidden ? pose.opacity[state] * 0.25 : pose.opacity[state];
  const meta = [item.tempoRatio != null ? `${item.tempoRatio.toFixed(2)}×` : "", item.summaryTag ?? ""]
    .filter(Boolean)
    .join("  |  ");

  return (
    <div
      key={track.epoch}
      className={`wc-deck-sleeve absolute top-1/2 left-1/2 starting:opacity-0 ${opacity === 0 || hidden ? "pointer-events-none" : ""}`}
      style={{
        width: SLEEVE_W,
        height: SLEEVE_H,
        marginLeft: -SLEEVE_W / 2,
        marginTop: -SLEEVE_H / 2,
        zIndex: 30 - depth * 5 + (side > 0 ? 1 : 0),
        opacity,
        transform: `translate3d(${side * pose.x[state]}px, ${pose.y[state]}px, 0) rotate(${side * pose.angle[state]}deg) scale(${pose.scale[state]})`,
      }}
    >
      <div className="size-full [perspective:1000px]">
        <div className="wc-deck-flip relative size-full" data-flipped={flipped}>
          {/* Front face */}
          <div className="wc-deck-face wc-deck-front absolute inset-0" inert={flipped}>
            <div
              className="wc-deck-fade absolute inset-0 overflow-hidden rounded-[22px] border bg-[#07090d]"
              style={{
                borderColor: front ? `color-mix(in srgb, ${DECK} 65%, white 10%)` : mix(accent, 40),
                boxShadow: front
                  ? `0 16px 30px rgba(0,0,0,.55), 0 0 22px ${mix(DECK, 30)}`
                  : "0 10px 22px rgba(0,0,0,.5)",
              }}
            >
              <Artwork item={item} />

              {meta && <p className="absolute right-12 bottom-3 left-3.5 truncate text-[10px] whitespace-pre text-white/65">{meta}</p>}
              {item.status !== "completed" && (
                <span className="absolute top-3 left-3">
                  <StatusBadge status={item.status} />
                </span>
              )}
              {item.status === "failed" && <span aria-hidden className="absolute inset-0 bg-rose-950/45" />}
              <span aria-hidden className="wc-deck-fade absolute inset-0 bg-black" style={{ opacity: pose.dim }} />
            </div>

            {front ? (
              <button
                type="button"
                onClick={onLoad}
                disabled={item.status !== "completed"}
                aria-label={`Load ${titleOf(item)} into A/B player`}
                className={`absolute right-3 bottom-3 grid size-8 place-items-center rounded-full border border-white/30 text-[#05070a] shadow-lg enabled:hover:scale-110 ${PRESS}`}
                style={{ backgroundColor: DECK }}
              >
                <Icon d={ICONS.play} className="size-3.5" solid />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSelect}
                tabIndex={depth === 1 ? 0 : -1}
                aria-label={`Show ${titleOf(item)}`}
                className={`absolute inset-0 cursor-pointer rounded-[22px] ${FOCUS}`}
              />
            )}
          </div>

          {/* Back face: liner notes */}
          <div
            className="wc-deck-face wc-deck-back absolute"
            style={{
              width: Math.round(SLEEVE_W * BACK_SCALE),
              height: Math.round(SLEEVE_H * BACK_SCALE),
              left: (SLEEVE_W - Math.round(SLEEVE_W * BACK_SCALE)) / 2,
              top: (SLEEVE_H - Math.round(SLEEVE_H * BACK_SCALE)) / 2,
            }}
            inert={!flipped}
          >
            {front || depth === 1 ? back : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Cover image when it loads; otherwise a mood gradient with a wave ribbon and the title. */
function Artwork({ item }: { item: RemixSleeveItem }) {
  const gradientId = `wc-deck-ribbon-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { deep } = MOODS[item.mood];
  const accent = item.accentColor ?? MOODS[item.mood].accent;
  const url = item.artworkUrl || null;
  const [result, setResult] = useState<{ url: string; ok: boolean } | null>(null);
  const loaded = url !== null && result?.url === url && result.ok;
  const failed = url !== null && result?.url === url && !result.ok;

  return (
    <>
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          background: `radial-gradient(90% 70% at 18% 8%, ${mix(accent, 55)}, transparent 65%), linear-gradient(155deg, ${deep}, #07090d 82%)`,
        }}
      />
      <svg aria-hidden viewBox="0 0 172 172" preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none">
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={accent} stopOpacity="0" />
          <stop offset=".5" stopColor={accent} />
          <stop offset="1" stopColor={accent} stopOpacity=".15" />
        </linearGradient>
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M-6 ${128 + i * 4}C34 ${132 + i * 2} 44 ${88 + i * 7} 86 ${102 + i * 4}S134 ${132 - i * 3} 178 ${94 + i * 6}`}
            stroke={`url(#${gradientId})`}
            strokeOpacity={0.85 - i * 0.15}
            strokeWidth={i === 0 ? 1.6 : 0.8}
          />
        ))}
      </svg>
      <span className={`wc-deck-fade absolute inset-0 grid place-items-center px-4 pb-4 ${loaded ? "opacity-0" : "opacity-100"}`}>
        <span className="line-clamp-3 text-center text-[17px] leading-tight font-bold break-words drop-shadow-lg">
          {titleOf(item)}
        </span>
      </span>
      {url && !failed && (
        <span aria-hidden className={`wc-deck-fade absolute inset-0 ${loaded ? "opacity-100" : "opacity-0"}`}>
          <img
            src={url}
            alt=""
            draggable={false}
            ref={(image) => {
              if (image?.complete && image.naturalWidth > 0 && !loaded) setResult({ url, ok: true });
            }}
            onLoad={() => setResult({ url, ok: true })}
            onError={() => setResult({ url, ok: false })}
            className="size-full object-cover"
          />
          <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent" />
          <span className="absolute right-12 bottom-7 left-3.5 truncate text-[13px] font-bold">{titleOf(item)}</span>
        </span>
      )}
    </>
  );
}

function LinerNotes({ item, onClose, onExport }: { item: RemixSleeveItem; onClose: () => void; onExport?: () => void }) {
  return (
    <div
      className="flex size-full flex-col overflow-hidden rounded-[24px] border p-3"
      style={{
        borderColor: mix(DECK, 55),
        background: `radial-gradient(70% 55% at 100% 0%, ${mix(DECK, 22)}, transparent 70%), #0b0e14`,
        boxShadow: `0 16px 30px rgba(0,0,0,.55), 0 0 22px ${mix(DECK, 25)}`,
      }}
    >
      <div className="flex shrink-0 items-center justify-between">
        <h3 className="text-[12px] font-semibold">Remix Recipe</h3>
        <button type="button" onClick={onClose} aria-label="Flip back to front" className={`grid size-6 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white ${PRESS}`}>
          <Icon d={ICONS.close} className="size-3.5" />
        </button>
      </div>

      {/* Metrics and notes share one scroll area, so long recipes never overflow */}
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 [scrollbar-color:rgba(255,255,255,.2)_transparent] [scrollbar-width:thin]">
        <dl>
          {item.metrics.map((metric) => (
            <div key={metric.label} className="flex items-center justify-between gap-2 border-b border-white/[0.07] py-1 text-[11px]">
              <dt className="truncate text-white/55">{metric.label}</dt>
              <dd className="font-mono whitespace-nowrap tabular-nums">{metric.value}</dd>
            </div>
          ))}
        </dl>
        {Boolean(item.rationale?.length) && (
          <ul className="mt-2 list-disc space-y-1 pl-3.5 text-[10px] leading-snug text-white/65">
            {item.rationale?.map((note, i) => <li key={i}>{note}</li>)}
          </ul>
        )}
      </div>

      {onExport && (
        <button type="button" onClick={onExport} className={`mt-2 h-6 shrink-0 rounded-lg border border-white/10 text-[10px] font-semibold text-white/70 hover:bg-white/10 hover:text-white ${PRESS}`}>
          Export JSON
        </button>
      )}
    </div>
  );
}

const STATUS = {
  queued: { label: "Queued", classes: "border-white/15 bg-black/50 text-white/75" },
  running: { label: "Rendering", classes: "border-white/25 bg-black/50 text-white" },
  completed: { label: "Completed", classes: "border-emerald-400/35 bg-emerald-500/10 text-emerald-300" },
  failed: { label: "Failed", classes: "border-rose-400/35 bg-rose-950/70 text-rose-300" },
};

function StatusBadge({ status, color }: { status: RemixSleeveItem["status"]; color?: string }) {
  if (status === "completed") {
    return (
      <span
        className="shrink-0 text-[11px] font-semibold whitespace-nowrap"
        style={{ color: color ?? DECK }}
      >
        Completed
      </span>
    );
  }
  const { label, classes } = STATUS[status];
  const busy = status === "queued" || status === "running";
  return (
    <span className={`relative inline-block overflow-hidden rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${classes}`}>
      {label}
      {busy && <span aria-hidden className="wc-deck-shimmer absolute inset-0" />}
    </span>
  );
}

function ActionButton({
  icon,
  active,
  buttonRef,
  children,
  ...props
}: {
  icon: string;
  active?: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  "aria-pressed"?: boolean;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      {...props}
      className={`flex h-8 min-w-0 flex-auto items-center justify-center gap-1 rounded-xl border px-1.5 whitespace-nowrap ${
        active ? "" : "border-white/10 bg-white/[0.04] text-white/80 enabled:hover:bg-white/10"
      } ${PRESS}`}
      style={active ? { borderColor: mix(DECK, 70), backgroundColor: mix(DECK, 18), boxShadow: `0 0 12px ${mix(DECK, 35)}` } : undefined}
    >
      <Icon d={icon} className="size-3 shrink-0" />
      {children}
    </button>
  );
}

function EmptyState({ onCreateFirst }: { onCreateFirst?: () => void }) {
  return (
    <div className="wc-deck-in flex flex-col items-center pt-4 pb-2 text-center">
      <div aria-hidden className="relative h-36 w-full">
        {[-2, -1, 1, 2, 0].map((i) => (
          <span
            key={i}
            className="absolute top-1/2 left-1/2 -mt-16 -ml-16 grid size-32 place-items-center rounded-[22px] border border-dashed border-white/25 bg-[#10141c]/85"
            style={{ transform: `translate3d(${i * 26}px, ${Math.abs(i) * 5}px, 0) rotate(${i * 6}deg) scale(${1 - Math.abs(i) * 0.08})`, opacity: 1 - Math.abs(i) * 0.3 }}
          >
            {i === 0 && <Icon d={ICONS.plus} className="size-6 text-white/80" />}
          </span>
        ))}
      </div>
      <p className="mt-3 text-[13px] font-semibold">Create your first remix</p>
      <p className="mt-1 text-[11px] text-white/50">Apply a preset or use AI to generate one.</p>
      {onCreateFirst && (
        <button
          type="button"
          onClick={onCreateFirst}
          className={`mt-3 flex h-8 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold text-[#05070a] enabled:hover:scale-105 ${PRESS}`}
          style={{ backgroundColor: DECK }}
        >
          <Icon d={ICONS.plus} className="size-3.5" />
          Generate Remix
        </button>
      )}
    </div>
  );
}

function Icon({ d, className, solid }: { d: string; className?: string; solid?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill={solid ? "currentColor" : "none"} stroke={solid ? "none" : "currentColor"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
