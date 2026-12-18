'use client';

import HeroNetwork from './HeroNetwork';

/** The world network again, quieter, behind the closing call to action. */
export default function CloseNetwork() {
  return (
    <div className="rvx-close-bg" aria-hidden="true">
      <HeroNetwork className="rvx-hero-map" density={0.7} />
    </div>
  );
}
