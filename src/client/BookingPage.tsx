import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router";
import "./Booking.css";
import { useAction, useQuery } from "wasp/client/operations";
import { createBooking, getAvailableSlots, getPublicCafeData } from "wasp/client/operations";
import { ArrowLeft, ArrowUpRight, Check, Clock3 } from "lucide-react";
import { Turnstile, turnstileSiteKey } from "./Turnstile";
import { useAuth } from "wasp/client/auth";

const todayKey = (timeZone = "Asia/Dhaka") => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
};

export default function BookingPage() {
  const location = useLocation();
  const requestedServiceId = new URLSearchParams(location.search).get("service");
  const [date, setDate] = useState(todayKey);
  const [partySize, setPartySize] = useState(2);
  const [serviceId, setServiceId] = useState(requestedServiceId ?? "default-ps5");
  const [units, setUnits] = useState(1);
  const [sessions, setSessions] = useState(1);
  const [selectedTime, setSelectedTime] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notice, setNotice] = useState("");
  const [reference, setReference] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);
  const onTurnstileToken = useCallback((token: string) => setTurnstileToken(token), []);
  const cafe = useQuery(getPublicCafeData);
  const { data: user } = useAuth();
  const services = cafe.data?.services ?? [];
  const selectedService = services.find((service: any) => service.id === serviceId) ?? services[0];
  const availability = useQuery(getAvailableSlots, { date, partySize, serviceId, units, sessions });
  const book = useAction(createBooking);
  const settings = cafe.data?.settings;

  useEffect(() => {
    if (services.length && !services.some((service: any) => service.id === serviceId)) setServiceId(services[0].id);
  }, [services, serviceId]);

  const submitBooking = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setNotice("");
    setReference("");
    try {
      const result = await book({ name, phone, date, startTime: selectedTime, partySize, serviceId, units, sessions, ...(turnstileSiteKey ? { turnstileToken } : {}) });
      setReference(result.id.slice(0, 8).toUpperCase());
      setNotice("You're on the list. We'll see you on the floor.");
      setSelectedTime("");
      setName("");
      setPhone("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That slot could not be booked. Choose another time.");
    } finally {
      // A Turnstile token is single-use: get a fresh one for the next attempt.
      if (turnstileSiteKey) setTurnstileReset((count) => count + 1);
    }
  };

  return (
    <main className="booking-page">
      <header className="public-nav booking-nav wrap"><a className="brand-mark" href="/">PLAYBOX<span>+</span></a><a href="/" className="back-link"><ArrowLeft size={16} /> Back to Playbox</a></header>
      <div className="booking-layout wrap">
        <section className="booking-intro"><p className="eyebrow"><span className="live-dot" />Reserve your next round</p><h1>Make it<br />a <span>Playbox</span> day.</h1><p>Choose an open slot for your crew. Need a hand? Call us and the team will book it for you.</p><a className="booking-phone" href={`tel:${String(settings?.phone || "+8801700000000").replace(/[^+\d]/g, "")}`}>Call {settings?.phone || "+880 1700 000000"}<ArrowUpRight size={16} /></a><div className="booking-rate"><Clock3 size={18} /><div><strong>{selectedService ? `${settings?.currency ?? "BDT"} ${selectedService.price}` : "Choose a service"}</strong><span>{selectedService ? `${selectedService.billingUnit === "HOURLY" ? "per unit / hour" : "per unit / session"} · ${selectedService.durationMinutes} min slots` : "Service pricing"}</span></div></div></section>
        <form className="booking-form" onSubmit={submitBooking}>
          <div className="form-heading"><span>01</span><div><h2>Choose your time</h2><p>Slots are shown in local cafe time.</p></div></div>
          <div className="booking-fields booking-service-fields"><label>Game or service<select value={serviceId} onChange={(event) => { setServiceId(event.target.value); setSelectedTime(""); setUnits(1); }} required>{services.map((service: any) => <option value={service.id} key={service.id}>{service.name} · {service.billingUnit === "HOURLY" ? `${settings?.currency ?? "BDT"} ${service.price} / unit / hr` : `${settings?.currency ?? "BDT"} ${service.price} / unit`}</option>)}</select></label></div>
          <div className="booking-fields">
            <label>Date<input type="date" min={todayKey(settings?.timeZone)} value={date} onChange={(event) => { setDate(event.target.value); setSelectedTime(""); }} required /></label>
            <label>Players<select value={partySize} onChange={(event) => { setPartySize(Number(event.target.value)); setSelectedTime(""); }}>
              {Array.from({ length: Math.min(12, Number(settings?.capacity ?? 32)) }, (_, index) => <option value={index + 1} key={index + 1}>{index + 1} {index === 0 ? "player" : "players"}</option>)}
            </select></label>
          </div>
          <div className="booking-fields units-field"><label>Equipment units<select value={units} onChange={(event) => { setUnits(Number(event.target.value)); setSelectedTime(""); }}>{Array.from({ length: Math.max(1, Math.min(8, Number(selectedService?.capacity ?? 1))) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} {index === 0 ? "unit" : "units"}</option>)}</select></label><label>Length<select value={sessions} onChange={(event) => { setSessions(Number(event.target.value)); setSelectedTime(""); }}>{[1, 2, 3].map((count) => <option key={count} value={count}>{count === 1 ? "1 session" : `${count} sessions`} · {count * Number(selectedService?.durationMinutes ?? 60)} min</option>)}</select></label><p>{selectedService?.description || "Choose how many stations or tables your group needs."}</p></div>
          <div className="slot-section"><div className="slot-heading"><h3>Available slots</h3><span>{availability.data?.slots?.length ?? 0} open</span></div>
            {availability.isLoading ? <p className="empty-note">Checking the floor…</p> : availability.data?.slots?.length ? <div className="slot-grid">
              {availability.data.slots.map((slot: any) => <button className={`slot-button ${selectedTime === slot.startTime ? "selected" : ""}`} type="button" key={slot.startTime} onClick={() => setSelectedTime(slot.startTime)} aria-pressed={selectedTime === slot.startTime}>{slot.startTime}<small>{slot.spotsLeft} units open</small></button>)}
            </div> : availability.data?.closed ? <p className="empty-note">Playbox is closed on this date{availability.data.closed !== "Closed" ? ` (${availability.data.closed})` : ""}. Please pick another day.</p> : <p className="empty-note">No open slots on this date. Try another day or call us.</p>}
          </div>
          <div className="form-heading customer-details-heading"><span>02</span><div><h2>Your details</h2><p>We’ll keep the spot under your name.</p></div></div>
          <div className="booking-fields">
            <label>Your name<input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" minLength={2} maxLength={80} required placeholder="Name for the booking" /></label>
            <label>Phone number<input value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" type="tel" minLength={6} maxLength={32} required placeholder="Best number to reach you" /></label>
          </div>
          {user && <p className="booking-account-note">Signed in: this booking will appear in <a href="/account">My bookings</a>, where you can cancel it.</p>}
          <Turnstile onToken={onTurnstileToken} resetKey={turnstileReset} />
          {notice && <p className={`booking-notice ${reference ? "success" : "error"}`} role="status">{reference && <Check size={17} />} {notice}{reference && <strong> Ref {reference}</strong>}{reference && <a className="manage-link" href={`/my-booking?ref=${reference}`}>Manage or cancel</a>}</p>}
          <button className="button button-primary submit-booking" type="submit" disabled={!selectedTime || !availability.data?.slots?.some((slot: any) => slot.startTime === selectedTime) || (!!turnstileSiteKey && !turnstileToken)}>{reference ? "Book another slot" : "Confirm booking"}<ArrowUpRight size={17} /></button>
          <p className="booking-footnote">Booking is free. Pay for your session and snacks at the cafe.</p>
        </form>
      </div>
    </main>
  );
}
