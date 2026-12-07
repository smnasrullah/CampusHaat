import { useEffect, useRef, useState } from 'react';
import { DUR } from './motion';
import { useEffectsEnabled } from './effects';

/** A number that climbs from its previous value to `target` (ease-out). With reduced motion it is simply the number. */
export function useCountUp(target: number): number {
  const enabled = useEffectsEnabled();
  const [shown, setShown] = useState(enabled ? 0 : target);
  const from = useRef(enabled ? 0 : target);
  useEffect(() => {
    if (!enabled || typeof requestAnimationFrame !== 'function') { from.current = target; setShown(target); return; }
    const start = from.current, t0 = performance.now(), ms = DUR.slow * 1000 * 1.4;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const v = start + (target - start) * (1 - (1 - p) ** 3);
      from.current = v;
      setShown(p === 1 ? target : v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, enabled]);
  return shown;
}
