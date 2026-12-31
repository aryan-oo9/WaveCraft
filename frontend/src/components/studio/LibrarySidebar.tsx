import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, FocusEvent, KeyboardEvent, PointerEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { WaveCraftLogo } from "./WaveCraftLogo";

/*
 * Usage: place it flush against the window's left edge in a full-height parent.
 *   <LibrarySidebar {...props} />
 * If it runs behind the floating dock, lift its content (the glass stays full height):
 *   <LibrarySidebar className="[--wc-sidebar-clearance:6rem]" {...props} />
 * The bulge, glow and tooltips extend past the right edge, so no ancestor should
 * clip it with `overflow-hidden`.
 */

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";
export type StudioTab = "studio" | "lyrics";

export interface LibraryTrackItem {
  id: string;
  title: string;
  artist?: string;
  bpm?: number | null;
  durationSec?: number | null;
  coverUrl?: string | null;
  /** Optional status indicator (e.g. stems/analysis cached). */
  ready?: boolean;
}

export interface LibrarySidebarProps {
  tracks: LibraryTrackItem[];
  activeTrackId: string | null;
  activeTab: StudioTab;
  mood: VinylMood;
  accentColor?: string;
  isPlaying: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectTrack: (trackId: string) => void;
  onPlayPause: () => void;
  onChangeTab: (tab: StudioTab) => void;
  onUploadClick: (anchorEl?: HTMLElement | null) => void;
  onDeleteTrack?: (trackId: string) => Promise<void> | void;
  /** Optional className for height, or `--wc-sidebar-clearance` for bottom clearance. */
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

const EXPANDED_WIDTH = 256;
const RAIL_WIDTH = 68;
const ACCENT = "var(--wc-sidebar-accent)";

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
@property --wc-sidebar-accent { syntax: "<color>"; inherits: true; initial-value: #10b981; }
.wc-lib { transition: width 300ms cubic-bezier(.22,1,.36,1), --wc-sidebar-accent 600ms; }
.wc-lib-morph { transition: width 300ms cubic-bezier(.22,1,.36,1), height 300ms cubic-bezier(.22,1,.36,1), right 300ms cubic-bezier(.22,1,.36,1), opacity 180ms; }
.wc-lib-collapse { transition: grid-template-rows 300ms cubic-bezier(.22,1,.36,1), opacity 180ms; }
.wc-lib-ui { transition: opacity 180ms ease-out, scale 180ms ease-out, translate 180ms ease-out, rotate 300ms cubic-bezier(.22,1,.36,1), color 180ms, background-color 180ms; }
.wc-lib-glow { transition: opacity 300ms ease-out; }
.wc-lib-tip { transition: opacity 160ms ease-out, translate 160ms ease-out; }
.wc-lib-eq { transition: opacity 250ms ease-out, scale 320ms cubic-bezier(.22,1,.36,1); }
@keyframes wc-lib-bounce { 0%, 100% { transform: scaleY(.35); } 30% { transform: scaleY(1); } 55% { transform: scaleY(.55); } 78% { transform: scaleY(.85); } }
.wc-lib-bar { animation: wc-lib-bounce 1s ease-in-out infinite; transform-origin: bottom; }
@keyframes wc-lib-in { from { opacity: 0; } }
.wc-lib-in { animation: wc-lib-in 220ms ease-out; }
.wc-lib-scroll { overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.16) transparent; }
.wc-lib-scroll[data-rail="true"] { scrollbar-width: none; }
@media (prefers-reduced-motion: reduce) {
  .wc-lib, .wc-lib * { animation: none !important; transition: none !important; }
}
`;

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-white/60";

const CORNER = 20;

/**
 * The right edge: top corner, wall, a concave fillet out into a round bulge,
 * the mirrored fillet back, wall, bottom corner. All arcs meet tangentially.
 * `radius` is how far the bulge sticks out; `fillet` rounds the two shoulders.
 */
function rightEdge(w: number, h: number, cy: number, radius: number, fillet: number, top = 0) {
  const c = Math.min(CORNER, h / 2);
  const span = Math.sqrt(radius * radius + 2 * radius * fillet);
  const x = w + (radius * fillet) / (radius + fillet); // fillet meets bulge here
  const y = (radius * span) / (radius + fillet);
  const n = (value: number) => value.toFixed(2);
  return [
    `M ${n(w - c)} ${n(top)}`,
    `C ${n(w - c * 0.45)} ${n(top)} ${n(w)} ${n(c * 0.45)} ${n(w)} ${n(c)}`,
    `L ${n(w)} ${n(cy - span)}`,
    `A ${n(fillet)} ${n(fillet)} 0 0 0 ${n(x)} ${n(cy - y)}`,
    `A ${n(radius)} ${n(radius)} 0 0 1 ${n(x)} ${n(cy + y)}`,
    `A ${n(fillet)} ${n(fillet)} 0 0 0 ${n(w)} ${n(cy + span)}`,
    `L ${n(w)} ${n(h - c)}`,
    `C ${n(w)} ${n(h - c * 0.45)} ${n(w - c * 0.45)} ${n(h - top)} ${n(w - c)} ${n(h - top)}`,
  ].join(" ");
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function initialsOf(title: string): string {
  const words: string[] = title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "♪").slice(0, 2);
  return letters.toUpperCase();
}

interface Tip {
  id: string;
  text: string;
  top: number;
  open: boolean;
}

export default function LibrarySidebar({
  tracks,
  activeTrackId,
  activeTab,
  mood,
  accentColor,
  isPlaying,
  collapsed,
  onToggleCollapse,
  onSelectTrack,
  onPlayPause,
  onChangeTab,
  onUploadClick,
  onDeleteTrack,
  className = "",
}: LibrarySidebarProps) {
  const accent = accentColor ?? MOODS[mood].accent;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const edgeId = `wc-lib-edge-${uid}`;
  const [query, setQuery] = useState("");
  const [tip, setTip] = useState<Tip | null>(null);
  const [menuState, setMenuState] = useState<{
    track: LibraryTrackItem;
    step: "menu" | "confirm";
    rect: { top: number; bottom: number; left: number; right: number };
  } | null>(null);
  const [deletingTrackId, setDeletingTrackId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const glassRef = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<SVGPathElement>(null);
  const gradientRef = useRef<SVGLinearGradientElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const focusSearchRef = useRef(false);
  const rowTops = useRef(new Map<string, number>());
  const portalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuState) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (deletingTrackId) return;
      const target = event.target as HTMLElement | null;
      if (portalRef.current?.contains(target)) return;
      if (target?.closest("[data-track-menu-trigger='true']")) return;
      setMenuState(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !deletingTrackId) {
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
  }, [menuState, deletingTrackId]);

  const openTrackMenu = (track: LibraryTrackItem, buttonEl: HTMLButtonElement) => {
    const r = buttonEl.getBoundingClientRect();
    setMenuState((prev) =>
      prev && prev.track.id === track.id
        ? null
        : {
            track,
            step: "menu",
            rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
          },
    );
  };

  const confirmDelete = async () => {
    if (!menuState || !onDeleteTrack || deletingTrackId) return;
    const targetId = menuState.track.id;
    setDeletingTrackId(targetId);
    try {
      await onDeleteTrack(targetId);
      setMenuState(null);
    } finally {
      setDeletingTrackId(null);
    }
  };

  const active = tracks.find((track) => track.id === activeTrackId) ?? null;
  const playing = isPlaying && active !== null;

  // The rail has no search box, so it always shows every remaining track.
  const needle = collapsed ? "" : query.trim().toLowerCase();
  const rest = tracks.filter(
    (track) =>
      track !== active &&
      (!needle || `${track.title} ${track.artist ?? ""}`.toLowerCase().includes(needle)),
  );
  const order = rest.map((track) => track.id).join("\n");

  // Redraw the silhouette whenever the size or the play button's position changes.
  // Both change every frame during the collapse morph, so the path follows it.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const top = topRef.current;
    const row = rowRef.current;
    const glass = glassRef.current;
    const edge = edgeRef.current;
    const gradient = gradientRef.current;
    if (!root || !top || !row || !glass || !edge || !gradient) return;

    const draw = () => {
      const { width: w, height: h } = root.getBoundingClientRect();
      if (!w || !h) return;
      const cy = top.offsetHeight + row.offsetHeight / 2;
      // 0 on the rail, 1 when expanded, so the bulge grows with the width.
      const t = Math.min(1, Math.max(0, (w - RAIL_WIDTH) / (EXPANDED_WIDTH - RAIL_WIDTH)));
      const radius = 17 + 7 * t;
      const fillet = 10 + 4 * t;

      const outline = `${rightEdge(w, h, cy, radius, fillet)} L 0 ${h} L 0 0 Z`;
      glass.style.clipPath = `path("${outline}")`;
      edge.setAttribute("d", rightEdge(w - 0.5, h, cy, radius, fillet, 0.5));
      gradient.setAttribute("y2", String(h));
      // Catch-light stops follow the bulge.
      const stops = gradient.children;
      [cy - 90, cy, cy + 90].forEach((y, i) => {
        stops[i + 1].setAttribute("offset", String(Math.min(1, Math.max(0, y / h))));
      });
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(root);
    observer.observe(top);
    return () => observer.disconnect();
  }, []);

  // Rows glide to their new places when the list changes (FLIP).
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    for (const row of list.querySelectorAll<HTMLElement>("[data-row]")) {
      const id = row.dataset.row!;
      next.set(id, row.offsetTop);
      const before = rowTops.current.get(id);
      if (!reduced && before !== undefined && before !== row.offsetTop) {
        row.animate(
          [{ transform: `translateY(${before - row.offsetTop}px)` }, { transform: "none" }],
          { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" },
        );
      }
    }
    rowTops.current = next;
  }, [order]);

  // Focus search once the rail's Search button has expanded the card.
  useEffect(() => {
    if (!collapsed && focusSearchRef.current) {
      focusSearchRef.current = false;
      searchRef.current?.focus({ preventScroll: true });
    }
  }, [collapsed]);

  const showTip = (id: string, text: string, element: HTMLElement) => {
    const root = rootRef.current?.getBoundingClientRect();
    if (!collapsed || !root) return;
    const rect = element.getBoundingClientRect();
    setTip({ id, text, top: rect.top + rect.height / 2 - root.top, open: true });
  };
  const hideTip = () => setTip((current) => (current?.open ? { ...current, open: false } : current));
  const tipHandlers = (id: string, text: string) => ({
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch") showTip(id, text, event.currentTarget);
    },
    onPointerLeave: hideTip,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) showTip(id, text, event.currentTarget);
    },
    onBlur: hideTip,
  });

  const openSearch = () => {
    hideTip();
    focusSearchRef.current = true;
    onToggleCollapse();
  };

  const handleSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (query) setQuery("");
    else event.currentTarget.blur();
  };

  const fade = collapsed ? "opacity-0" : "opacity-100";

  return (
    <aside
      aria-label="Library"
      className={`wc-lib relative z-30 shrink-0 text-white [:where(&)]:h-full ${className}`}
      style={
        {
          width: collapsed ? RAIL_WIDTH : EXPANDED_WIDTH,
          "--wc-sidebar-accent": accent,
        } as CSSProperties
      }
    >
      <style href="wavecraft-library-sidebar" precedence="default">
        {CSS}
      </style>

      <div
        ref={rootRef}
        className="relative flex h-full min-h-0 flex-col pb-[var(--wc-sidebar-clearance,0px)]"
      >
        {/* Solid deep charcoal-black fill, clipped to the S-curve silhouette */}
        <div
          ref={glassRef}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 -right-7 left-0 bg-[#08090c]"
        />

        {/* Subtle hairline along the right edge only */}
        <svg
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 size-full overflow-visible"
          fill="none"
        >
          <linearGradient ref={gradientRef} id={edgeId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0">
            {[0.25, 0.28, 0.32, 0.28, 0.24].map((opacity, i) => (
              <stop
                key={i}
                offset={i === 4 ? 1 : 0}
                stopOpacity={opacity}
                style={{ stopColor: ACCENT }}
              />
            ))}
          </linearGradient>
          <path ref={edgeRef} stroke={`url(#${edgeId})`} strokeWidth="1" />
        </svg>

        <div ref={topRef} className="relative shrink-0">
        {/* Header: one toggle button serves both states */}
        <header className="relative h-14 shrink-0">
          <div
            className={`wc-lib-ui absolute inset-y-0 left-3.5 flex items-center gap-2 whitespace-nowrap ${fade}`}
            aria-hidden={collapsed}
          >
            <WaveCraftLogo accentColor={accent} className="h-[28px]" />
            <h2 className="text-[13px] font-semibold">Your Library</h2>
            <span
              className="font-mono text-[14px] font-bold tabular-nums"
              style={{ color: ACCENT }}
            >
              {tracks.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              hideTip();
              onToggleCollapse();
            }}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className={`wc-lib-morph absolute top-3 grid size-8 cursor-pointer place-items-center rounded-full text-white/65 hover:bg-white/10 hover:text-white ${FOCUS}`}
            style={{ right: collapsed ? (RAIL_WIDTH - 32) / 2 : 12 }}
          >
            <Icon className={`wc-lib-ui size-4 ${collapsed ? "rotate-180" : "rotate-0"}`} d="m15 6-6 6 6 6" />
          </button>
        </header>

        {/* Expanded: search */}
        <Collapsible open={!collapsed}>
          <div className="px-2.5 pt-0.5 pb-2" style={{ width: EXPANDED_WIDTH }}>
            <label className="flex h-8 items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.05] px-3 focus-within:border-white/25 focus-within:bg-white/[0.08]">
              <Icon className="size-3.5 shrink-0 text-white/45" d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleSearchKey}
                placeholder="Search tracks"
                aria-label="Search tracks"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-white outline-none placeholder:text-white/40"
              />
            </label>
          </div>
        </Collapsible>

        {/* Collapsed: rail actions */}
        <Collapsible open={collapsed}>
          <nav aria-label="Sections" className="flex flex-col items-center gap-1.5 py-1" style={{ width: RAIL_WIDTH }}>
            {(
              [
                ["studio", "Studio", "M5 4v9m0 4v3M12 4v3m0 4v9M19 4v11m0 4v1M3 15h4M10 9h4M17 17h4"],
                ["lyrics", "Lyrics", "M4 6h16M4 10h11M4 14h16M4 18h9"],
              ] as const
            ).map(([tab, label, path]) => {
              const selected = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => onChangeTab(tab)}
                  aria-label={label}
                  aria-current={selected ? "page" : undefined}
                  {...tipHandlers(tab, label)}
                  className={`wc-lib-ui relative grid size-10 cursor-pointer place-items-center rounded-2xl active:scale-95 ${
                    selected ? "text-white" : "text-white/55 hover:bg-white/[0.07] hover:text-white"
                  } ${FOCUS}`}
                >
                  <span
                    aria-hidden
                    className={`wc-lib-glow absolute inset-0 rounded-2xl ${selected ? "opacity-100" : "opacity-0"}`}
                    style={{
                      background: `color-mix(in srgb, ${ACCENT} 24%, transparent)`,
                      boxShadow: `0 0 14px color-mix(in srgb, ${ACCENT} 45%, transparent)`,
                    }}
                  />
                  <Icon className="relative size-[18px]" d={path} />
                </button>
              );
            })}
            <button
              type="button"
              onClick={openSearch}
              aria-label="Search tracks"
              {...tipHandlers("search", "Search")}
              className={`wc-lib-ui grid size-10 cursor-pointer place-items-center rounded-2xl text-white/55 hover:bg-white/[0.07] hover:text-white active:scale-95 ${FOCUS}`}
            >
              <Icon className="size-[18px]" d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4" />
            </button>
            <span aria-hidden className="my-0.5 h-px w-8 bg-white/10" />
            <button
              type="button"
              data-upload-trigger="true"
              onClick={(e) => onUploadClick(e.currentTarget)}
              aria-label="Upload track"
              {...tipHandlers("upload", "Upload track")}
              className={`wc-lib-ui grid size-9 cursor-pointer place-items-center rounded-full text-[#05070a] hover:scale-105 active:scale-95 ${FOCUS}`}
              style={{ backgroundColor: ACCENT }}
            >
              <Icon className="size-4" d="M12 5v14M5 12h14" width={2.5} />
            </button>
            <span aria-hidden className="h-1" />
          </nav>
        </Collapsible>

          <Collapsible open={!collapsed}>
            <h3 className="px-3.5 pt-1 pb-1.5 text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap text-white/40 uppercase">Now Playing...</h3>
          </Collapsible>
        </div>

        {/* Pinned: always visible, never scrolls */}
        <section aria-label="Now playing" className="relative shrink-0">
          <div ref={rowRef} className="group/now relative">
            <div
              key={active?.id ?? "none"}
              className="wc-lib-in flex h-14 items-center gap-3 overflow-hidden pr-9 pl-3.5"
            >
              <div
                className={`wc-lib-morph relative shrink-0 overflow-hidden rounded-xl ${collapsed ? "size-10" : "size-12"}`}
                {...(active
                  ? tipHandlers("now", `${active.title} • ${active.artist ?? "Unknown artist"}`)
                  : {})}
              >
                <Cover track={active} hideInitials={playing} />
                {active && <Equalizer playing={playing} />}
              </div>
              <div className={`wc-lib-ui min-w-0 flex-1 whitespace-nowrap ${fade}`}>
                <p className="truncate text-[13px] font-bold">{active?.title ?? "Nothing playing"}</p>
                <p className="truncate text-[12px] text-white/55">
                  {active ? (active.artist ?? "Unknown artist") : "Pick a track below"}
                </p>
              </div>
              {active && onDeleteTrack && !collapsed && (
                <button
                  type="button"
                  data-track-menu-trigger="true"
                  aria-label={`Track options for ${active.title}`}
                  aria-expanded={menuState?.track.id === active.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    openTrackMenu(active, e.currentTarget);
                  }}
                  className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-white/55 transition-opacity hover:bg-white/[0.08] hover:text-white ${FOCUS} ${
                    menuState?.track.id === active.id
                      ? "opacity-100 bg-white/[0.08] text-white"
                      : "opacity-0 group-hover/now:opacity-100 focus-visible:opacity-100"
                  }`}
                >
                  <svg viewBox="0 0 16 16" className="size-3.5 fill-current" aria-hidden="true">
                    <circle cx="8" cy="3.2" r="1.25" />
                    <circle cx="8" cy="8" r="1.25" />
                    <circle cx="8" cy="12.8" r="1.25" />
                  </svg>
                </button>
              )}
            </div>

            <PopoutButton
              buttonRef={playRef}
              collapsed={collapsed}
              disabled={!active}
              playing={playing}
              label={active ? `${playing ? "Pause" : "Play"} ${active.title}` : "No track selected"}
              onClick={onPlayPause}
            />
          </div>
        </section>

        <Collapsible open={!collapsed}>
          <h3 className="px-3.5 pt-3 pb-1 text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap text-white/40 uppercase">
            {active ? "All Songs" : "Your Library"}
          </h3>
        </Collapsible>

        <ul
          ref={listRef}
          data-rail={collapsed}
          onScroll={() => {
            hideTip();
            if (!deletingTrackId) setMenuState(null);
          }}
          className="wc-lib-scroll relative min-h-0 flex-1 scroll-pb-7 overflow-x-hidden overflow-y-auto pt-1 pb-7 [mask-image:linear-gradient(to_bottom,black_calc(100%_-_28px),transparent)]"
        >
          {rest.map((track) => {
            const meta = [track.artist ?? "Unknown artist", track.bpm ? `${Math.round(track.bpm)} BPM` : ""]
              .filter(Boolean)
              .join(" · ");
            const menuOpenForTrack = menuState?.track.id === track.id;
            return (
              <li key={track.id} data-row={track.id} className="wc-lib-in px-1.5">
                <div className="group/row relative flex h-[52px] w-full items-center rounded-2xl transition-colors hover:bg-white/[0.06]">
                  <button
                    type="button"
                    onClick={(event) => {
                      hideTip();
                      // Keyboard users keep their place: this row is about to leave the list.
                      if (event.detail === 0) playRef.current?.focus({ preventScroll: true });
                      onSelectTrack(track.id);
                    }}
                    aria-label={`${track.title}, ${meta}${track.ready ? ", ready" : ""}`}
                    {...tipHandlers(track.id, `${track.title} • ${track.artist ?? "Unknown artist"}`)}
                    className={`wc-lib-ui flex h-full min-w-0 flex-1 cursor-pointer items-center gap-3 overflow-hidden rounded-2xl px-2 text-left focus-visible:ring-inset active:scale-[0.98] ${FOCUS}`}
                  >
                    <span className="relative size-10 shrink-0">
                      <span className="absolute inset-0 overflow-hidden rounded-xl">
                        <Cover track={track} />
                      </span>
                      {track.ready && (
                        <span
                          aria-hidden
                          className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-[#0d1118]"
                          style={{ backgroundColor: ACCENT }}
                        />
                      )}
                    </span>
                    <span className={`wc-lib-ui min-w-0 flex-1 whitespace-nowrap ${fade}`}>
                      <span className="block truncate text-[13px] font-medium">{track.title}</span>
                      <span className="block truncate text-[11px] text-white/50">{meta}</span>
                    </span>
                    <span
                      className={`wc-lib-ui shrink-0 font-mono text-[11px] text-white/45 tabular-nums ${fade} ${
                        onDeleteTrack && !collapsed
                          ? menuOpenForTrack
                            ? "hidden"
                            : "group-hover/row:hidden"
                          : ""
                      }`}
                    >
                      {formatDuration(track.durationSec)}
                    </span>
                  </button>
                  {onDeleteTrack && !collapsed && (
                    <button
                      type="button"
                      data-track-menu-trigger="true"
                      aria-label={`Track options for ${track.title}`}
                      aria-expanded={menuOpenForTrack}
                      onClick={(e) => {
                        e.stopPropagation();
                        openTrackMenu(track, e.currentTarget);
                      }}
                      className={`mr-1.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-white/55 transition-opacity hover:bg-white/[0.08] hover:text-white ${FOCUS} ${
                        menuOpenForTrack
                          ? "opacity-100 bg-white/[0.08] text-white"
                          : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                      }`}
                    >
                      <svg viewBox="0 0 16 16" className="size-3.5 fill-current" aria-hidden="true">
                        <circle cx="8" cy="3.2" r="1.25" />
                        <circle cx="8" cy="8" r="1.25" />
                        <circle cx="8" cy="12.8" r="1.25" />
                      </svg>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
          {rest.length === 0 && !collapsed && (
            <li className="wc-lib-in px-4 py-6 text-center text-[12px] text-white/45">
              {needle ? "No matching tracks" : tracks.length ? "Nothing else in your library" : "Your library is empty"}
            </li>
          )}
        </ul>

        {/* Expanded footer */}
        <Collapsible open={!collapsed}>
          <div className="px-2.5 pt-1 pb-3" style={{ width: EXPANDED_WIDTH }}>
            <button
              type="button"
              data-upload-trigger="true"
              onClick={(e) => onUploadClick(e.currentTarget)}
              style={{ backgroundColor: ACCENT }}
              className={`wc-lib-ui flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-[12.5px] font-semibold text-[#050608] whitespace-nowrap shadow-sm hover:brightness-110 active:scale-[0.98] ${FOCUS}`}
            >
              <Icon className="size-4" d="M12 5v14M5 12h14" width={2.3} />
              Upload Track
            </button>
          </div>
        </Collapsible>
        <span aria-hidden className={`wc-lib-morph shrink-0 ${collapsed ? "h-3" : "h-0"}`} />

        {/* One tooltip outside the scroller, so it is never clipped */}
        {tip && (
          <div
            aria-hidden
            className="pointer-events-none absolute left-full z-50 ml-5 -translate-y-1/2"
            style={{ top: tip.top }}
          >
            <div
              key={tip.id}
              className={`wc-lib-tip max-w-[240px] truncate rounded-lg border border-white/10 bg-[#0e1118]/95 px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg backdrop-blur-md starting:translate-x-1 starting:opacity-0 ${
                tip.open && collapsed ? "translate-x-0 opacity-100" : "translate-x-1 opacity-0"
              }`}
            >
              {tip.text}
            </div>
          </div>
        )}

        {/* Portal menu / delete confirmation popover (never clipped by overflow-y-auto) */}
        {menuState &&
          typeof document !== "undefined" &&
          createPortal(
            (() => {
              const isConfirm = menuState.step === "confirm";
              const width = isConfirm ? 236 : 156;
              const estHeight = isConfirm ? 128 : 46;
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
                Math.min(width - 20, left + width - (menuState.rect.left + menuState.rect.right) / 2 - 5),
              );
              const isBusy = deletingTrackId === menuState.track.id;

              return (
                <div
                  ref={portalRef}
                  role="dialog"
                  aria-label={isConfirm ? "Confirm delete track" : "Track actions"}
                  style={{ position: "fixed", top, left, width, zIndex: 60 }}
                  className="rounded-xl border border-white/[0.08] bg-[#0f1116] p-1.5 text-white shadow-2xl"
                >
                  {isConfirm ? (
                    <div className="p-1.5">
                      <p className="text-[12.5px] font-semibold text-white">Delete track?</p>
                      <p className="mt-1 text-[11px] leading-snug text-zinc-400">
                        Removes the audio, stems, remixes, lyrics, and chat history.
                      </p>
                      <div className="mt-3 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setMenuState(null)}
                          className={`inline-flex h-7 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161922] px-2.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-white/[0.18] hover:text-white disabled:opacity-40 ${FOCUS}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void confirmDelete()}
                          className={`inline-flex h-7 items-center justify-center rounded-lg bg-[#f43f5e] px-2.5 text-[11px] font-semibold text-white transition-all hover:brightness-110 active:scale-95 disabled:opacity-50 ${FOCUS}`}
                        >
                          {isBusy ? "Deleting…" : "Delete"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setMenuState((prev) => (prev ? { ...prev, step: "confirm" } : null))
                      }
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-zinc-200 transition-colors hover:bg-rose-500/10 hover:text-rose-300 ${FOCUS}`}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        className="size-3.5 shrink-0 fill-none stroke-current"
                        strokeWidth={1.9}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" />
                      </svg>
                      Delete track
                    </button>
                  )}
                  <span
                    aria-hidden="true"
                    style={{ right: caretRight }}
                    className={`absolute size-2.5 rotate-45 border-white/[0.08] bg-[#0f1116] ${
                      flipAbove
                        ? "-bottom-[5px] border-r border-b"
                        : "-top-[5px] border-l border-t"
                    }`}
                  />
                </div>
              );
            })(),
            document.body,
          )}
      </div>
    </aside>
  );
}

/** Animates its height between 0 and auto, and leaves the tab order while closed. */
function Collapsible({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={`wc-lib-collapse relative grid shrink-0 grid-cols-1 ${
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** Cover art over a monogram fallback. Fills its (clipping) parent. */
function Cover({ track, hideInitials }: { track: LibraryTrackItem | null; hideInitials?: boolean }) {
  const url = track?.coverUrl ?? null;
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);

  return (
    <>
      <span
        aria-hidden
        className="absolute inset-0 grid place-items-center text-[13px] font-semibold text-white/90"
        style={{
          background: `linear-gradient(145deg, color-mix(in srgb, ${ACCENT} 55%, #0d1118), color-mix(in srgb, ${ACCENT} 14%, #0d1118))`,
        }}
      >
        <span className={`wc-lib-ui ${hideInitials ? "opacity-0" : "opacity-100"}`}>
          {track ? initialsOf(track.title) : "♪"}
        </span>
      </span>
      {url && failed !== url && (
        <img
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          ref={(image) => {
            if (image?.complete && image.naturalWidth > 0) setLoaded(url);
          }}
          onLoad={() => setLoaded(url)}
          onError={() => setFailed(url)}
          className={`wc-lib-ui absolute inset-0 size-full object-cover ${loaded === url ? "opacity-100" : "opacity-0"}`}
        />
      )}
    </>
  );
}

const BAR_DELAYS = [-0.2, -0.75, -0.45, -0.9, -0.1];

/** Five bars that bounce while playing and settle into dots when paused. */
function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span aria-hidden className="absolute inset-0 grid place-items-center">
      <span className={`wc-lib-eq absolute inset-0 bg-black/40 ${playing ? "opacity-100" : "opacity-0"}`} />
      <span className="relative flex h-5 items-end gap-[2px] drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
        {BAR_DELAYS.map((delay, i) => (
          <span key={i} className="relative h-full w-[3px]">
            <span
              className={`wc-lib-eq absolute inset-0 origin-bottom ${playing ? "scale-y-100 opacity-100" : "scale-y-[0.15] opacity-0"}`}
            >
              <span
                className="wc-lib-bar block size-full rounded-full bg-white/95"
                style={{
                  animationDelay: `${delay}s`,
                  animationDuration: `${0.85 + (i % 3) * 0.17}s`,
                  animationPlayState: playing ? "running" : "paused",
                }}
              />
            </span>
            <span
              className={`wc-lib-eq absolute bottom-0 left-0 size-[3px] rounded-full bg-white/95 ${playing ? "opacity-0" : "opacity-100"}`}
            />
          </span>
        ))}
      </span>
    </span>
  );
}

/** Round play/pause button, centred on the wall inside the silhouette's bulge. */
function PopoutButton({
  buttonRef,
  collapsed,
  disabled,
  playing,
  label,
  onClick,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  collapsed: boolean;
  disabled: boolean;
  playing: boolean;
  label: string;
  onClick: () => void;
}) {
  const icon = (visible: boolean) =>
    `wc-lib-ui absolute ${collapsed ? "size-3" : "size-4"} ${visible ? "scale-100 opacity-100" : "scale-50 opacity-0"}`;

  return (
    <div
      className={`wc-lib-morph absolute top-1/2 right-0 grid translate-x-1/2 -translate-y-1/2 place-items-center ${
        collapsed ? "size-[26px]" : "size-9"
      }`}
    >
      <span
        aria-hidden
        className={`wc-lib-glow absolute inset-0 rounded-full ${playing ? "opacity-100" : "opacity-0"}`}
        style={{ boxShadow: `0 0 16px 3px color-mix(in srgb, ${ACCENT} 65%, transparent)` }}
      />
      <button
        ref={buttonRef}
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`wc-lib-ui relative grid cursor-pointer place-items-center rounded-full text-[#05070a] enabled:hover:-translate-y-px enabled:hover:scale-105 enabled:active:scale-95 disabled:cursor-default disabled:opacity-35 ${
          collapsed ? "size-[26px]" : "size-9"
        } ${FOCUS}`}
        style={{ backgroundColor: ACCENT }}
      >
        <Icon className={icon(playing)} d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" solid />
        <Icon className={icon(!playing)} d="M8 5v14l11-7z" solid />
      </button>
    </div>
  );
}

function Icon({ d, className, solid, width = 1.8 }: { d: string; className?: string; solid?: boolean; width?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill={solid ? "currentColor" : "none"}
      stroke={solid ? "none" : "currentColor"}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}
