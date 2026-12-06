"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@/lib/wallet";
import { ConnectWalletModal, TERMS_KEY } from "@/components/ConnectWalletModal";
import { mountGlassX } from "@/lib/fx/glassX";
import { Icon, Logo, NetworkBanner, ThemeToggle, Ticker } from "./bits";

type Verdict = "ok" | "no" | "trim" | "free";

/** Sample week. Every number here is labelled Sample or Simulated on the page. */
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

/** Sample plan for the Autopilot tile: $50 every Monday for 8 weeks, 60% NVDAx and 40% SPYx. */
const PLAN_WEEKS = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => ({
  total: `$${k * 50}`,
  a: `${((k * 60) / 8) * 0.6 * 1.25}%`,
  b: `${((k * 60) / 8) * 0.4 * 1.25}%`,
}));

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
  ["product", "Product"],
  ["week", "Week"],
  ["guard", "Guard"],
  ["faq", "FAQ"],
  ["start", "Start"],
];

/** Three blobs, each with its own speeds and delays so they never move in step. */
const ORBS = [
  { dx: "13s", dy: "8.3s", d1: "-4s", d2: "-2s" },
  { dx: "17s", dy: "11.7s", d1: "-11s", d2: "-7s" },
  { dx: "21s", dy: "6.9s", d1: "-2s", d2: "-9s" },
];

export default function Landing() {
  const w = useWallet();
  const [walletOpen, setWalletOpen] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [active, setActive] = useState("");
  const [wkStatic, setWkStatic] = useState(false);
  const [mon, setMon] = useState(false);
  const [faqOpen, setFaqOpen] = useState(-1);

  const hero = useRef<HTMLElement>(null);
  const core = useRef<HTMLCanvasElement>(null);
  const heroText = useRef<HTMLDivElement>(null);
  const heroFx = useRef<HTMLDivElement>(null);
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

  // Pinned blocks stick just under the sticky header. The hero pin also fits the screen at rest,
  // below the banner, header and ticker, so the buttons are above the fold.
  useEffect(() => {
    const measure = () => {
      const header = document.querySelector<HTMLElement>(".bw-header");
      const root = document.documentElement;
      root.style.setProperty("--bw-header-h", `${header?.offsetHeight ?? 0}px`);
      if (hero.current) root.style.setProperty("--bw-hero-top", `${Math.round(hero.current.getBoundingClientRect().top + window.scrollY)}px`);
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    const header = document.querySelector<HTMLElement>(".bw-header");
    if (ro && header) ro.observe(header);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Glass X: the camera moves into it as the hero scrolls. Text fades by 30%, chips by 20%.
  useEffect(() => {
    const cv = core.current;
    if (!cv) return;
    const fx = mountGlassX(cv, hero.current, (p: number) => {
      if (heroText.current) {
        heroText.current.style.opacity = Math.max(0, 1 - p / 0.3).toFixed(3);
        heroText.current.style.transform = `translateY(${(-p * 160).toFixed(1)}px)`;
      }
      if (heroFx.current) heroFx.current.style.opacity = Math.max(0, 1 - p / 0.2).toFixed(3);
      cv.style.opacity = (1 - Math.max(0, (p - 0.8) / 0.2) * 0.65).toFixed(3);
    });
    return () => fx.stop();
  }, []);

  // Section index: shows after the hero, hides while the full-width week runs.
  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > Math.min(1500, (hero.current?.offsetHeight ?? 2000) * 0.75));
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    let io: IntersectionObserver | undefined;
    try {
      io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)), { rootMargin: "-45% 0px -50% 0px" });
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

  // Swipe row only on phones or with reduced motion. Everywhere else the section pins.
  useEffect(() => {
    let narrow: MediaQueryList, reduce: MediaQueryList;
    try {
      narrow = window.matchMedia("(max-width: 719px)");
      reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return;
    }
    const sync = () => setWkStatic(narrow.matches || reduce.matches);
    sync();
    narrow.addEventListener("change", sync);
    reduce.addEventListener("change", sync);
    return () => {
      narrow.removeEventListener("change", sync);
      reduce.removeEventListener("change", sync);
    };
  }, []);

  // "One week on autopilot": six cards move along a curve as the pinned section scrolls.
  useEffect(() => {
    if (wkStatic) {
      wkCards.current.forEach((el) => {
        if (!el) return;
        el.style.transform = "";
        el.style.opacity = "";
        el.style.zIndex = "";
      });
      if (wkFill.current) wkFill.current.style.clipPath = "none";
      return;
    }
    let raf = 0;
    const run = () => {
      raf = 0;
      const sec = week.current;
      if (!sec) return;
      const top = wkPin.current ? parseFloat(getComputedStyle(wkPin.current).top) || 0 : 0;
      const b = sec.getBoundingClientRect();
      const pin = wkPin.current?.offsetHeight ?? 820;
      const p = Math.min(1, Math.max(0, (top - b.top) / Math.max(1, b.height - pin)));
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
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [wkStatic]);

  const launch = () => setWalletOpen(true);
  const showIdx = pastHero && active !== "week";

  return (
    <div className="bw-site">
      <div className="bw-orbs" aria-hidden="true">
        {ORBS.map((o) => (
          <span key={o.dx} className="ob" style={{ ["--dx" as string]: o.dx, ["--dy" as string]: o.dy, animationDelay: o.d1 }}>
            <span className="orb" style={{ animationDelay: o.d2 }} />
          </span>
        ))}
      </div>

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

      <nav className="sidx bw-index" aria-label="On this page" style={{ opacity: showIdx ? 1 : 0, pointerEvents: showIdx ? "auto" : "none" }}>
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
            <a href="#product">Product</a>
            <a href="#guard">Weekend guard</a>
            <a href="#week">A week</a>
            <a href="#faq">FAQ</a>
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

      <main id="top" className="bw-site-main" tabIndex={-1}>
        <section id="hero" ref={hero} className="hz bw-hz">
          <div className="hz-pin bw-hz-pin">
            <canvas
              ref={core}
              className="bw-hz-canvas"
              role="img"
              aria-label="A glass X built from stacked layers. A pulse of light climbs through it, and it grows as you scroll."
            />
            <div ref={heroFx} className="bw-hz-fx">
              <div className="glass mono hide-sm bw-hz-chip bw-hz-chip-a">
                <Icon name="clock" color="var(--wa)" />
                <span>Fri 19:00 UTC · closing soon</span>
              </div>
              <div className="glass mono hide-sm bw-hz-chip bw-hz-chip-b">
                <Icon name="ok" color="var(--ok)" />
                <span>LeverageGuard · trim to 25% · done</span>
              </div>
            </div>
            <div ref={heroText} className="bw-hz-text">
              <div className="bw-hz-copy">
                <a href="#product" aria-label="Scroll to the details" className="bw-cue hide-sm">
                  {[0, 0.2, 0.4].map((d) => (
                    <svg key={d} className="cue" width="22" height="9" viewBox="0 0 22 9" aria-hidden="true" style={{ animationDelay: `${d}s` }}>
                      <path d="M1 1l10 6 10-6" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  ))}
                </a>
                <h1 className="bw-hz-h1">
                  Stocks on autopilot.
                  <br />
                  <span className="h1b">Guarded through the weekend.</span>
                </h1>
                <p className="hide-sm bw-hz-lede">
                  Breakwater buys tokenized US stocks on your schedule, lends against them, and trims the loan before the market closes.
                  On-chain circuits approve every move.
                </p>
                <div className="bw-cta-row">
                  <button type="button" className="bw-btn bw-btn-solid bw-btn-lg bw-glow" onClick={launch}>
                    Launch app
                  </button>
                  <a href="#guard" className="brk hide-sm bw-ghost-link">
                    How the guard works
                  </a>
                </div>
              </div>
              <div className="mono hide-sm bw-hz-meta">
                <span>Breakwater</span>
                <span>Autopilot for tokenized US stocks</span>
                <span>Built on X Layer</span>
              </div>
            </div>
          </div>
        </section>

        <div className="beam" aria-hidden="true" />
        <section id="product" className="bw-section bw-product">
          <h2 className="bw-h2-hero">Buy on schedule. Borrow without selling. Sleep through the weekend.</h2>
          <div className="bw-bento">
            <article className="bt gl bspan bw-tile-auto">
              <div className="mono bw-tile-k">Autopilot</div>
              <h3 className="bw-tile-h">Buys land on time, every time.</h3>
              <p className="bw-tile-p">
                Pick up to 3 xStocks and a schedule. Cash waits in a yield vault, then the buy goes through at the time you set. The guard
                checks each one first.
              </p>
              <div className="bw-grow bw-tile-gap" />
              <div className="bw-plan-chart" role="img" aria-label="Sample plan: $50 every Monday for 8 weeks, split 60% NVDAx and 40% SPYx, adding up to $400">
                {PLAN_WEEKS.map((wk) => (
                  <div key={wk.total} className="bw-plan-col">
                    <div className="mono bw-plan-total">{wk.total}</div>
                    <div className="bw-plan-b" style={{ height: wk.b }} />
                    <div className="bw-plan-a" style={{ height: wk.a }} />
                  </div>
                ))}
              </div>
              <div className="mono bw-plan-legend">
                <span>
                  <i aria-hidden="true" />
                  NVDAx 60%
                </span>
                <span>
                  <i aria-hidden="true" style={{ opacity: 0.38 }} />
                  SPYx 40%
                </span>
                <span>Sample plan: $50 every Monday</span>
              </div>
            </article>

            <article className="bt gl bspan bw-tile-5">
              <div className="mono bw-tile-k">Cash out</div>
              <div className="mono bw-tile-big">35%</div>
              <h3 className="bw-tile-h3">Borrow without selling.</h3>
              <p className="bw-tile-p">Take USDC against your stocks, up to 35% LTV on weekdays. 0.20% once per loan.</p>
            </article>

            <article className="bt gl bspan bw-tile-5">
              <div className="mono bw-tile-k" style={{ color: "var(--wa)" }}>
                Weekend trim
              </div>
              <div className="mono bw-tile-big bw-tile-big-sm">35% → 25%</div>
              <div className="bw-trim-bar" aria-hidden="true">
                <div />
                <div />
              </div>
              <p className="bw-tile-p">Every Friday at 19:00 UTC, and before holidays. Vault cash goes first, then only the stock it needs.</p>
            </article>

            <article className="bt gl bspan bw-tile-4">
              <div className="mono bw-tile-k">Idle cash</div>
              <h3 className="bw-tile-h4">Earns while it waits.</h3>
              <p className="bw-tile-p">Your USDC sits in a Morpho vault until each buy.</p>
              <div className="mono bw-tag">
                <span aria-hidden="true" className="bw-tag-dot" />
                Morpho vault
              </div>
            </article>

            <article className="bt gl bspan bw-tile-4">
              <div className="mono bw-tile-k">Fees</div>
              <h3 className="bw-tile-h4">Three numbers.</h3>
              <dl className="mono bw-fees">
                <dt>0.25%</dt>
                <dd>per buy</dd>
                <dt>0.20%</dt>
                <dd>once per loan</dd>
                <dt>$0</dt>
                <dd>to exit</dd>
              </dl>
            </article>

            <article className="bt gl bspan bw-tile-4">
              <div className="mono bw-tile-k" style={{ color: "var(--ok)" }}>
                Exits
              </div>
              <h3 className="bw-tile-h4">Never blocked.</h3>
              <p className="bw-tile-p">Withdraw, repay and close all skip the guard, even when buys and loans are paused.</p>
              <div className="mono bw-exit-tags">
                {["Withdraw", "Repay", "Close all"].map((t) => (
                  <span key={t}>
                    <Icon name="ok" />
                    {t}
                  </span>
                ))}
              </div>
            </article>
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
                <article key={c.title} ref={(el) => void (wkCards.current[i] = el)} className="wk-card bt gl bw-week-card">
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

        <div className="beam" aria-hidden="true" />
        <section id="guard" className="bw-section">
          <div className="bw-narrow">
            <h2 className="bw-h2">Friday close. Monday gap.</h2>
            <p className="bw-body">
              US stocks can open far lower on Monday. Before every weekend and holiday, Breakwater trims your loan to 25% LTV. It spends
              vault cash first and sells only the stock it needs.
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
          <div className="bt gl bw-gap">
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
          <p className="bw-fine">Simulated market: 62.5% liquidation threshold and a 45% Monday gap. Real X Layer markets liquidate at 77 to 86% LTV.</p>
        </section>

        <div className="beam" aria-hidden="true" />
        <section id="faq" className="bw-section bw-faq-grid">
          <h2 className="bw-h2">Questions</h2>
          <div className="faq bt bw-faq">
            {FAQ.map(([q, a], i) => {
              const open = faqOpen === i;
              return (
                <div key={q} className="bw-faq-item">
                  <button type="button" className="bw-faq-q" aria-expanded={open} aria-controls={`faq-${i}`} onClick={() => setFaqOpen(open ? -1 : i)}>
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

        <div className="beam" aria-hidden="true" />
        <section id="start" className="bw-section bw-start">
          <h2 className="bw-h2 bw-h2-xl">Start with $50 a week.</h2>
          <p className="bw-body">Test tokens only. Connect MetaMask and set up in one transaction.</p>
          <div className="bw-cta-row">
            <button type="button" className="bw-btn bw-btn-solid bw-btn-lg bw-glow" onClick={launch}>
              Launch app
            </button>
          </div>
        </section>
      </main>

      <footer className="bw-site-foot">
        <div className="beam" aria-hidden="true" />
        <div className="bw-foot-in">
          <div className="bw-foot-grid">
            <div className="bw-foot-brand">
              <a href="#top" className="bw-brand">
                <Logo />
                <span>Breakwater</span>
              </a>
              <p>
                Autopilot for tokenized US stocks on X Layer. It buys on your schedule, lends against what you hold, and trims the loan before
                every weekend.
              </p>
              <span className="mono bw-tag">
                <span aria-hidden="true" className="bw-tag-dot" style={{ background: "var(--wa)", boxShadow: "0 0 10px var(--wa)" }} />
                Testnet · Base Sepolia
              </span>
            </div>
            <nav aria-label="Product">
              <h2 className="mono bw-foot-h">Product</h2>
              <ul className="bw-foot-list">
                <li>
                  <a href="#product">Product</a>
                </li>
                <li>
                  <a href="#week">A week on autopilot</a>
                </li>
                <li>
                  <a href="#guard">Weekend guard</a>
                </li>
                <li>
                  <a href="#faq">FAQ</a>
                </li>
              </ul>
            </nav>
            <nav aria-label="App">
              <h2 className="mono bw-foot-h">App</h2>
              <ul className="bw-foot-list">
                <li>
                  <button type="button" onClick={launch}>
                    Launch app
                  </button>
                </li>
                <li>
                  <button type="button" onClick={launch}>
                    Dashboard
                  </button>
                </li>
                <li>
                  <a href="https://github.com/harshshukla9/breakwaterr">Source on GitHub</a>
                </li>
              </ul>
            </nav>
          </div>
          <div aria-hidden="true" className="ftw">
            Breakwater
          </div>
          <div className="bw-foot-base">
            <p>Not available to US persons or users in restricted countries. The contracts are unaudited, so use small amounts.</p>
            <p className="mono">Built for X Layer TapeOut Accelerate</p>
          </div>
        </div>
      </footer>

      <ConnectWalletModal open={walletOpen && !w.address} accepted={accepted} onAcceptedChange={setAccepted} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

function GapRow({ label, value, width, color, note }: { label: string; value: string; width: string; color: string; note: [string, string, string] }) {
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
