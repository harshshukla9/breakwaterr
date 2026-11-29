import { ArrowUpRight } from "lucide-react";
import AmbientVideo from "./AmbientVideo";

export default function FeaturedVideoSection() {
  return (
    <section className="featured section-shell" id="how-it-works" aria-label="How Breakwater works">
      <div className="featured-frame">
        <AmbientVideo
          scene="yield-engine"
          alt="An icy workshop where the autopilot routes USDC into xStock buys under circuit approval."
        />
        <div className="featured-shade" aria-hidden="true" />
        <div className="featured-content">
          <div className="featured-copy frost">
            <p className="eyebrow">The autopilot</p>
            <p>
              Pick up to three xStocks, weights, and a daily or weekly cadence. The keeper runs each buy; TradeGuard and
              SessionClock must allow it before any swap lands.
            </p>
          </div>
          <a href="#risk-controls" className="pill frost">
            Explore the guardrails <ArrowUpRight size={17} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
