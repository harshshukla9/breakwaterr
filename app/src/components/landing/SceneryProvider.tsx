'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';

const SceneryContext = createContext({ allowed: false });
const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(listener: () => void) {
  const preference = window.matchMedia(QUERY);
  preference.addEventListener('change', listener);
  return () => preference.removeEventListener('change', listener);
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches;
}

function getServerSnapshot() {
  return true;
}

export function SceneryProvider({ children }: { children: React.ReactNode }) {
  // Static posters are the server default; motion starts only when permitted.
  const reducedMotion = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return <SceneryContext.Provider value={{ allowed: !reducedMotion }}>{children}</SceneryContext.Provider>;
}

export function useScenery() {
  return useContext(SceneryContext);
}
