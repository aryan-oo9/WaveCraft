import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

interface MarqueeTextProps {
  text: string;
  className?: string;
}

const CSS = `
@keyframes wc-marquee-pingpong {
  0%, 22% { transform: translateX(0); }
  62%, 82% { transform: translateX(var(--wc-marquee-shift, 0px)); }
  100% { transform: translateX(0); }
}
.wc-marquee-anim {
  animation-name: wc-marquee-pingpong;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
  will-change: transform;
}
@media (prefers-reduced-motion: reduce) {
  .wc-marquee-anim {
    animation: none !important;
    transform: none !important;
  }
}
`;

export default function MarqueeText({ text, className = "" }: MarqueeTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const span = textRef.current;
    if (!container || !span) return;

    const measure = () => {
      const diff = Math.ceil(span.scrollWidth - container.clientWidth);
      setOverflowPx(diff > 1 ? diff : 0);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(span);
    return () => observer.disconnect();
  }, [text]);

  const isOverflowing = overflowPx > 0;
  // Scroll at ~30 px/s during the 40% active forward travel window (total = travel / 0.4)
  const travelSec = Math.max(2.0, overflowPx / 30);
  const totalSec = Math.max(6.5, travelSec / 0.4);

  const maskStyle: CSSProperties | undefined = isOverflowing
    ? {
        maskImage:
          "linear-gradient(to right, transparent, black 14px, black calc(100% - 14px), transparent)",
        WebkitMaskImage:
          "linear-gradient(to right, transparent, black 14px, black calc(100% - 14px), transparent)",
      }
    : undefined;

  const animStyle: CSSProperties | undefined = isOverflowing
    ? ({
        "--wc-marquee-shift": `-${overflowPx}px`,
        animationDuration: `${totalSec.toFixed(2)}s`,
        paddingLeft: "4px",
        paddingRight: "14px",
      } as CSSProperties)
    : undefined;

  return (
    <div
      ref={containerRef}
      title={text}
      style={maskStyle}
      className="group relative w-full overflow-hidden whitespace-nowrap"
    >
      <style href="wavecraft-marquee" precedence="default">
        {CSS}
      </style>
      <span
        ref={textRef}
        style={animStyle}
        className={`inline-block ${
          isOverflowing
            ? "wc-marquee-anim group-hover:[animation-play-state:paused]"
            : "block truncate"
        } ${className}`}
      >
        {text}
      </span>
    </div>
  );
}
