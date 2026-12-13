import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';

const Scene = lazy(() => import('./GarageScene'));

// Live-mount discipline: lazy chunk, only mounts in viewport, one static
// frame under prefers-reduced-motion, static illustration for no-WebGL.
// Decorative — the illustration/img carries the alt text.
const GarageDiorama = ({ fallback }) => {
  const reduce = useReducedMotion();
  const host = useRef(null);
  const [seen, setSeen] = useState(false);
  const [inView, setInView] = useState(false);
  const [webgl] = useState(() => {
    try { return !!document.createElement('canvas').getContext('webgl'); }
    catch { return false; }
  });

  useEffect(() => {
    if (!host.current) return;
    const io = new IntersectionObserver(([e]) => {
      setInView(e.isIntersecting);
      if (e.isIntersecting) setSeen(true);
    }, { rootMargin: '120px' });
    io.observe(host.current);
    return () => io.disconnect();
  }, []);

  if (!webgl || reduce) return fallback;
  return (
    <div ref={host} className="v2-diorama" aria-hidden="true">
      {seen && (
        <Suspense fallback={fallback}>
          <Scene animate={inView} />
        </Suspense>
      )}
    </div>
  );
};

export default GarageDiorama;
