import { useEffect, useLayoutEffect } from 'react';

// useLayoutEffect runs before the browser paints, which is what keeps
// animation setup invisible — but React warns when it is used during server
// rendering, where there is no paint to get ahead of. Use it on the client
// only.
export const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
