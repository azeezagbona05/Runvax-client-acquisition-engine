import HeroNetwork from '@/components/home/HeroNetwork';
import { Mark } from '@/components/auth/AuthShell';
import './scenes.css';

/** Plays after a successful login, while the first signed-in page loads. */
export default function WelcomeScene() {
  return (
    <div className="scene" role="status">
      <HeroNetwork className="scene-map" />
      <div className="welcome-ring"><Mark size={56} light /></div>
      <p className="scene-title">Welcome back</p>
      <p className="scene-note">Opening your workspace…</p>
    </div>
  );
}
