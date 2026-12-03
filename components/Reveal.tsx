'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

type RevealProps = {
  children: ReactNode;
  delay?: number;
  className?: string;
};

// Lifts content in the first time it scrolls into view. Content renders
// visible and is only hidden (after first paint, while still off screen) when
// it sits below the fold — so anything already on screen never flashes, even
// when the page remounts on back-navigation or during route view transitions.
export default function Reveal({ children, delay = 0, className = '' }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    const viewportBottom = window.innerHeight || document.documentElement.clientHeight;
    if (el.getBoundingClientRect().top < viewportBottom) return;
    setHidden(true);
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        setHidden(false);
        observer.disconnect();
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0 });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={{ transitionDelay: hidden ? undefined : `${delay}ms` }}
      // The transition classes live only on the visible state: hiding an
      // off-screen element is instant, revealing it animates.
      className={`${hidden ? 'translate-y-6 opacity-0' : 'translate-y-0 opacity-100 transition-all duration-700 ease-out'} ${className}`}
    >
      {children}
    </div>
  );
}
