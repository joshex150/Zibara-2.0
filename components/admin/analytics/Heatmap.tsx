'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Where people clicked, or how far down they got, drawn over the live page.
 * The page runs in a frame at a phone, tablet or desktop width, and the heat
 * is painted inside its own document, so it scrolls with the page and lines
 * up with each element even when the layout has changed since the clicks.
 */

export type HeatPoint = { sel?: string; rx?: number; ry?: number; x?: number; y?: number; vw?: number; dh?: number };
type Device = 'mobile' | 'tablet' | 'desktop';

const FRAME: Record<Device, { width: number; height: number }> = {
  mobile: { width: 390, height: 780 },
  tablet: { width: 820, height: 1000 },
  desktop: { width: 1280, height: 760 },
};
const OVERLAY_ID = 'crl-analytics-heatmap';
// Phones cap a canvas at about 16 million pixels, and the heat is drawn at half size.
const MAX_PIXELS = 12_000_000;
const HEAT_SCALE = 0.5;
// Few clicks to many: yellow through orange to red, with a scale shown beside it.
const STOPS: Array<[number, [number, number, number]]> = [[0, [237, 161, 0]], [0.45, [235, 104, 52]], [0.75, [227, 73, 72]], [1, [160, 18, 48]]];

function rampColor(t: number): [number, number, number] {
  for (let index = 1; index < STOPS.length; index += 1) {
    const [end, to] = STOPS[index];
    const [start, from] = STOPS[index - 1];
    if (t <= end) {
      const f = (t - start) / (end - start || 1);
      return [0, 1, 2].map((channel) => Math.round(from[channel] + (to[channel] - from[channel]) * f)) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export function Heatmap({ path, device, points, reach, mode }: {
  path: string; device: Device; points: HeatPoint[]; reach: Array<{ depth: number; percent: number }>; mode: 'clicks' | 'scroll';
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [scale, setScale] = useState(1);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [placed, setPlaced] = useState(0);
  const size = FRAME[device];

  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const fit = () => setScale(Math.min(1, element.clientWidth / size.width));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [size.width]);

  const draw = useCallback(() => {
    const doc = frame.current?.contentDocument;
    const win = frame.current?.contentWindow;
    if (!doc?.body || !win) return;
    const width = Math.max(doc.documentElement.scrollWidth, size.width);
    const height = Math.min(Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight), Math.floor(MAX_PIXELS / width));
    let canvas = doc.getElementById(OVERLAY_ID) as HTMLCanvasElement | null;
    if (!canvas) {
      canvas = doc.createElement('canvas');
      canvas.id = OVERLAY_ID;
      // Catches clicks so the page can't be navigated from here; scrolling still works.
      canvas.setAttribute('style', 'position:absolute;left:0;top:0;z-index:2147483647;pointer-events:auto;cursor:default');
      canvas.addEventListener('click', (event) => event.preventDefault());
      doc.body.appendChild(canvas);
    }
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, width, height);

    if (mode === 'scroll') {
      // Each band shaded by how many views reached it; the lines mark where half and a quarter are left.
      for (let index = 0; index < reach.length - 1; index += 1) {
        const top = (reach[index].depth / 100) * height;
        const bottom = (reach[index + 1].depth / 100) * height;
        const [r, g, b] = rampColor(reach[index].percent / 100);
        context.fillStyle = `rgba(${r}, ${g}, ${b}, ${0.15 + 0.45 * (reach[index].percent / 100)})`;
        context.fillRect(0, top, width, bottom - top);
      }
      context.font = '600 13px system-ui, sans-serif';
      for (const mark of [75, 50, 25]) {
        const reached = [...reach].reverse().find((row) => row.percent >= mark);
        if (!reached) continue;
        const y = (reached.depth / 100) * height;
        context.fillStyle = 'rgba(40, 8, 20, 0.85)';
        context.fillRect(0, y - 1, width, 2);
        const label = `${mark}% of visitors got this far`;
        const textWidth = context.measureText(label).width;
        context.fillRect(8, y + 4, textWidth + 16, 24);
        context.fillStyle = '#ffffff';
        context.fillText(label, 16, y + 21);
      }
      setPlaced(0);
      return;
    }

    context.fillStyle = 'rgba(30, 6, 16, 0.35)';
    context.fillRect(0, 0, width, height);
    const heat = doc.createElement('canvas');
    heat.width = Math.ceil(width * HEAT_SCALE);
    heat.height = Math.ceil(height * HEAT_SCALE);
    const brush = heat.getContext('2d');
    if (!brush) return;
    const radius = (device === 'mobile' ? 22 : 28) * HEAT_SCALE;
    let count = 0;
    for (const point of points) {
      let x: number | null = null;
      let y: number | null = null;
      let element: Element | null = null;
      try { element = point.sel ? doc.querySelector(point.sel) : null; } catch { element = null; }
      if (element) {
        const box = element.getBoundingClientRect();
        if (box.width || box.height) {
          x = box.left + win.scrollX + (point.rx ?? 0.5) * box.width;
          y = box.top + win.scrollY + (point.ry ?? 0.5) * box.height;
        }
      }
      // The element is gone or has moved: fall back to where the click was on the page.
      if ((x === null || y === null) && typeof point.x === 'number' && typeof point.y === 'number') {
        x = point.x * (size.width / (point.vw || size.width));
        y = point.y;
      }
      if (x === null || y === null || y > height) continue;
      x *= HEAT_SCALE;
      y *= HEAT_SCALE;
      const gradient = brush.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, 'rgba(0,0,0,0.28)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      brush.fillStyle = gradient;
      brush.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      count += 1;
    }
    const image = brush.getImageData(0, 0, heat.width, heat.height);
    const pixels = image.data;
    let peak = 1;
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > peak) peak = pixels[index];
    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3];
      if (!alpha) continue;
      const [r, g, b] = rampColor(alpha / peak);
      pixels[index] = r;
      pixels[index + 1] = g;
      pixels[index + 2] = b;
      pixels[index + 3] = Math.min(235, 70 + (alpha / peak) * 185);
    }
    brush.putImageData(image, 0, 0);
    context.drawImage(heat, 0, 0, width, height);
    setPlaced(count);
  }, [device, mode, points, reach, size.width]);

  // The page in the frame keeps changing after it loads: React takes over the
  // markup it was sent, images arrive, fonts swap. So the drawing is checked
  // every second and redone if it went missing or the page grew.
  useEffect(() => {
    if (status !== 'ready') return;
    draw();
    let lastHeight = 0;
    const timer = window.setInterval(() => {
      const doc = frame.current?.contentDocument;
      if (!doc?.body) return;
      const height = doc.documentElement.scrollHeight;
      if (!doc.getElementById(OVERLAY_ID) || height !== lastHeight) { lastHeight = height; draw(); }
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [draw, status]);

  const loaded = () => {
    try {
      // A page that refused to be framed loads as a browser error page we can't read.
      if (!frame.current?.contentDocument?.body) throw new Error('blocked');
      setStatus('ready');
    } catch { setStatus('failed'); }
  };

  return (
    <div>
      <div ref={wrapper} data-heatmap-status={status} className="relative mx-auto w-full overflow-hidden border border-zibara-cream/10 bg-zibara-deep" style={{ height: size.height * scale, maxWidth: size.width }}>
        <div style={{ width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
          <iframe ref={frame} key={`${path}-${device}`} src={path} title={`Heatmap of ${path}`} width={size.width} height={size.height} onLoad={loaded} onError={() => setStatus('failed')} className="block border-0" />
        </div>
        {status !== 'ready' && <p className="absolute inset-x-0 top-1/3 text-center text-sm">{status === 'failed' ? 'This page couldn\'t be shown here.' : 'Loading the page…'}</p>}
      </div>
      {mode === 'clicks' && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-1.5" aria-hidden="true">Fewer clicks<span className="h-2 w-20 " style={{ background: 'linear-gradient(to right, #eda100, #eb6834, #e34948, #a01230)' }} />More clicks</span>
          <span>{placed.toLocaleString()} of {points.length.toLocaleString()} clicks shown. Scroll inside the page to see the rest.</span>
        </div>
      )}
    </div>
  );
}
