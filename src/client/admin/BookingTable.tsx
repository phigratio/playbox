import { bookingDayKey, bookingDayLabel, todayKey } from "./format";

// What staff can do with a booking right now, in cafe time: check in only on the day from
// checkInEarlyMinutes before the start (T-11), mark a no-show once the start has passed.
function bookingTiming(booking: any, settings: any) {
  const timeZone = settings?.timeZone ?? "Asia/Dhaka";
  const today = todayKey(timeZone);
  const day = bookingDayKey(booking.bookingDay);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const nowMinutes = Number(parts.find((part) => part.type === "hour")?.value) * 60 + Number(parts.find((part) => part.type === "minute")?.value);
  const start = Number(booking.startTime.slice(0, 2)) * 60 + Number(booking.startTime.slice(3, 5));
  const opensAt = start - Number(settings?.checkInEarlyMinutes ?? 30);
  const started = day < today || (day === today && nowMinutes >= start);
  return { canCheckIn: day === today && nowMinutes >= opensAt, started, opensAt: `${String(Math.floor(Math.max(0, opensAt) / 60)).padStart(2, "0")}:${String(Math.max(0, opensAt) % 60).padStart(2, "0")}`, isToday: day === today, isPast: day < today };
}

export default function BookingTable({ bookings, onCheckIn, onCancel, onNoShow, settings }: { bookings: any[]; onCheckIn: (id: string) => void; onCancel: (id: string) => void; onNoShow: (id: string) => void; settings: any }) {
  if (!bookings.length) return <p className="empty-note">No reservations for this view.</p>;
  return <div className="booking-table-wrap"><table className="booking-table"><thead><tr><th>Guest</th><th>When</th><th>Service</th><th>Players</th><th>Source</th><th>Status</th><th>Action</th></tr></thead><tbody>{bookings.map((booking) => {
    const open = !booking.visit && booking.status === "CONFIRMED";
    const timing = bookingTiming(booking, settings);
    return <tr key={booking.id} className={timing.isPast && open ? "overdue" : ""}><td><strong>{booking.name}</strong><small>{booking.phone}</small></td><td>{bookingDayLabel(booking.bookingDay)}<small>{booking.startTime}{timing.isPast && open ? " · overdue" : ""}</small></td><td><strong>{booking.serviceName}</strong><small>{booking.units} {booking.units === 1 ? "unit" : "units"} · {booking.durationMinutes} min</small></td><td>{booking.partySize}</td><td><span className="source-tag">{booking.source === "PHONE" ? "Phone" : "Online"}</span></td><td><span className={`booking-status ${booking.status.toLowerCase()}`}>{booking.status.replace("_", " ").toLowerCase()}</span></td><td><div className="table-actions">
      {open && timing.canCheckIn && <button className="text-action" onClick={() => onCheckIn(booking.id)}>Check in</button>}
      {open && timing.isToday && !timing.canCheckIn && <span className="action-hint" title="Check-in opens shortly before the booking">From {timing.opensAt}</span>}
      {open && timing.started && <button className="cancel-action" title="Guest didn't come: frees the unit" onClick={() => { if (window.confirm(`Mark ${booking.name} (${booking.startTime}) as a no-show?`)) onNoShow(booking.id); }}>No-show</button>}
      {open && !timing.isPast && <button className="cancel-action" title="Cancel booking" onClick={() => onCancel(booking.id)}>Cancel</button>}
    </div></td></tr>;
  })}</tbody></table></div>;
}
