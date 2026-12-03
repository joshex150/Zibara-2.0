'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useData } from '@/context/DataContext';
import { getFrameStyle, resolveFrameStyle, type FrameStyle, type FrameStyleId } from '@/lib/frameStyles';

/** Site-content key holding the admin's choice: 'off' or a frame style id. */
export const MUSEUM_FRAMES_KEY = 'display_museum_frames';

/**
 * The frame style product imagery hangs in, or null when frames are off. Read
 * from the server-rendered site content, so the very first paint already has
 * the right layout — changing it never makes the page jump.
 */
export function useMuseumFrames(): FrameStyle | null {
  const { getContentValue } = useData();
  return resolveFrameStyle(getContentValue(MUSEUM_FRAMES_KEY, 'on'));
}

type MuseumFrameProps = {
  children: ReactNode;
  /** Classes for the outer box (margins, flex sizing). */
  className?: string;
  /** "card" for grids, "feature" for the large product image. */
  size?: 'card' | 'feature';
  /** A specific style (or 'off'); by default it follows the admin setting. */
  styleId?: FrameStyleId | 'off';
};

// How far (in % of the frame) the piece extends under the carving, so the
// cut-out's soft inner edge never shows a gap.
const BLEED = 0.8;

export default function MuseumFrame({ children, className = '', size = 'card', styleId }: MuseumFrameProps) {
  const setting = useMuseumFrames();
  const style = styleId === undefined ? setting : styleId === 'off' ? null : getFrameStyle(styleId);
  if (!style) return <div className={className}>{children}</div>;

  if (style.kind === 'carved') {
    const { window: w } = style;
    const windowStyle: CSSProperties = {
      top: `${w.top - BLEED}%`,
      right: `${w.right - BLEED}%`,
      bottom: `${w.bottom - BLEED}%`,
      left: `${w.left - BLEED}%`,
    };
    return (
      <div className={`museum-carved ${size === 'feature' ? 'museum-carved--feature' : ''} ${className}`}>
        <div className="museum-carved-box" style={{ aspectRatio: String(style.aspect) }}>
          <div className="museum-carved-window" style={windowStyle}>{children}</div>
          <div
            aria-hidden="true"
            className="museum-carved-art"
            style={{ backgroundImage: `url(${size === 'feature' ? style.src : style.srcSm})` }}
          />
        </div>
      </div>
    );
  }

  // Gallery noir — drawn entirely in CSS (see .museum-* in globals.css): a
  // lacquered moulding with a warm sheen and a shadow cast on the wall, a
  // gilded fillet, a charcoal linen mat and a bevelled window.
  return (
    <div className={`museum ${size === 'feature' ? 'museum--feature' : ''} ${className}`}>
      <div className="museum-frame">
        <div className="museum-mat">
          <div className="museum-window">{children}</div>
        </div>
      </div>
    </div>
  );
}
