"use client";

import { useRef, useState, useCallback, type CSSProperties, type ReactNode } from "react";

type OverflowMarqueeProps = {
  children: ReactNode;
  className?: string;
  /** Pixels per second the text scrolls. Default 60. */
  speed?: number;
  /** Width in px of the hover zone at the right edge. Default 32. */
  edgeZone?: number;
};

/**
 * Wraps a single line of text. Shows ellipsis when truncated.
 * Hovering near the right edge (the ellipsis) gradually scrolls
 * to reveal the hidden portion.
 */
export function OverflowMarquee({
  children,
  className,
  speed = 60,
  edgeZone = 32,
}: OverflowMarqueeProps) {
  const outerRef = useRef<HTMLSpanElement>(null);
  const innerRef = useRef<HTMLSpanElement>(null);
  const [style, setStyle] = useState<CSSProperties>({});
  const scrollingRef = useRef(false);

  const startScroll = useCallback(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner || scrollingRef.current) return;

    const overflow = inner.scrollWidth - outer.clientWidth;
    if (overflow <= 0) return;

    scrollingRef.current = true;
    const duration = overflow / speed;
    setStyle({
      transform: `translateX(-${overflow}px)`,
      transition: `transform ${duration}s linear`,
    });
  }, [speed]);

  const stopScroll = useCallback(() => {
    if (!scrollingRef.current) return;
    scrollingRef.current = false;
    setStyle({
      transform: "translateX(0)",
      transition: "transform 0.3s ease-out",
    });
  }, []);

  const handleMove = useCallback(
    (e: React.MouseEvent<HTMLSpanElement>) => {
      const outer = outerRef.current;
      const inner = innerRef.current;
      if (!outer || !inner) return;

      const overflow = inner.scrollWidth - outer.clientWidth;
      if (overflow <= 0) return;

      const rect = outer.getBoundingClientRect();
      const xFromRight = rect.right - e.clientX;

      if (xFromRight <= edgeZone) {
        startScroll();
      } else if (scrollingRef.current) {
        stopScroll();
      }
    },
    [edgeZone, startScroll, stopScroll],
  );

  const handleLeave = useCallback(() => {
    stopScroll();
  }, [stopScroll]);

  return (
    <span
      ref={outerRef}
      className={className}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={{
        display: "block",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      <span ref={innerRef} style={{ display: "inline-block", ...style }}>
        {children}
      </span>
    </span>
  );
}
