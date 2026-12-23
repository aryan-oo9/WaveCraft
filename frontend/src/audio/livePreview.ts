import type { RemixPlan } from "../types/wavecraft";

interface PreviewGraph {
  ctx: AudioContext;
  lowShelf: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  lowPass: BiquadFilterNode;
}

const graphCache = new WeakMap<HTMLMediaElement, PreviewGraph>();

function ensureGraph(mediaEl: HTMLMediaElement): PreviewGraph | null {
  const existing = graphCache.get(mediaEl);
  if (existing) return existing;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(mediaEl);

    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 100;

    const highShelf = ctx.createBiquadFilter();
    highShelf.type = "highshelf";
    highShelf.frequency.value = 8000;

    const lowPass = ctx.createBiquadFilter();
    lowPass.type = "lowpass";
    lowPass.frequency.value = 20000;
    lowPass.Q.value = 0.707;

    source.connect(lowShelf);
    lowShelf.connect(highShelf);
    highShelf.connect(lowPass);
    lowPass.connect(ctx.destination);

    const graph: PreviewGraph = { ctx, lowShelf, highShelf, lowPass };
    graphCache.set(mediaEl, graph);
    return graph;
  } catch {
    return null;
  }
}

export function applyLiveWebAudioPreview(
  mediaEl: HTMLMediaElement | null,
  enabled: boolean,
  plan: RemixPlan | null,
): void {
  if (!mediaEl) return;

  if (!enabled || !plan) {
    mediaEl.playbackRate = 1.0;
    if ("preservesPitch" in mediaEl) {
      mediaEl.preservesPitch = true;
    }
    const existing = graphCache.get(mediaEl);
    if (existing) {
      existing.lowShelf.gain.value = 0;
      existing.highShelf.gain.value = 0;
      existing.lowPass.frequency.value = 20000;
    }
    return;
  }

  const graph = ensureGraph(mediaEl);
  if (graph) {
    if (graph.ctx.state === "suspended") {
      void graph.ctx.resume();
    }
    graph.lowShelf.gain.value = plan.tone_lofi.bass_boost_db;
    graph.highShelf.gain.value = 0;
    graph.lowPass.frequency.value = plan.tone_lofi.lowpass_hz ?? 20000;
  }

  const ratio = Math.max(0.65, Math.min(1.35, plan.time_pitch.tempo_ratio));
  mediaEl.playbackRate = ratio;
  if ("preservesPitch" in mediaEl) {
    mediaEl.preservesPitch = plan.time_pitch.mode === "stretch";
  }
}
