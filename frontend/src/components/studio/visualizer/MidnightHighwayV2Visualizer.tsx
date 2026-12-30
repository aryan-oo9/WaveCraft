import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  createDirector, resolveMood, stepDirector,
  AudioEnergyFrame, CameraViewMode, DirectorInput, HighwayMoodMode, HighwaySection, HighwayTrackContext,
  LyricCue, QualityTier, SpatialMode, TrafficDensity,
} from './midnightHighwayV2Director';
import { buildEnvironment, createWorld, placeCamera, EffectFlags, HighwayWorld } from './midnightHighwayV2Models';

export type {
  HighwaySection, SpatialMode, QualityTier, RecipeMood, CameraViewMode, HighwayMoodMode, TrafficDensity,
  AudioEnergyFrame, TimedLyricLine, LyricCue, HighwayTrackContext,
} from './midnightHighwayV2Director';

export interface MidnightHighwayProps {
  energyRef: React.MutableRefObject<AudioEnergyFrame>;
  isPlaying: boolean;
  accentColor?: string; // accepted for parity; mood palettes are fixed
  spatialMode: SpatialMode;
  section?: HighwaySection;
  quality?: QualityTier;
  showLyrics?: boolean;
  cameraMode?: CameraViewMode;
  moodMode?: HighwayMoodMode;
  trafficDensity?: TrafficDensity;
  showReflections?: boolean;
  showBloom?: boolean;
  showFog?: boolean;
  reducedMotion?: boolean;
  lyricCue?: LyricCue | null;
  trackContext?: HighwayTrackContext | null;
  className?: string;
}

const MAX_DPR: Record<QualityTier, number> = { balanced: 1.25, high: 2 };

function currentLyric(cue: LyricCue | null | undefined): string {
  if (!cue) return '';
  if (cue.currentLine !== undefined) return cue.currentLine;
  const t = cue.currentTime;
  if (t === undefined || !cue.upcomingLines) return '';
  for (const line of cue.upcomingLines) if (t >= line.startTime && t < line.endTime) return line.text;
  return '';
}

export default function MidnightHighwayVisualizer(props: MidnightHighwayProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default' });
    } catch (err) {
      console.warn('[MidnightHighway] WebGL unavailable', err);
      setFailed(true);
      return;
    }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const el = renderer.domElement;
    el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
    host.prepend(el);

    let quality: QualityTier = propsRef.current.quality ?? 'balanced';
    let envTarget: THREE.WebGLRenderTarget | null = null;
    let world: HighwayWorld | null = null;
    const p0 = propsRef.current;
    const director = createDirector(undefined, resolveMood(p0.moodMode ?? 'auto', p0.trackContext?.recipeMood));

    // reused every frame
    const input: DirectorInput = {
      energy: null, isPlaying: false, spatialMode: 'off', quality, cameraMode: 'auto',
      moodMode: 'auto', trafficDensity: 'balanced', reducedMotion: false,
    };
    const flags: EffectFlags = { reflections: true, bloom: true, fog: true };

    let raf = 0;
    let last = 0;
    let lost = false;
    let shownLine = '', shownNext = '';
    let lyricFade = 1;
    let lyricVisible: boolean | null = null;

    const resize = () => {
      const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR[quality]));
      renderer.setSize(w, h, false);
      if (world) {
        world.camera.aspect = w / h;
        world.camera.updateProjectionMatrix();
      }
      const size = Math.max(15, Math.min(34, Math.min(w * 0.045, h * 0.042)));
      if (lineRef.current) lineRef.current.style.fontSize = `${size}px`;
      if (nextRef.current) {
        nextRef.current.style.fontSize = `${size * 0.66}px`;
        nextRef.current.style.display = h >= 520 ? '' : 'none';
      }
    };

    const updateLyrics = (dt: number) => {
      const p = propsRef.current;
      const overlay = overlayRef.current, line = lineRef.current, next = nextRef.current;
      if (!overlay || !line || !next) return;
      const visible = p.showLyrics !== false && p.section !== 'inst';
      if (visible !== lyricVisible) {
        overlay.style.display = visible ? '' : 'none';
        lyricVisible = visible;
      }
      if (!visible) return;
      const text = currentLyric(p.lyricCue);
      const upcoming = p.lyricCue?.nextLine ?? '';
      if (text !== shownLine) {
        shownLine = text;
        line.textContent = text;
        lyricFade = 0;
      }
      if (upcoming !== shownNext) {
        shownNext = upcoming;
        next.textContent = upcoming;
      }
      if (lyricFade < 1) {
        lyricFade = Math.min(1, lyricFade + dt / 0.35);
        line.style.opacity = String(lyricFade);
        line.style.transform = p.reducedMotion ? 'none' : `translateY(${(1 - lyricFade) * 8}px)`;
      }
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 1 / 60;
      last = now;
      if (!world) return;
      const p = propsRef.current;
      const nextQuality = p.quality ?? 'balanced';
      if (nextQuality !== quality) {
        quality = nextQuality;
        world.setQuality(quality);
        resize();
      }
      const ctx = p.trackContext;
      input.energy = p.energyRef.current;
      input.isPlaying = p.isPlaying;
      input.section = p.section;
      input.spatialMode = p.spatialMode;
      input.quality = quality;
      input.cameraMode = p.cameraMode ?? 'auto';
      input.moodMode = p.moodMode ?? 'auto';
      input.trafficDensity = p.trafficDensity ?? 'balanced';
      input.reducedMotion = !!p.reducedMotion;
      input.bpm = ctx?.bpm;
      input.playbackRate = ctx?.playbackRate;
      input.recipeMood = ctx?.recipeMood;
      input.reactivity = ctx?.reactivity;
      stepDirector(director, input, dt);

      flags.reflections = p.showReflections !== false;
      flags.bloom = p.showBloom !== false;
      flags.fog = p.showFog !== false;
      renderer.toneMappingExposure = world.update(director, flags);
      placeCamera(world.camera, director.camera, input.reducedMotion ? 0 : director.lateral * 0.18);
      renderer.render(world.scene, world.camera);
      updateLyrics(dt);
    };

    const start = () => {
      if (raf || lost || document.hidden) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const build = () => {
      envTarget = buildEnvironment(renderer);
      world = createWorld(envTarget.texture, quality);
      resize();
    };
    const teardownWorld = () => {
      world?.dispose();
      world = null;
      envTarget?.dispose();
      envTarget = null;
    };

    const onVisibility = () => (document.hidden ? stop() : start());
    const onLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      stop();
    };
    const onRestored = () => {
      lost = false;
      teardownWorld(); // the environment map contents do not survive a context loss
      build();
      start();
    };

    try {
      build();
    } catch (err) {
      console.warn('[MidnightHighway] scene failed to initialise', err);
      teardownWorld();
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
      setFailed(true);
      return;
    }

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    document.addEventListener('visibilitychange', onVisibility);
    el.addEventListener('webglcontextlost', onLost);
    el.addEventListener('webglcontextrestored', onRestored);
    start();

    return () => {
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      el.removeEventListener('webglcontextlost', onLost);
      el.removeEventListener('webglcontextrestored', onRestored);
      teardownWorld();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
    };
  }, []);

  const textShadow = '0 1px 3px rgba(0,0,0,0.85), 0 0 18px rgba(0,0,0,0.6)';

  return (
    <div
      ref={hostRef}
      className={props.className}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#070b1f' }}
    >
      {failed && (
        <div role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#e8e4da' }}>
          3D view is unavailable on this device. Audio keeps playing.
        </div>
      )}
      <div
        ref={overlayRef}
        aria-live="polite"
        style={{
          position: 'absolute', left: '6%', right: '6%',
          // first line centred near 84%; --wc-dock-clearance keeps it above the transport dock
          top: 'min(81%, calc(100% - var(--wc-dock-clearance, 0px) - 104px))',
          textAlign: 'center', pointerEvents: 'none', color: '#f6efe0', textShadow,
          fontFamily: '"Inter", "Noto Sans", "Noto Sans Devanagari", system-ui, sans-serif',
        }}
      >
        <div ref={lineRef} style={{ fontWeight: 600, lineHeight: 1.6, padding: '0.15em 0', textWrap: 'balance' }} />
        <div ref={nextRef} style={{ opacity: 0.45, lineHeight: 1.6, padding: '0.1em 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} />
      </div>
    </div>
  );
}
