'use client';

import { useState } from 'react';
import { Link } from 'next-view-transitions';
import { ArrowRight } from 'lucide-react';
import type { Collection } from '@/context/DataContext';

// The entry animation plays only on the first mount per full page load.
// Back-navigation remounts the home page, and replaying the animation there
// would read as flicker (owner mandate: on-screen content never re-fades), so
// later mounts render fully visible with no animation class at all.
let hasAnimatedThisLoad = false;

export default function HeroCollectionCta({ collection }: { collection: Collection }) {
  const [animate] = useState(() => {
    if (hasAnimatedThisLoad) return false;
    hasAnimatedThisLoad = true;
    return true;
  });

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">
      {/* Scrim keeps the text readable over any hero photo without dimming the
          whole image; it fades to transparent well below the hero's center. */}
      <div className="bg-gradient-to-t from-black/50 via-black/20 to-transparent px-4 pb-7 pt-16 md:pb-11 md:pt-24">
        <div
          className={`pointer-events-auto mx-auto flex max-w-xl flex-col items-center text-center text-white ${
            animate ? 'hero-cta-enter' : ''
          }`}
        >
          <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.35em] text-white/85 md:text-xs">
            New Collection{collection.season ? ` · ${collection.season} ${collection.year}` : ''}
          </p>
          <p className="text-base font-bold uppercase tracking-[0.2em] drop-shadow-sm md:text-xl">
            {collection.name}
          </p>
          {collection.description && (
            <p className="mt-1.5 max-w-md text-[11px] leading-relaxed text-white/85 line-clamp-2 md:text-sm">
              {collection.description}
            </p>
          )}
          <Link
            href={`/collections/${collection.slug}`}
            className="group mt-4 inline-flex items-center gap-2 rounded-full bg-white/95 px-7 py-3 text-[11px] font-bold uppercase tracking-[0.25em] text-[#8b2b4d] shadow-lg backdrop-blur-sm transition-all hover:bg-white hover:shadow-xl md:text-xs"
          >
            Explore the collection
            <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </div>
    </div>
  );
}
