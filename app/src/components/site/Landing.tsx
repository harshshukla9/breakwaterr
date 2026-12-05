"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@/lib/wallet";
import { ConnectWalletModal, TERMS_KEY } from "@/components/ConnectWalletModal";
import { mountGlassX } from "@/lib/fx/glassX";
import { mountScene } from "@/lib/fx/guardChip";
import { Icon, Logo, NetworkBanner, ThemeToggle, Ticker } from "./bits";

type Verdict = "ok" | "no" | "trim" | "free";

const WEEK: { when: string; title: string; big: string; sub: string; verdict: string; k: Verdict; barW?: string }[] = [
  { when: "Mon 14:30 UTC", title: "Autopilot buys", big: "$50.00", sub: "NVDAx 60% and SPYx 40%. Fee $0.13.", verdict: "C1 TradeGuard · Approved", k: "ok" },
  { when: "Tue 15:10 UTC", title: "Cash out", big: "$300.00", sub: "Borrowed against your stocks at 31% LTV.", verdict: "C3 LeverageGuard · Approved", k: "ok", barW: "44.3%" },
  { when: "Wed 16:00 UTC", title: "Over the cap", big: "$450.00", sub: "Would have taken the loan to 46% LTV.", verdict: "C3 LeverageGuard · Denied", k: "no", barW: "65.7%" },
  { when: "Fri 19:00 UTC", title: "Trim before close", big: "31% → 25%", sub: "Vault cash first, then only the stock it needs.", verdict: "C2 closing soon · C3 Trim", k: "trim", barW: "35.7%" },
  { when: "Mon 14:30 UTC", title: "Monday gap", big: "−45%", sub: "Loan rises to 45.5% LTV. Still under 62.5%. Simulated.", verdict: "Safe · C4 Breaker watching", k: "ok", barW: "65%" },
  { when: "Any time", title: "Exit", big: "$0", sub: "Withdraw, repay or close. No circuit in the way.", verdict: "Skips the guard", k: "free" },
];

const VERDICT_COLOR: Record<Verdict, string> = { ok: "var(--ok)", no: "var(--no)", trim: "var(--wa)", free: "var(--ac)" };
const VERDICT_ICON = { ok: "ok", no: "no", trim: "trim", free: "go" } as const;

const CIRCUITS = [
  { id: "C1", name: "TradeGuard", q: "Can this buy go ahead?", size: "51 NAND" },
  { id: "C2", name: "SessionClock", q: "Is the US market open, closing soon or closed?", size: "98 NAND" },
  { id: "C3", name: "LeverageGuard", q: "Is this loan allowed, and is a trim due?", size: "135 NAND" },
  { id: "C4", name: "Breaker", q: "Should buys and loans pause because prices broke?", size: "7 NAND + 1 LATCH" },
];

const EXITS = [
  ["Withdraw", "Move your funds back to your wallet."],
  ["Repay", "Pay down your loan at any time."],
  ["Close all", "Shut down the whole position at once."],
];

const FAQ = [
  ["Why trim the loan on Friday?", "US stocks can open much lower on Monday than they closed on Friday. Trimming to 25% LTV before weekends and holidays leaves room for that gap."],
  ["Will the trim sell my stocks?", "It spends vault cash first. It sells stock only if the cash is not enough, and only as much as it needs."],
  ["Can a circuit block my withdrawal?", "No. Withdraw, repay and close all skip the guard, even when the Breaker has paused buys and loans."],
  ["How are the circuits kept honest?", "Every possible input to C1, C2 and C3 is tested. Any change to a circuit waits 24 hours before it goes live."],
  ["What does it cost?", "0.25% per buy and 0.20% once per loan. Exits are free. A 10% fee on vault yield is planned but not built."],
  ["Where does my cash wait between buys?", "In a Morpho vault, where it earns yield until each buy."],
  ["Who can use Breakwater?", "Not US persons or people in restricted countries. The contracts are unaudited, so use small amounts. Right now it runs on testnet with test tokens."],
];

const INDEX = [
  ["fees", "Fees"],
  ["how", "How"],
  ["week", "Week"],
  ["guard", "Guard"],
  ["circuits", "Circuits"],
  ["exits", "Exits"],
  ["faq", "FAQ"],
  ["start", "Start"],
];

const reducedMotion = () => {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

export default function Landing() {
  const w = useWallet();
  const [walletOpen, setWalletOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [showIdx, setShowIdx] = useState(false);
  const [active, setActive] = useState("");
  const [wkStatic, setWkStatic] = useState(false);
  const [mon, setMon] = useState(false);
  const [faqOpen, setFaqOpen] = useState(-1);

  const hero = useRef<HTMLElement>(null);
  const core = useRef<HTMLCanvasElement>(null);
  const heroText = useRef<HTMLDivElement>(null);
  const heroFx = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLCanvasElement>(null);
  const week = useRef<HTMLElement>(null);
  const wkPin = useRef<HTMLDivElement>(null);
  const wkFill = useRef<HTMLDivElement>(null);
  const wkBar = useRef<HTMLDivElement>(null);
  const wkCards = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => setAccepted(localStorage.getItem(TERMS_KEY) === "1"), []);

  // Loader: the logo draws itself once, then fades.
  useEffect(() => {
    const t = setTimeout(() => setLoaded(true), 1100);
    return () => clearTimeout(t);
  }, []);

  // Glass X hero: the camera zooms in as the pinned section scrolls; text and chips fade over the first 30%.
  useEffect(() => {
    const cv = core.current;
    if (!cv) return;
    const fx = mountGlassX(cv, hero.current, (p: number) => {
      const o = Math.max(0, 1 - p / 0.3);
      if (heroText.current) {
        heroText.current.style.opacity = o.toFixed(3);
        heroText.current.style.transform = `translateY(${(-p * 160).toFixed(1)}px)`;
      }
      if (heroFx.current) heroFx.current.style.opacity = Math.max(0, 1 - p / 0.2).toFixed(3);
      cv.style.opacity = (1 - Math.max(0, (p - 0.8) / 0.2) * 0.65).toFixed(3);
    });
    return () => fx.stop();
  }, []);

  // Guard chip: C2 closing soon and C3 trim due, as on a Friday evening.
  useEffect(() => {
    if (!chip.current) return;
    const s = mountScene(chip.current, "chip", ["k", "w", "w", "k"]);
    return () => s.stop();
  }, []);

  // Section index: appears after the hero, tracks the section in view.
  useEffect(() => {
    const onScroll = () => setShowIdx(window.scrollY > (hero.current?.offsetHeight ?? 1500) * 0.75);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    let io: IntersectionObserver | undefined;
    try {
      io = new IntersectionObserver(
        (es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)),
        { rootMargin: "-45% 0px -50% 0px" },
      );
      INDEX.forEach(([id]) => {
        const el = document.getElementById(id);
        if (el) io!.observe(el);
      });
    } catch {
      /* no IntersectionObserver: the index just doesn't highlight */
    }
    return () => {
      window.removeEventListener("scroll", onScroll);
      io?.disconnect();
    };
  }, []);

  // "One week on autopilot": six cards move along a curve as the pinned section scrolls.
  useEffect(() => {
    let raf = 0;
    const run = () => {
      const clearance = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bw-header-clearance")) || 0;
      // The walkthrough needs room below the sticky navbar; otherwise use the
      // same swipeable cards as mobile instead of clipping its title or cards.
      const st = reducedMotion() || window.innerWidth < 720 || window.innerHeight - clearance < 640;
      setWkStatic(st);
      const sec = week.current;
      if (!sec || st) {
        if (wkFill.current) wkFill.current.style.clipPath = "none";
        return;
      }
      const b = sec.getBoundingClientRect();
      const pin = wkPin.current?.offsetHeight ?? 820;
      const p = Math.min(1, Math.max(0, (clearance - b.top) / Math.max(1, b.height - pin)));
      const n = WEEK.length;
      wkCards.current.forEach((el, i) => {
        if (!el) return;
        const o = i - p * (n - 1);
        const ao = Math.abs(o);
        el.style.transform = `translateX(${(o * 340).toFixed(1)}px) translateZ(${(-ao * 170).toFixed(1)}px) rotateY(${Math.max(-62, Math.min(62, -o * 30)).toFixed(2)}deg)`;
        el.style.opacity = Math.max(0, Math.min(1, 1.3 - ao * 0.38)).toFixed(3);
        el.style.zIndex = String(100 - Math.round(ao * 10));
      });
      if (wkFill.current) wkFill.current.style.clipPath = `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)`;
      if (wkBar.current) wkBar.current.style.width = `${(p * 100).toFixed(2)}%`;
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        run();
      });
    };
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  // Once static, cards drop their scroll transforms.
  useEffect(() => {
    if (!wkStatic) return;
    wkCards.current.forEach((el) => {
      if (el) {
        el.style.transform = "";
        el.style.opacity = "";
        el.style.zIndex = "";
      }
    });
  }, [wkStatic]);

  const launch = () => setWalletOpen(true);

  return (
    <div className="bw-site">
      <div className={loaded ? "ld done" : "ld"} aria-hidden="true">
        <svg width="76" height="76" viewBox="0 0 26 26">
          <rect x="14" y="4" width="9" height="5" rx="1" fill="none" stroke="var(--tx)" strokeWidth="0.8" />
          <rect x="14" y="10.5" width="9" height="5" rx="1" fill="none" stroke="var(--tx)" strokeWidth="0.8" style={{ animationDelay: ".12s" }} />
          <rect x="14" y="17" width="9" height="5" rx="1" fill="none" stroke="var(--tx)" strokeWidth="0.8" style={{ animationDelay: ".24s" }} />
          <path d="M2 19c3 0 3.2-6 6.5-6 2.2 0 2.6 2.4 4.5 2.4" fill="none" stroke="var(--ac)" strokeWidth="1.2" strokeLinecap="round" style={{ animationDelay: ".3s" }} />
        </svg>
      </div>

      <a className="skip-link" href="#top">
        Skip to content
      </a>

      <nav className="hide-sm bw-index" aria-label="On this page" style={{ opacity: showIdx ? 1 : 0, pointerEvents: showIdx ? "auto" : "none" }}>
        {INDEX.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="mono" aria-current={active === id ? "location" : undefined} tabIndex={showIdx ? undefined : -1}>
            <span aria-hidden="true" className="bw-index-mark" />
            {label}
          </a>
        ))}
      </nav>

      <NetworkBanner />

      <header className="glass bw-header">
        <div className="bw-header-in">
          <a href="#top" className="bw-brand">
            <Logo />
            <span>Breakwater</span>
          </a>
          <nav className="hide-sm bw-pillnav bw-pillnav-quiet" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#guard">Weekend guard</a>
            <a href="#circuits">Circuits</a>
            <a href="#fees">Fees</a>
          </nav>
          <div className="bw-header-actions">
            <ThemeToggle />
            <button type="button" className="brk bw-launch" onClick={launch}>
              Launch app
            </button>
          </div>
        </div>
      </header>

      <Ticker />

      <main id="top" tabIndex={-1}>
        <section id="hero" ref={hero} className="hz bw-hero">
          <div className="hz-pin bw-hero-pin">
            <canvas
              ref={core}
              className="bw-hero-canvas"
              role="img"
              aria-label="A glass X built from stacked layers. A pulse of light climbs through it, and it grows as you scroll."
            />
            <div ref={heroFx} className="bw-hero-fx">
              <div className="glass mono hide-sm bw-float" style={{ top: 150, left: "max(24px, calc(50% - 500px))" }}>
                <Icon name="clock" color="var(--wa)" />
                <span>Fri 19:00 UTC · closing soon</span>
              </div>
              <div className="glass mono hide-sm bw-float" style={{ top: 340, right: "max(24px, calc(50% - 500px))" }}>
                <Icon name="ok" color="var(--ok)" />
                <span>LeverageGuard · trim to 25% · done</span>
              </div>
            </div>
            <div ref={heroText} className="bw-hero-text">
              <div className="bw-hero-copy">
                <a href="#fees" aria-label="Scroll to the details" className="bw-cue">
                  {[0, 0.2, 0.4].map((d) => (
                    <svg key={d} className="cue" width="22" height="9" viewBox="0 0 22 9" aria-hidden="true" style={{ animationDelay: `${d}s` }}>
                      <path d="M1 1l10 6 10-6" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  ))}
                </a>
                <h1 className="bw-h1">
                  Stocks on autopilot.
                  <br />
                  Guarded through the weekend.
                </h1>
                <p className="bw-lede">
                  Breakwater buys tokenized US stocks on your schedule, lends against them, and trims the loan before the market
                  closes. On-chain circuits approve every move.
                </p>
                <div className="bw-cta-row">
                  <button type="button" className="bw-btn bw-btn-solid bw-btn-lg" onClick={launch}>
                    Launch app
                  </button>
                  <a href="#guard" className="brk bw-btn-lg">
                    How the guard works
                  </a>
                </div>
              </div>
              <div className="mono bw-hero-foot">
                <span>Breakwater</span>
                <span>Autopilot for tokenized US stocks</span>
                <span>Built on X Layer</span>
              </div>
            </div>
          </div>
        </section>

        <section id="fees" className="bw-facts">
          <div className="bw-facts-in">
            {[
              ["0.25%", "per autopilot buy"],
              ["0.20%", "once per loan"],
              ["$0", "to withdraw, repay or close"],
              ["35% → 25%", "loan cap, weekday to weekend"],
            ].map(([v, k]) => (
              <div key={k} className="bw-fact">
                <div className="mono bw-fact-v">{v}</div>
                <div className="bw-fact-k">{k}</div>
              </div>
            ))}
          </div>
        </section>

        <section id="how" className="bw-section">
          <h2 className="bw-h2">How it works</h2>
          <div className="bw-steps">
            {[
              ["Deposit USDC", "It earns yield in a Morpho vault until each buy. Setup is one transaction."],
              ["Autopilot buys", "Pick up to 3 xStocks and a schedule, like $50 every Monday. TradeGuard approves each buy."],
              ["Cash out without selling", "Borrow USDC against your stocks, up to 35% LTV on weekdays. Before weekends the loan drops to 25%."],
            ].map(([t, d], i) => (
              <div key={t} className="bw-step">
                <div className="mono bw-step-n">{i + 1}</div>
                <h3>{t}</h3>
                <p>{d}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="week" ref={week} className={wkStatic ? "wk st bw-week" : "wk bw-week"}>
          <div ref={wkPin} className="wk-pin bw-week-pin">
            <div className="bw-week-head">
              <h2 className="bw-week-title bw-week-outline">One week on autopilot</h2>
              <div ref={wkFill} aria-hidden="true" className="bw-week-fill">
                <div className="bw-week-title">One week on autopilot</div>
              </div>
              <p className="mono bw-week-note">Sample week · {wkStatic ? "swipe" : "scroll"} to move through it</p>
            </div>
            <div className="wk-track bw-week-track" role="region" aria-label="Sample week cards" tabIndex={wkStatic ? 0 : undefined}>
              {WEEK.map((c, i) => (
                <article key={c.title} ref={(el) => void (wkCards.current[i] = el)} className="wk-card glass bw-week-card">
                  <div className="mono bw-week-meta">
                    <span>{c.when}</span>
                    <span>{i + 1} / 6</span>
                  </div>
                  <h3>{c.title}</h3>
                  <div className="mono bw-week-big">{c.big}</div>
                  <div className="bw-week-sub">{c.sub}</div>
                  {c.barW && (
                    <>
                      <div className="bw-mini-bar">
                        <div style={{ width: c.barW, background: VERDICT_COLOR[c.k] }} />
                        <i aria-hidden="true" />
                      </div>
                      <div className="mono bw-mini-scale">
                        <span>0%</span>
                        <span>35% cap</span>
                        <span>70%</span>
                      </div>
                    </>
                  )}
                  <div className="bw-grow" />
                  <div className="mono bw-week-verdict" style={{ color: VERDICT_COLOR[c.k] }}>
                    <Icon name={VERDICT_ICON[c.k]} />
                    <span>{c.verdict}</span>
                  </div>
                </article>
              ))}
            </div>
            <div className="wk-prog bw-week-prog">
              <div ref={wkBar} />
            </div>
          </div>
        </section>

        <section id="guard" className="bw-section">
          <div className="bw-narrow">
            <h2 className="bw-h2">Friday close. Monday gap.</h2>
            <p className="bw-body">
              US stocks can open far lower on Monday. Before every weekend and holiday, Breakwater trims your loan to 25% LTV. It
              spends vault cash first and sells only the stock it needs.
            </p>
          </div>
          <div role="group" aria-label="Show market day" className="bw-seg">
            <button type="button" aria-pressed={!mon} onClick={() => setMon(false)}>
              Friday close
            </button>
            <button type="button" aria-pressed={mon} onClick={() => setMon(true)}>
              Monday open, prices −45%
            </button>
          </div>
          <div className="bw-gap">
            <GapRow
              label="Unguarded loan"
              value={mon ? "63.6%" : "35.0%"}
              width={mon ? "79.5%" : "43.75%"}
              color={mon ? "var(--no)" : "var(--mu)"}
              note={mon ? ["no", "var(--no)", "Past the line. Can be liquidated."] : ["dash", "var(--mu)", "Held at 35% over the weekend"]}
            />
            <GapRow
              label="Breakwater loan"
              value={mon ? "45.5%" : "25.0%"}
              width={mon ? "56.875%" : "31.25%"}
              color={mon ? "var(--ok)" : "var(--ac)"}
              note={mon ? ["ok", "var(--ok)", "Safe. 17 points under the line."] : ["trim", "var(--wa)", "Trimmed to 25% at Fri 19:00 UTC"]}
            />
            <div className="mono bw-gap-scale">
              <span style={{ left: 0 }}>0%</span>
              <span style={{ left: "25%", transform: "translateX(-50%)" }}>20%</span>
              <span style={{ left: "50%", transform: "translateX(-50%)" }}>40%</span>
              <span style={{ left: "78.125%", transform: "translateX(-50%)", color: "var(--no)" }}>62.5% liquidation</span>
            </div>
          </div>
          <p className="bw-fine">
            Simulated market: 62.5% liquidation threshold and a 45% Monday gap. Real X Layer markets liquidate at 77 to 86% LTV.
          </p>
        </section>

        <section id="circuits" className="bw-section bw-split">
          <div>
            <canvas
              ref={chip}
              className="bw-chip-canvas"
              role="img"
              aria-label="A chip with four circuits, C1 to C4. Signals travel into each circuit and its logic gates light up with the decision."
            />
            <div className="mono bw-legend">
              <span>
                <Icon name="ok" size={13} color="var(--ok)" />
                Approved
              </span>
              <span>
                <Icon name="trim" size={13} color="var(--wa)" />
                Trim or warning
              </span>
              <span>
                <Icon name="no" size={13} color="var(--no)" />
                Denied
              </span>
            </div>
            <p className="bw-fine bw-center">Friday 19:00 UTC: market closing soon, trim due.</p>
          </div>
          <div>
            <h2 className="bw-h2">Four circuits approve every move.</h2>
            <p className="bw-body">
              They run on X Layer&apos;s TapeOut processor. Exits skip them, so withdraw, repay and close are never blocked.
            </p>
            <div className="bw-list">
              {CIRCUITS.map((c) => (
                <div key={c.id} className="bw-list-row bw-circuit">
                  <span className="mono bw-accent">{c.id}</span>
                  <div>
                    <div className="bw-strong">{c.name}</div>
                    <div className="bw-sub">{c.q}</div>
                  </div>
                  <span className="mono bw-meta">{c.size}</span>
                </div>
              ))}
            </div>
            <p className="bw-fine">Every possible input to C1, C2 and C3 is tested. A change to any circuit waits 24 hours before it goes live.</p>
          </div>
        </section>

        <section id="exits" className="bw-section bw-split bw-top">
          <div>
            <h2 className="bw-h2">Your exit is never blocked.</h2>
            <p className="bw-body bw-measure">
              The circuits guard buys and loans. Exits skip them, so even when the Breaker pauses everything else, you can still
              take your money out. Exits are free.
            </p>
          </div>
          <div className="bw-list">
            {EXITS.map(([t, d]) => (
              <div key={t} className="bw-list-row bw-exit">
                <span className="bw-accent">
                  <Icon name="go" />
                </span>
                <div>
                  <div className="bw-exit-t">{t}</div>
                  <div className="bw-sub">{d}</div>
                </div>
                <span className="mono bw-meta">$0 · no guard</span>
              </div>
            ))}
          </div>
        </section>

        <section id="faq" className="bw-section bw-faq-grid">
          <h2 className="bw-h2">Questions</h2>
          <div className="faq bw-faq">
            {FAQ.map(([q, a], i) => {
              const open = faqOpen === i;
              return (
                <div key={q} className="bw-faq-item">
                  <button
                    type="button"
                    className="bw-faq-q"
                    aria-expanded={open}
                    aria-controls={`faq-${i}`}
                    onClick={() => setFaqOpen(open ? -1 : i)}
                  >
                    <span>{q}</span>
                    <span className="mono bw-accent" aria-hidden="true">
                      {open ? "−" : "+"}
                    </span>
                  </button>
                  {open && (
                    <p id={`faq-${i}`} className="bw-faq-a">
                      {a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section id="start" className="bw-section bw-start">
          <h2 className="bw-h2 bw-h2-xl">Start with $50 a week.</h2>
          <p className="bw-body">Test tokens only. Connect MetaMask and set up in one transaction.</p>
          <div className="bw-cta-row">
            <button type="button" className="bw-btn bw-btn-solid bw-btn-lg" onClick={launch}>
              Launch app
            </button>
          </div>
        </section>
      </main>

      <footer className="bw-site-foot">
        <p>Not available to US persons or users in restricted countries. The contracts are unaudited, so use small amounts.</p>
        <p className="mono">Built for X Layer TapeOut Accelerate</p>
      </footer>

      <ConnectWalletModal open={walletOpen && !w.address} accepted={accepted} onAcceptedChange={setAccepted} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

function GapRow({
  label,
  value,
  width,
  color,
  note,
}: {
  label: string;
  value: string;
  width: string;
  color: string;
  note: [string, string, string];
}) {
  const [icon, noteColor, text] = note;
  return (
    <div>
      <div className="bw-gap-head">
        <span>{label}</span>
        <span className="mono">{value}</span>
      </div>
      <div className="bw-gap-bar">
        <div style={{ width, background: color }} />
        <i aria-hidden="true" />
      </div>
      <div className="bw-gap-note" style={{ color: noteColor }}>
        {icon === "dash" ? (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        ) : (
          <Icon name={icon as "ok" | "no" | "trim"} />
        )}
        <span>{text}</span>
      </div>
    </div>
  );
}
