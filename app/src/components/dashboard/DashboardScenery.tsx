'use client';

import Image from 'next/image';
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';

const mediaQuery = '(prefers-reduced-motion: reduce)';
const SceneryContext = createContext({ allowed: false, reducedMotion: true });

function subscribe(listener: () => void) {
  const preference = window.matchMedia(mediaQuery);
  preference.addEventListener('change', listener);
  return () => preference.removeEventListener('change', listener);
}

export function DashboardSceneryProvider({ children }: { children: React.ReactNode }) {
  const reducedMotion = useSyncExternalStore(subscribe, () => window.matchMedia(mediaQuery).matches, () => true);
  return <SceneryContext.Provider value={{ reducedMotion, allowed: !reducedMotion }}>{children}</SceneryContext.Provider>;
}

export function DashboardBackground({ scene }: { scene: 'treasury-harbor' | 'yield-engine' | 'protected-vault' }) {
  const { allowed, reducedMotion } = useContext(SceneryContext);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const sync = () => {
      if (allowed && !failed && !document.hidden) void element.play().catch(() => setPlaying(false));
      else element.pause();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => { element.pause(); document.removeEventListener('visibilitychange', sync); };
  }, [allowed, failed]);

  return <div className="dashboard-background">
    <Image src={`/videos/${scene}-poster.jpg`} alt="" fill sizes="100vw" loading="eager" fetchPriority="high" quality={90} className="dashboard-scene-poster" />
    <video ref={video} src={!reducedMotion && !failed ? `/videos/${scene}.mp4` : undefined} poster={`/videos/${scene}-poster.jpg`} className={`dashboard-scene-video ${playing && allowed ? 'is-playing' : ''}`} muted loop playsInline preload="none" aria-hidden="true" onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => { setFailed(true); setPlaying(false); }} />
  </div>;
}
