import type { CSSProperties } from "react";

// The parallax scrub displaces the media vertically, so the media must be
// pre-scaled to keep covering its frame at the extremes of the scroll.
//
// The scrub is centred on wherever the element sits when GSAP takes over: at
// that moment the media is at shift 0 — exactly what the server-rendered CSS
// pre-transform shows — and the scroll then moves it by up to `travel` either
// way. So the first animated frame is identical to the first painted frame
// (no snap, no catch-up drift), whatever the scroll position or viewport size
// at load. This math is shared by ParallaxImage/ParallaxHero and the CSS in
// globals.css; the two must always agree.
export function parallaxCover(speed: number) {
  // Total displacement, in percent of the media's own height, over the full
  // pass of the element through the viewport.
  const travel = Math.min(12, Math.max(6, Math.round(Math.abs(speed) * 40)));
  // A shift of `travel` in either direction stays covered when the media
  // overflows the frame by `travel` on each side; 2% extra hides subpixel
  // seams during the scrub.
  const baseScale = 1 + (2 * travel) / 100 + 0.02;
  return { travel, baseScale };
}

// Where along its pass [0..1] the element is right now: 0 when its top meets
// the viewport bottom, 1 when its bottom leaves the viewport top. Matches the
// ScrollTrigger range ("top bottom" → "bottom top").
export function parallaxProgress(element: Element): number {
  const rect = element.getBoundingClientRect();
  const viewport = window.innerHeight || document.documentElement.clientHeight;
  const distance = rect.height + viewport;
  if (distance <= 0) return 0;
  return Math.min(1, Math.max(0, (viewport - rect.top) / distance));
}

// CSS variables consumed by the `.parallax-media` rule in globals.css. They
// make the server-rendered first paint identical to GSAP's initial state, so
// the image never appears at natural size and then "blinks" to the zoomed
// cover-scale once hydration runs.
export function parallaxCoverStyle(speed: number): CSSProperties {
  const { baseScale } = parallaxCover(speed);
  return {
    "--parallax-shift": "0%",
    "--parallax-scale": String(baseScale),
  } as CSSProperties;
}
