import HeroBackdrop from "./HeroBackdrop";
import styles from "./Hero.module.css";

export default function Index() {
  return (
    <>
      <section className={`hero ${styles.hero}`} id="top" aria-labelledby="hero-heading">
        <HeroBackdrop />
        <div className="hero-content">
          <h1 id="hero-heading">
            Your xStocks.
            <br />
            <span>Guarded autopilot.</span>
          </h1>
          <p className="hero-description">
            Set a USDC cadence once. Idle cash earns vault yield. Circuits approve every buy, borrow, and weekend trim.
          </p>
        </div>
      </section>
      <div className={styles.waveBlend} aria-hidden="true" />
    </>
  );
}
