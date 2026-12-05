import { useState, type FormEvent } from "react";
import { logout, useAuth } from "wasp/client/auth";
import { cancelMyBooking, changeOwnPassword, getMyBookings, useAction, useQuery } from "wasp/client/operations";
import { ArrowLeft, KeyRound, LogOut } from "lucide-react";

// Any signed-in user can change their password here. Admins and staff reach it from the console.
export default function AccountPage() {
  const { data: user } = useAuth();
  const changePassword = useAction(changeOwnPassword);
  const myBookings = useQuery(getMyBookings);
  const cancelBooking = useAction(cancelMyBooking);
  const [bookingMessage, setBookingMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [saving, setSaving] = useState(false);
  const isStaff = user?.role === "ADMIN" || user?.role === "STAFF";
  const email = (user as { email?: string | null } | undefined)?.email ?? user?.identities?.email?.id ?? "";

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage(null);
    if (form.newPassword !== form.confirmPassword) {
      setMessage({ text: "The new passwords don't match.", tone: "error" });
      return;
    }
    setSaving(true);
    try {
      await changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setMessage({ text: "Password changed. Signing you out on every device…", tone: "success" });
      // The server ended every session; sign in again with the new password.
      setTimeout(() => void logout(), 1500);
    } catch (caught) {
      setMessage({ text: caught instanceof Error ? caught.message : "The password could not be changed.", tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="auth-page">
      <a className="brand-mark" href="/">PLAYBOX<span>+</span></a>
      <section className="auth-panel account-panel">
        <p className="eyebrow">Your account</p>
        <h1>Keep it locked.</h1>
        <p className="account-meta">Signed in as <strong>{email || "your account"}</strong>{user?.role ? ` · ${user.role.toLowerCase()}` : ""}</p>
        {user?.mustChangePassword && <p className="booking-notice error" role="alert">You're using a temporary password. Choose your own to continue.</p>}
        <form className="stack-form" onSubmit={submit}>
          <label>Current password<input type="password" autoComplete="current-password" required value={form.currentPassword} onChange={(event) => setForm({ ...form, currentPassword: event.target.value })} /></label>
          <label>New password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={form.newPassword} onChange={(event) => setForm({ ...form, newPassword: event.target.value })} /></label>
          <label>Repeat new password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={form.confirmPassword} onChange={(event) => setForm({ ...form, confirmPassword: event.target.value })} /></label>
          <p className="form-hint">At least 12 characters, with a letter and a number. Changing it signs you out everywhere.</p>
          {message && <p className={`booking-notice ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
          <button className="button button-primary" type="submit" disabled={saving}><KeyRound size={16} /> {saving ? "Saving…" : "Change password"}</button>
        </form>
        <section className="my-bookings" aria-labelledby="my-bookings-title">
          <h2 id="my-bookings-title">My bookings</h2>
          {bookingMessage && <p className={`booking-notice ${bookingMessage.tone}`} role={bookingMessage.tone === "error" ? "alert" : "status"}>{bookingMessage.text}</p>}
          {myBookings.isLoading ? <p className="form-hint">Loading…</p> : (myBookings.data?.bookings ?? []).length ? <ul>{myBookings.data!.bookings.map((booking: any) => <li key={booking.id} className={booking.upcoming ? "" : "past"}>
            <div><strong>{booking.serviceName}</strong><small>{new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${booking.date}T00:00:00Z`))} · {booking.startTime} · {booking.partySize} {booking.partySize === 1 ? "player" : "players"} · Ref {booking.reference}</small></div>
            <span className={`booking-status ${booking.status.toLowerCase()}`}>{booking.status.replace("_", " ").toLowerCase()}</span>
            {booking.canCancel && <button type="button" className="cancel-action" onClick={async () => {
              if (!window.confirm(`Cancel your ${booking.serviceName} booking at ${booking.startTime}?`)) return;
              setBookingMessage(null);
              try { await cancelBooking({ bookingId: booking.id }); setBookingMessage({ text: "Booking cancelled.", tone: "success" }); }
              catch (caught) { setBookingMessage({ text: caught instanceof Error ? caught.message : "Could not cancel.", tone: "error" }); }
            }}>Cancel</button>}
          </li>)}</ul> : <p className="form-hint">Bookings you make while signed in will show up here. <a href="/book">Book a slot</a></p>}
          <p className="form-hint">You can cancel online until an hour before your booking. After that, please call{myBookings.data?.phone ? ` ${myBookings.data.phone}` : " the cafe"}.</p>
        </section>
        <div className="account-links">
          {isStaff ? <a href="/admin"><ArrowLeft size={15} /> Back to cafe operations</a> : <a href="/"><ArrowLeft size={15} /> Back to Playbox</a>}
          <button type="button" onClick={() => void logout()}><LogOut size={15} /> Sign out</button>
        </div>
      </section>
    </main>
  );
}
