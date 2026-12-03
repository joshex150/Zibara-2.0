'use client';

import ParallaxImage, { type ParallaxImageProps } from './ParallaxImage';

// The hero banner is a ParallaxImage that loads with priority (it is the
// largest thing on first paint, so it should never wait behind lazy images).
export default function ParallaxHero({ priority = true, speed = 0.25, ...props }: ParallaxImageProps) {
  return <ParallaxImage priority={priority} speed={speed} {...props} />;
}
