// Frame styles the admin can hang product imagery in (Admin → Site Content →
// Presentation). "noir" is drawn entirely in CSS; the carved frames are real
// historic frames photographed by The Metropolitan Museum of Art and released
// into the public domain (CC0), cut out to transparent WebP in public/frames.
//
// `window` is the opening of each frame as a percentage of the image's own
// width/height, measured from the cut-out, so a product photo can be placed
// exactly behind the carving at any size.

export type FrameWindow = { top: number; right: number; bottom: number; left: number };

export type CarvedFrameStyle = {
  id: string;
  kind: 'carved';
  name: string;
  description: string;
  /** Full-size art for the product page; `srcSm` for cards. */
  src: string;
  srcSm: string;
  /** Width / height of the frame art. */
  aspect: number;
  window: FrameWindow;
  credit: string;
  source: string;
};

export type NoirFrameStyle = {
  id: 'noir';
  kind: 'css';
  name: string;
  description: string;
};

export type FrameStyle = NoirFrameStyle | CarvedFrameStyle;
export type FrameStyleId = FrameStyle['id'];

const MET_CREDIT = 'The Metropolitan Museum of Art, public domain (CC0)';

export const FRAME_STYLES: FrameStyle[] = [
  {
    id: 'noir',
    kind: 'css',
    name: 'Gallery noir',
    description: 'Lacquered black moulding, gilded fillet and a charcoal linen mat.',
  },
  {
    id: 'carved-ogee',
    kind: 'carved',
    name: 'Carved ogee',
    description: 'Warm hand-carved wood with leaf-and-shell ornament.',
    src: '/frames/carved-ogee.webp',
    srcSm: '/frames/carved-ogee-sm.webp',
    aspect: 0.74629,
    window: { top: 10.997, right: 14.57, bottom: 12.026, left: 15.066 },
    credit: `Ogee frame, SF-1975-1-2241 — ${MET_CREDIT}`,
    source: 'https://commons.wikimedia.org/wiki/File:Ogee_frame_MET_SF-1975-1-2241.jpg',
  },
  {
    id: 'baroque-carved',
    kind: 'carved',
    name: 'Baroque carved',
    description: 'Deeply carved scrolling foliage, burnished warm gilt.',
    src: '/frames/baroque-carved.webp',
    srcSm: '/frames/baroque-carved-sm.webp',
    aspect: 0.87029,
    window: { top: 14.268, right: 16.962, bottom: 15.195, left: 16.253 },
    credit: `Ogee frame, SF-1975-1-2359a — ${MET_CREDIT}`,
    source: 'https://commons.wikimedia.org/wiki/File:Ogee_frame_MET_SF-1975-1-2359a.jpg',
  },
  {
    id: 'gilded-regence',
    kind: 'carved',
    name: 'Gilded Régence',
    description: 'Pale water-gilt carving with a fine sight edge.',
    src: '/frames/gilded-regence.webp',
    srcSm: '/frames/gilded-regence-sm.webp',
    aspect: 0.73885,
    window: { top: 10.868, right: 14.819, bottom: 12.044, left: 14.929 },
    credit: `Ogee frame, 86AG 299R2 — ${MET_CREDIT}`,
    source: 'https://commons.wikimedia.org/wiki/File:Ogee_frame_MET_86AG_299R2.jpg',
  },
  {
    id: 'pewter-noir',
    kind: 'carved',
    name: 'Pewter noir',
    description: 'Dark silvered carving — the most nocturnal of the set.',
    src: '/frames/pewter-noir.webp',
    srcSm: '/frames/pewter-noir-sm.webp',
    aspect: 0.8471,
    window: { top: 19.051, right: 22.999, bottom: 20.099, left: 22.052 },
    credit: `Ogee frame, SF-1975-1-2531 — ${MET_CREDIT}`,
    source: 'https://commons.wikimedia.org/wiki/File:Ogee_frame_MET_SF-1975-1-2531.jpg',
  },
];

/**
 * The style a stored setting selects, or null when frames are off. 'on' is
 * the value saved before styles existed and means the original noir frame.
 */
export function resolveFrameStyle(value: unknown): FrameStyle | null {
  const id = String(value ?? 'on').trim().toLowerCase();
  if (id === 'off') return null;
  if (id === 'on' || id === '') return FRAME_STYLES[0];
  return FRAME_STYLES.find((style) => style.id === id) || FRAME_STYLES[0];
}

export function getFrameStyle(id: string): FrameStyle | null {
  return FRAME_STYLES.find((style) => style.id === id) || null;
}
