import Image from "next/image";
import { ArrowUpRight } from "lucide-react";
import AmbientVideo from "./AmbientVideo";

export default function ServicesSection() {
  return (
    <section className="services section-shell" aria-labelledby="services-heading">
      <div className="section-heading">
        <h2 id="services-heading">What ships</h2>
        <span className="eyebrow">Circuits · vault · Morpho · DEX</span>
      </div>
      <div className="services-grid">
        <article className="service-card frost">
          <div className="service-video">
            <AmbientVideo scene="treasury-harbor" alt="Snowy harbor beside turquoise water — idle USDC at rest." />
          </div>
          <div className="service-copy">
            <p className="eyebrow">Idle yield</p>
            <h3>Cash waits in the vault</h3>
            <p>
              Deposit USDC once. Between buys it sits in an ERC-4626 vault. Each tick withdraws just enough for the
              basket swap, with oracle-bounded minOut.
            </p>
          </div>
        </article>
        <article className="service-card frost">
          <div className="service-video">
            <AmbientVideo scene="protected-vault" alt="Protected vault in snow — cash out without selling stocks." />
          </div>
          <div className="service-copy">
            <p className="eyebrow">Cash out & Boost</p>
            <h3>Borrow without selling</h3>
            <p>
              Balanced profile caps weekday LTV at 35% and weekends at 25%. Boost loops up to ~1.3x while the market is
              open, then trims before the close.
            </p>
          </div>
        </article>
      </div>
    </section>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer section-shell">
      <div className="footer-line">
        <a href="#top" className="wordmark" aria-label="Breakwater home">
          <Image src="/breakwater-logo.svg" width={23} height={23} alt="" aria-hidden="true" />
          BREAKWATER
        </a>
        <a href="#how-it-works">
          How Breakwater works <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
      <p className="disclaimer">
        Not offered to US persons. Contracts are unaudited — use small amounts. Demo deployments may use mock Morpho /
        xStocks; yield and prices are not real financial products.
      </p>
    </footer>
  );
}
