import { useState, type FormEvent } from "react";
import { cancelBookingByReference, lookupBooking, useAction } from "wasp/client/operations";
import { ArrowLeft } from "lucide-react";
import "./Booking.css";

// Public "manage my booking" page for guests without an account (T-21, F-06): reference + phone.
export default function BookingLookupPage() {
  const params = new URLSearchParams(window.location.search);
  const [reference, setReference] = useState(params.get("ref") ?? "");
  const [phone, setPhone] = useState("");
  const [booking, setBooking] = useState<any>(null);
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = useAction(cancelBookingByReference);

  const find = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    setBooking(null);
    setBusy(true);
    try {
      setBooking(await lookupBooking({ reference, phone }));
    } catch (caught) {
      setMessage({ text: caught instanceof Error ? caught.message : "Something went wrong. Try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const cancelIt = async () => {
    if (!window.confirm("Cancel this booking?")) return;
    setBusy(true);
    try {
      await cancel({ reference, phone });
      setBooking({ ...booking, status: "CANCELLED", canCancel: false });
      setMessage({ text: "Your booking is cancelled. Thanks for letting us know!", tone: "success" });
    } catch (caught) {
      setMessage({ text: caught instanceof Error ? caught.message : "Could not cancel.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="booking-page">
      <header className="public-nav booking-nav wrap"><a className="brand-mark" href="/">PLAYBOX<span>+</span></a><a href="/book" className="back-link"><ArrowLeft size={16} /> Book a slot</a></header>
      <div className="lookup-layout wrap">
        <form className="booking-form lookup-form" onSubmit={find}>
          <div className="form-heading"><span>?</span><div><h2>Find your booking</h2><p>Use the reference from your confirmation and the phone number you booked with.</p></div></div>
          <div className="booking-fields">
            <label>Reference<input value={reference} onChange={(event) => setReference(event.target.value)} required minLength={8} maxLength={12} placeholder="e.g. 6A2B8F85" autoCapitalize="characters" /></label>
            <label>Phone number<input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" autoComplete="tel" required minLength={6} maxLength={32} /></label>
          </div>
          <button className="button button-primary submit-booking" type="submit" disabled={busy}>{busy ? "Checking…" : "Find booking"}</button>
          {message && <p className={`booking-notice ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
          {booking && <div className="lookup-result">
            <p className="eyebrow">Ref {booking.reference}</p>
            <h3>{booking.serviceName} × {booking.units}</h3>
            <p>{new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${booking.date}T00:00:00Z`))} at {booking.startTime} · {booking.partySize} {booking.partySize === 1 ? "player" : "players"} · {booking.name}</p>
            <p><span className={`booking-status ${booking.status.toLowerCase()}`}>{booking.status.replace("_", " ").toLowerCase()}</span></p>
            {booking.canCancel ? <button type="button" className="button button-dark" disabled={busy} onClick={() => void cancelIt()}>Cancel this booking</button>
              : booking.status === "CONFIRMED" ? <p className="booking-footnote">It's too close to the start to cancel online. Please call{booking.cafePhone ? ` ${booking.cafePhone}` : " the cafe"}.</p> : null}
          </div>}
        </form>
      </div>
    </main>
  );
}
