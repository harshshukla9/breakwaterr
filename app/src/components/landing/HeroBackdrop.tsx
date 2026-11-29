'use client';

import AmbientVideo from './AmbientVideo';
import { useScenery } from './SceneryProvider';
import styles from './Hero.module.css';

const WAVES = [
  {
    color: 'var(--turquoise)',
    duration: '28s',
    path: 'M0 28 C240 5 480 5 720 28 C960 51 1200 51 1440 28 C1680 5 1920 5 2160 28 C2400 51 2640 51 2880 28 V160 H0 Z',
  },
  {
    color: 'color-mix(in srgb, var(--turquoise), var(--ice))',
    duration: '36s',
    path: 'M0 66 C240 48 480 48 720 66 C960 84 1200 84 1440 66 C1680 48 1920 48 2160 66 C2400 84 2640 84 2880 66 V160 H0 Z',
  },
  {
    color: 'var(--ice)',
    duration: '44s',
    path: 'M0 106 C240 92 480 92 720 106 C960 120 1200 120 1440 106 C1680 92 1920 92 2160 106 C2400 120 2640 120 2880 106 V160 H0 Z',
  },
] as const;

export default function HeroBackdrop() {
  const { allowed } = useScenery();

  return (
    <>
      <div className={styles.backdrop}>
        <AmbientVideo scene="treasury-harbor" alt="A snowy treasury harbor beside turquoise water and distant mountains." priority className="hero-scene" />
        <div className={styles.scrim} aria-hidden="true" />
      </div>
      <svg className={styles.waves} viewBox="0 0 1440 160" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {WAVES.map((wave) => (
          <path key={wave.color} d={wave.path} fill={wave.color}>
            {allowed && <animateTransform attributeName="transform" type="translate" from="0 0" to="-1440 0" dur={wave.duration} repeatCount="indefinite" />}
          </path>
        ))}
      </svg>
    </>
  );
}
