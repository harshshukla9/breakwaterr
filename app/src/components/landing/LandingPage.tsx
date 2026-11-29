import AboutSection from "./AboutSection";
import FeaturedVideoSection from "./FeaturedVideoSection";
import Index from "./Index";
import LandingGradient from "./LandingGradient";
import Navigation from "./Navigation";
import PhilosophySection from "./PhilosophySection";
import ServicesSection, { SiteFooter } from "./ServicesSection";
import { SceneryProvider } from "./SceneryProvider";

/** Full Bilvia-style marketing surface with Breakwater product copy. */
export default function LandingPage() {
  return (
    <SceneryProvider>
      <div className="landing-page">
        <LandingGradient />
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <Navigation />
        <main id="main-content" tabIndex={-1}>
          <Index />
          <AboutSection />
          <FeaturedVideoSection />
          <PhilosophySection />
          <ServicesSection />
        </main>
        <SiteFooter />
      </div>
    </SceneryProvider>
  );
}
