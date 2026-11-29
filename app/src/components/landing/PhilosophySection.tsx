import AmbientVideo from "./AmbientVideo";

export default function PhilosophySection() {
  return (
    <section className="philosophy section-shell" id="risk-controls" aria-labelledby="risk-heading">
      <h2 id="risk-heading">Risk controls</h2>
      <div className="philosophy-grid">
        <div className="vault-frame">
          <AmbientVideo
            scene="protected-vault"
            alt="A timber vault in a quiet snowy landscape — Breakwater’s weekend risk shelter."
          />
        </div>
        <div className="philosophy-copy">
          <div>
            <p className="eyebrow">Market hours awareness</p>
            <p>
              SessionClock turns chain time into SESSION, EXTENDED, CLOSING_SOON, or CLOSED. Before weekends and NYSE
              holidays, LeverageGuard trims LTV so Monday gaps cannot wipe a balanced position.
            </p>
          </div>
          <div>
            <p className="eyebrow">Exits never gated</p>
            <p>
              Withdraw, repay, and close-all skip the guard. Cash out and Boost still ask LeverageGuard. If the processor
              is down, you can still leave — risk-increasing actions fail closed.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
