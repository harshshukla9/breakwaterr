'use client';

import Aurora from './react-bits/Aurora';
import { useScenery } from './SceneryProvider';

const ICE_COLORS = ['#A4DFEF', '#52CDE5', '#E5F7FA'];

export default function LandingGradient() {
  const { allowed } = useScenery();

  return (
    <div className="landing-gradient" aria-hidden="true">
      {allowed && <Aurora colorStops={ICE_COLORS} amplitude={0.55} blend={0.85} speed={0.14} lightMode />}
    </div>
  );
}
