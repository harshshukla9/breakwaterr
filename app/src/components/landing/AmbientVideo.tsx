'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useScenery } from './SceneryProvider';

type Scene = 'treasury-harbor' | 'yield-engine' | 'protected-vault';

export default function AmbientVideo({ scene, alt, priority = false, className = '' }: {
  scene: Scene;
  alt: string;
  priority?: boolean;
  className?: string;
}) {
  const { allowed } = useScenery();
  const container = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const [visited, setVisited] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (entry.isIntersecting) setVisited(true);
    }, { threshold: 0.01 });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const syncPlayback = () => {
      if (allowed && visible && !failed && !document.hidden) {
        void element.play().catch(() => setPlaying(false));
      } else {
        element.pause();
        setPlaying(false);
      }
    };
    syncPlayback();
    document.addEventListener('visibilitychange', syncPlayback);
    return () => {
      element.pause();
      document.removeEventListener('visibilitychange', syncPlayback);
    };
  }, [allowed, visible, visited, failed]);

  return (
    <div ref={container} className={`ambient-scene ${className}`}>
      <Image
        src={`/videos/${scene}-poster.jpg`}
        alt={alt}
        fill
        sizes={priority ? '100vw' : '(max-width: 900px) 100vw, 60vw'}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        quality={90}
        className="scene-poster"
      />
      <video
        ref={video}
        src={allowed && visited && !failed ? `/videos/${scene}.mp4` : undefined}
        poster={`/videos/${scene}-poster.jpg`}
        className={`scene-video ${playing && allowed ? 'is-playing' : ''}`}
        muted
        loop
        playsInline
        preload="none"
        aria-hidden="true"
        onPlaying={() => setPlaying(true)}
        onError={() => { setFailed(true); setPlaying(false); }}
      />
    </div>
  );
}
