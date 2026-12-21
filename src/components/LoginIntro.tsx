import { useEffect, useRef, useState } from 'react';

// Sign-in screen (21.12.2026, Paweł: "where the sign-in screen is, or an animation shows only once, it may be
// spectacular; forms stay minimal; mobile first"). The background is a slow flowing gradient in the company colours,
// the logo assembles itself from particles, then the sign-in card comes out of a blur (`login-reveal` in index.css).
// Phones first: the gradient is three CSS blobs moved by `transform` only (no blur filters, no full-screen canvas),
// the particles live on a small canvas around the logo and stop drawing once the logo is in place. With
// prefers-reduced-motion nothing moves: the logo and the card are simply there.

const LOGO_WIDTH = 180;
const LOGO_HEIGHT = 35;

const ASSEMBLE_MS = 1400;
const MAX_DELAY_MS = 450;
/** After this the real logo replaces the particles, also when the canvas never got a frame (a hidden tab). */
const DONE_MS = ASSEMBLE_MS + MAX_DELAY_MS + 50;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The flowing gradient behind the sign-in screen: fixed, under everything, ignores the pointer. */
export function LoginBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#F5F5F5]">
      <div className="login-blob login-blob-a" />
      <div className="login-blob login-blob-b" />
      <div className="login-blob login-blob-c" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(245,245,245,0.85)_0%,rgba(245,245,245,0.35)_55%,rgba(245,245,245,0)_100%)]" />
    </div>
  );
}

interface Particle {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  /** Sideways swing on the way in, so the particles curve rather than fly in straight lines. */
  swing: number;
  delay: number;
  color: string;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Points of the logo, one every `step` CSS pixels, with their colour; [] when the image cannot be read. */
function sampleLogo(image: HTMLImageElement, step: number) {
  const scale = 2;
  const w = LOGO_WIDTH * scale;
  const h = LOGO_HEIGHT * scale;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(image, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const points: { x: number; y: number; color: string }[] = [];
  for (let y = 0; y < h; y += step * scale) {
    for (let x = 0; x < w; x += step * scale) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 140) continue;
      points.push({ x: x / scale, y: y / scale, color: `rgb(${data[i]},${data[i + 1]},${data[i + 2]})` });
    }
  }
  return points;
}

/**
 * The Nutri Partners logo, assembled from particles on first show. The real <img> is always in the page (for screen
 * readers and tests) and fades in when the particles are in place; `onSettled` fires then.
 */
export function ParticleLogo({ onSettled }: { onSettled?: () => void }) {
  const [animate] = useState(() => !prefersReducedMotion());
  const [settled, setSettled] = useState(!animate);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const settledRef = useRef(onSettled);
  useEffect(() => {
    settledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    if (!animate) {
      settledRef.current?.();
      return;
    }
    let frame = 0;
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      cancelAnimationFrame(frame);
      setSettled(true);
      settledRef.current?.();
    };
    const fallback = window.setTimeout(finish, DONE_MS + 600);

    const image = new Image();
    image.onerror = finish;
    image.onload = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || cancelled) return finish();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const ox = (width - LOGO_WIDTH) / 2;
      const oy = (height - LOGO_HEIGHT) / 2;
      // Narrow phones get a few particles fewer; the logo is the same size everywhere.
      const step = width < 300 ? 2.25 : 2;
      const particles: Particle[] = sampleLogo(image, step).map((p) => {
        const angle = Math.random() * Math.PI * 2;
        const radius = 70 + Math.random() * Math.max(width, height) * 0.55;
        return {
          sx: width / 2 + Math.cos(angle) * radius,
          sy: height / 2 + Math.sin(angle) * radius * 0.5,
          tx: ox + p.x,
          ty: oy + p.y,
          swing: (Math.random() - 0.5) * 40,
          // Left to right, a little shuffled: the logo "writes" itself.
          delay: (p.x / LOGO_WIDTH) * MAX_DELAY_MS * 0.7 + Math.random() * MAX_DELAY_MS * 0.3,
          color: p.color,
        };
      });
      if (!particles.length) return finish();
      const size = step * 0.85;
      const start = performance.now();

      const draw = (now: number) => {
        if (cancelled) return;
        const elapsed = now - start;
        ctx.clearRect(0, 0, width, height);
        for (const p of particles) {
          const t = Math.min(1, Math.max(0, (elapsed - p.delay) / ASSEMBLE_MS));
          const e = easeOut(t);
          const arc = Math.sin(Math.PI * t) * p.swing;
          const x = p.sx + (p.tx - p.sx) * e + arc;
          const y = p.sy + (p.ty - p.sy) * e - arc * 0.4;
          ctx.globalAlpha = 0.15 + 0.85 * e;
          ctx.fillStyle = p.color;
          ctx.fillRect(x, y, size, size);
        }
        if (elapsed >= DONE_MS) finish();
        else frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    };
    image.src = '/logo.png';

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
    };
  }, [animate]);

  return (
    <div className="relative flex h-[120px] w-full max-w-[340px] items-center justify-center">
      {animate && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          // Wider and taller than the logo box, so the particles fly in from around it (and over the card, still hidden).
          className={`pointer-events-none absolute left-1/2 top-1/2 h-[280px] w-screen max-w-[520px] -translate-x-1/2 -translate-y-1/2 transition-opacity duration-500 ${settled ? 'opacity-0' : 'opacity-100'}`}
        />
      )}
      <img
        src="/logo.png"
        alt="Nutri Partners"
        width={LOGO_WIDTH}
        height={LOGO_HEIGHT}
        className={`relative ${animate ? 'transition-opacity duration-500' : ''} ${settled ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}
