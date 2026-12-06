import { useQuery } from "wasp/client/operations";
import { getPublicCafeData } from "wasp/client/operations";
import { useAuth } from "wasp/client/auth";
import { ArrowUpRight, Clock3, MapPin, Phone, Zap } from "lucide-react";
import "./LandingServices.css";
import "./MobileNav.css";

const money = (amount: number, currency = "BDT") => new Intl.NumberFormat("en-BD", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "daily", a run such as "Sat–Thu" (wrapping across the week), or a list such as "Fri, Sat" (U05).
function openDaysLabel(openDays?: string | null) {
  const days = [...new Set(String(openDays ?? "0,1,2,3,4,5,6").split(",").filter((d) => /^[0-6]$/.test(d)).map(Number))].sort();
  if (days.length === 7) return "daily";
  if (!days.length) return "currently closed";
  for (let start = 0; start < 7; start++) {
    if (!days.includes(start) || days.includes((start + 6) % 7)) continue; // a run starts where the previous day is closed
    const run = Array.from({ length: days.length }, (_, i) => (start + i) % 7);
    if (days.length >= 3 && run.every((d) => days.includes(d))) return `${DAY_NAMES[run[0]]}–${DAY_NAMES[run[run.length - 1]]}`;
  }
  return days.map((d) => DAY_NAMES[d]).join(", ");
}

export default function LandingPage() {
  const { data: currentUser } = useAuth();
  const canOpenConsole = currentUser?.role === "ADMIN" || currentUser?.role === "STAFF";
  const { data } = useQuery(getPublicCafeData);
  const settings = data?.settings;
  const snacks = data?.snacks ?? [];
  const services = data?.services ?? [];
  const phone = settings?.phone || "+880 1700 000000";
  const brandName = settings?.brandName || "PLAYBOX";
  const startingPrice = services.length ? Math.min(...services.map((service: any) => Number(service.price))) : 250;

  return (
    <main className="public-page">
      <header className="public-nav wrap">
        <a className="brand-mark" href="/">{brandName}<span>+</span></a>
        <nav aria-label="Main navigation">
          <a href="#menu">Menu</a>
          <a href="#services">Games</a>
          <a href="#visit">Visit</a>
          {canOpenConsole && <a href="/admin">Crew console</a>}
          <a className="nav-book" href="/book">Book a slot <ArrowUpRight size={16} /></a>
        </nav>
      </header>

      <section className="hero wrap">
        <div className="hero-copy">
          <p className="eyebrow"><span className="live-dot" />{settings?.heroEyebrow || "Your next match starts here"}</p>
          <h1>{settings?.heroTitleLine1 || "Play hard."}<br /><span>{settings?.heroTitleLine2 || "Stay awhile."}</span></h1>
          <p className="hero-lede">{settings?.heroBody || "Good games, good people, and snacks that arrive before the next round."}</p>
          <div className="hero-actions">
            <a className="button button-primary" href="/book">Find your slot <ArrowUpRight size={17} /></a>
            <a className="phone-link" href={`tel:${phone.replace(/[^+\d]/g, "")}`}><Phone size={16} /> Call the floor</a>
          </div>
          <div className="hero-facts">
            <div><strong>{settings?.openingTime ?? "12:00"}</strong><span>Doors open</span></div>
            <div><strong>{settings?.closingTime ?? "23:00"}</strong><span>Last round</span></div>
            <div><strong>{money(startingPrice, settings?.currency)}</strong><span>starting service rate</span></div>
          </div>
        </div>
        <div className="hero-art">
          <img src={settings?.heroImageUrl || "https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=1200&q=85"} alt="Players gathered around a gaming station" />
          <div className="art-stamp"><Zap size={18} fill="currentColor" /><span>GOOD<br />GAMES<br />LIVE HERE</span></div>
          <div className="art-caption"><span>THE FLOOR IS YOURS</span><strong>Pick a time. Bring your crew.</strong></div>
        </div>
      </section>

      <section className="ticker" aria-label="Playbox highlights"><div className="ticker-inner"><span>PC + CONSOLE</span><i>✳</i><span>FRIENDS WELCOME</span><i>✳</i><span>FRESH SNACKS</span><i>✳</i><span>YOUR NEXT ROUND</span><i>✳</i><span>PC + CONSOLE</span></div></section>

      <section className="service-section wrap" id="services">
        <div className="section-heading"><div><p className="eyebrow">Pick your game</p><h2>Choose your arena.</h2></div><p>Every service has its own<br />rate and available times.</p></div>
        <div className="service-grid">{services.map((service: any, index: number) => <article className="service-item" key={service.id}><span className="service-number">{String(index + 1).padStart(2, "0")}</span><div className="service-copy"><p>{service.category}</p><h3>{service.name}</h3><span>{service.description || `${service.durationMinutes} minute session`}</span></div><div className="service-price"><strong>{money(Number(service.price), settings?.currency)}</strong><span>{service.billingUnit === "HOURLY" ? "per unit / hour" : "per unit / session"}</span><a href={`/book?service=${encodeURIComponent(service.id)}`}>Book <ArrowUpRight size={14} /></a></div></article>)}</div>
      </section>

      <section className="menu-section wrap" id="menu">
        <div className="section-heading"><div><p className="eyebrow">Between rounds</p><h2>Fuel the rematch.</h2></div><p>Order at the counter while you play.<br />Your tab stays with your session.</p></div>
        <div className="menu-list">
          {snacks.map((snack: any, index: number) => <div className="menu-row" key={snack.id ?? snack.name}><span className="menu-index">{String(index + 1).padStart(2, "0")}</span><div><h3>{snack.name}</h3><span>{snack.category}</span></div><strong>{money(Number(snack.price), settings?.currency)}</strong></div>)}
          {!snacks.length && <p className="empty-note">The menu is being restocked. Ask our crew for today's picks.</p>}
        </div>
      </section>

      <section className="visit-band" id="visit"><div className="wrap visit-content"><div><p className="eyebrow">Find the floor</p><h2>Your seat is<br />waiting.</h2></div><div className="visit-details"><p><MapPin size={18} /> {settings?.address || "Playbox Gaming Cafe"}</p><p><Clock3 size={18} /> {settings?.openingTime ?? "12:00"} to {settings?.closingTime ?? "23:00"}, {openDaysLabel(settings?.openDays)}</p><a href={`tel:${phone.replace(/[^+\d]/g, "")}`}><Phone size={18} /> {phone}</a><a className="button button-light" href="/book">Choose a time <ArrowUpRight size={17} /></a></div><div className="visit-graphic" aria-hidden="true">P<span>+</span></div></div></section>
      <footer className="wrap footer"><a className="brand-mark" href="/">{brandName}<span>+</span></a><span>{settings?.tagline || "Good games, better company."}</span><a href={canOpenConsole ? "/admin" : "/login"}>{canOpenConsole ? "Open crew console" : "Crew sign in"}</a></footer>
    </main>
  );
}
