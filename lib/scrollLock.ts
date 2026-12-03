// One page-scroll lock shared by every overlay (preloader, popup, mobile menu,
// zoom viewer). Overlays can overlap — the preloader can still be up when the
// popup opens — so the lock is reference counted: the page only scrolls again
// once the last overlay lets go, and no overlay can unlock another's lock.
//
// The lock goes on <html>, because the viewport (not <body>) is the scroll
// container here. `scrollbar-gutter: stable` in globals.css keeps the
// scrollbar's space reserved, so hiding the scrollbar never nudges the page
// sideways.

let holders = 0;
let previousOverflow = '';

export function lockPageScroll(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const root = document.documentElement;
  if (holders === 0) {
    previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
  }
  holders += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders === 0) root.style.overflow = previousOverflow;
  };
}
