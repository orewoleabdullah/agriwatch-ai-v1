import { useEffect, useState } from 'react';

export function useElapsedSeconds(active: boolean): number {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsedSec(0);
      return;
    }
    const start = performance.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((performance.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(id);
  }, [active]);

  return elapsedSec;
}
