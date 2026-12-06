import { useEffect, useState, type FormEvent } from "react";
import { logout, useAuth } from "wasp/client/auth";
import { useAction, useQuery } from "wasp/client/operations";
import {
  addSnackCharge,
  applyDiscount,
  removeSnackCharge,
  cancelBookingsByPhone,
  checkInGuest,
  checkOutGuest,
  createPhoneBooking,
  getAdminOverview,
  getAvailableSlots,
  listBookings,
  listClosedDays,
  addClosedDay,
  removeClosedDay,
  listTeam,
  markVisitPaid,
  saveCafeService,
  saveSnackItem,
  updateBookingStatus,
  updateCafeSettings,
  createTeamMember,
  resetUserPassword,
  setUserDisabled,
  setUserRole,
} from "wasp/client/operations";
import { BarChart3, CalendarDays, Check, Clock3, Coffee, FileSpreadsheet, Gamepad2, History, KeyRound, LogOut, Plus, Save, Settings2, UserCog, UserRound, Users } from "lucide-react";
import "./Admin.css";
import "./AdminMobile.css";
import "./ServiceAdmin.css";
import ReportsPanel from "./ReportsPanel";
import ActivityPanel from "./admin/ActivityPanel";
import BookingTable from "./admin/BookingTable";
import { billableMinutes, billedAtLabel, bookingDayKey, bookingDayLabel, durationLabel, money, todayKey } from "./admin/format";

const tabs = [
  { key: "overview", label: "Overview", icon: BarChart3 },
  { key: "bookings", label: "Bookings", icon: CalendarDays },
  { key: "floor", label: "Floor & bills", icon: Users },
  { key: "services", label: "Services & rates", icon: Gamepad2 },
  { key: "setup", label: "Cafe setup", icon: Settings2 },
  { key: "reports", label: "Reports", icon: FileSpreadsheet },
  { key: "team", label: "Team", icon: UserCog },
  { key: "activity", label: "Activity", icon: History },
];


export default function AdminDashboard() {
  const { data: currentUser } = useAuth();
  const isAdmin = currentUser?.role === "ADMIN";
  const { data, error, refetch } = useQuery(getAdminOverview);
  const [tab, setTab] = useState("overview");
  const [notice, setNotice] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [settings, setSettings] = useState<any>(null);
  const [phoneBooking, setPhoneBooking] = useState({ name: "", phone: "", date: todayKey(), startTime: "", partySize: 2, serviceId: "default-ps5", units: 1, sessions: 1, notes: "" });
  const [walkIn, setWalkIn] = useState({ name: "", phone: "", partySize: 1, serviceId: "default-ps5", units: 1 });
  const [serviceDraft, setServiceDraft] = useState({ name: "", category: "Games", description: "", billingUnit: "HOURLY", price: "", durationMinutes: 60, capacity: 1 });
  const [snackDraft, setSnackDraft] = useState({ name: "", category: "Snacks", price: "" });
  // Editing an existing service or menu item reuses the add form (T-18, F-07).
  const emptyService = { name: "", category: "Games", description: "", billingUnit: "HOURLY", price: "", durationMinutes: 60, capacity: 1 };
  const [editingService, setEditingService] = useState<any>(null);
  const [editingSnack, setEditingSnack] = useState<any>(null);
  const startServiceEdit = (service: any) => { setEditingService(service); setServiceDraft({ name: service.name, category: service.category, description: service.description ?? "", billingUnit: service.billingUnit, price: String(service.price), durationMinutes: service.durationMinutes, capacity: service.capacity }); };
  const stopServiceEdit = () => { setEditingService(null); setServiceDraft(emptyService); };
  const startSnackEdit = (snack: any) => { setEditingSnack(snack); setSnackDraft({ name: snack.name, category: snack.category, price: String(snack.price) }); };
  const stopSnackEdit = () => { setEditingSnack(null); setSnackDraft({ name: "", category: "Snacks", price: "" }); };
  const phoneSlots = useQuery(getAvailableSlots, {
    date: phoneBooking.date,
    partySize: phoneBooking.partySize,
    serviceId: phoneBooking.serviceId,
    units: phoneBooking.units,
    sessions: phoneBooking.sessions,
  });

  const addPhoneBooking = useAction(createPhoneBooking);
  const checkIn = useAction(checkInGuest);
  const checkOut = useAction(checkOutGuest);
  const addSnack = useAction(addSnackCharge);
  const markPaid = useAction(markVisitPaid);
  const saveService = useAction(saveCafeService);
  const saveSnack = useAction(saveSnackItem);
  const setBookingStatus = useAction(updateBookingStatus);
  const saveSettings = useAction(updateCafeSettings);
  const changeRole = useAction(setUserRole);
  const cancelByPhone = useAction(cancelBookingsByPhone);
  const voidSnack = useAction(removeSnackCharge);
  const closedDays = useQuery(listClosedDays, undefined, { enabled: isAdmin && tab === "setup" });
  const closeDay = useAction(addClosedDay);
  const reopenDay = useAction(removeClosedDay);
  const [closedDraft, setClosedDraft] = useState({ date: "", note: "" });
  const discountBill = useAction(applyDiscount);
  // Per-bill payment method and the bill whose discount form is open (T-19).
  const [payMethods, setPayMethods] = useState<Record<string, string>>({});
  const [discountFor, setDiscountFor] = useState<string | null>(null);
  const [discountDraft, setDiscountDraft] = useState({ amount: "", reason: "" });
  const [spamPhone, setSpamPhone] = useState("");
  const setDisabled = useAction(setUserDisabled);
  const resetPassword = useAction(resetUserPassword);
  const addMember = useAction(createTeamMember);
  const team = useQuery(listTeam, undefined, { enabled: isAdmin && tab === "team" });
  // Bookings tab: date range, search, status, paging (T-13).
  const addDays = (key: string, days: number) => { const date = new Date(`${key}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
  const [bookingFilter, setBookingFilter] = useState(() => ({ from: todayKey(), to: addDays(todayKey(), 13), status: "all", page: 1 }));
  const [bookingSearch, setBookingSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(bookingSearch.trim()); setBookingFilter((current) => ({ ...current, page: 1 })); }, 300);
    return () => clearTimeout(timer);
  }, [bookingSearch]);
  const bookingList = useQuery(listBookings, { ...bookingFilter, search: debouncedSearch }, { enabled: tab === "bookings" });
  const setRange = (from: string, to: string) => setBookingFilter((current) => ({ ...current, from, to, page: 1 }));
  const [memberDraft, setMemberDraft] = useState({ email: "", role: "STAFF" });
  // A one-time password is shown once, right after it is created, and never fetched again.
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);

  const services = data?.services ?? [];
  const snacks = data?.snacks ?? [];
  const phoneService = services.find((service: any) => service.id === phoneBooking.serviceId);
  const walkInService = services.find((service: any) => service.id === walkIn.serviceId);
  const currency = data?.settings?.currency ?? "BDT";
  const activeVisits = data?.activeVisits ?? [];
  const unpaidVisits = data?.unpaidVisits ?? [];
  const outstanding = data?.outstanding;
  const visibleTabs = isAdmin ? tabs : tabs.filter((item) => item.key === "bookings" || item.key === "floor");
  const analytics = data?.analytics;
  const maxRevenue = Math.max(1, ...(analytics?.dailyRevenue?.map((row: any) => row.revenue) ?? [0]));

  useEffect(() => {
    if (data?.settings) setSettings(data.settings);
  }, [data?.settings]);

  useEffect(() => {
    if (!isAdmin && tab === "overview") setTab("bookings");
  }, [isAdmin, tab]);

  useEffect(() => {
    const activeServices = services.filter((service: any) => service.active);
    if (!activeServices.length) return;
    if (!activeServices.some((service: any) => service.id === phoneBooking.serviceId)) {
      setPhoneBooking((current) => ({ ...current, serviceId: activeServices[0].id, startTime: "", units: 1 }));
    }
    if (!activeServices.some((service: any) => service.id === walkIn.serviceId)) {
      setWalkIn((current) => ({ ...current, serviceId: activeServices[0].id, units: 1 }));
    }
  }, [services, phoneBooking.serviceId, walkIn.serviceId]);

  // Returns true on success. `busy` disables the form buttons so a double click can't submit twice (U03).
  const [busy, setBusy] = useState(false);
  // Ticks every 30 s so running bills on the floor stay current.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  // Overtime (T-27): minutes past the service's session length; billing keeps running regardless.
  const overtimeMinutes = (visit: any) => {
    const duration = Number(services.find((service: any) => service.id === visit.serviceId)?.durationMinutes ?? 60);
    return Math.floor((clock - new Date(visit.checkInAt).getTime()) / 60000) - duration;
  };
  const overtimeCount = activeVisits.filter((visit: any) => overtimeMinutes(visit) > 0).length;
  const run = async (action: (args: any) => Promise<any>, args: any, success: string) => {
    setNotice(null);
    setBusy(true);
    try {
      await action(args);
      setNotice({ text: success, tone: "success" });
      await refetch();
      return true;
    } catch (caught) {
      setNotice({ text: caught instanceof Error ? caught.message : "The change could not be saved.", tone: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const runTeam = async (action: (args: any) => Promise<any>, args: any, success: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setNotice(null);
    setSecret(null);
    try {
      const result = await action(args);
      if (result?.temporaryPassword) setSecret({ email: result.email, password: result.temporaryPassword });
      setNotice({ text: success, tone: "success" });
      await team.refetch();
      return true;
    } catch (caught) {
      setNotice({ text: caught instanceof Error ? caught.message : "The change could not be saved.", tone: "error" });
      return false;
    }
  };

  if (error) {
    // A signed-in customer (or deactivated account) needs a way out, not just a sign-in link (U04).
    const email = (currentUser as { email?: string | null } | undefined)?.email;
    return <main className="admin-error"><a className="brand-mark" href="/">PLAYBOX<span>+</span></a><h1>Staff sign-in required</h1>
      {currentUser
        ? <><p>You're signed in{email ? ` as ${email}` : ""}, which isn't a staff account. Cafe operations are for the Playbox team.</p><div className="admin-error-actions"><button className="button button-primary" onClick={() => void logout()}><LogOut size={16} />Sign out and switch account</button><a className="button button-light" href="/">Back to Playbox</a><a className="text-action" href="/account">My account</a></div></>
        : <><p>Sign in with a Playbox staff or admin account to open cafe operations.</p><a className="button button-primary" href="/login">Go to sign in</a></>}
    </main>;
  }

  // Submits a form and, on success, resets it (U03) so the next guest starts from a clean form.
  const submit = (action: (args: any) => Promise<any>, success: string, reset?: () => void) => (event: FormEvent<HTMLFormElement>, args: any) => {
    event.preventDefault();
    if (busy) return;
    void run(action, args, success).then((ok) => { if (ok) reset?.(); });
  };

  return (
    <main className="admin-app">
      <aside className="admin-sidebar">
        <a className="brand-mark" href="/">PLAYBOX<span>+</span></a>
        <p className="sidebar-label">Cafe operations</p>
        <nav className="admin-nav" aria-label="Cafe operations">
          {visibleTabs.map(({ key, label, icon: Icon }) => <button type="button" key={key} className={tab === key ? "active" : ""} onClick={() => { setTab(key); setNotice(null); setSecret(null); }}><Icon size={18} />{label}</button>)}
        </nav>
        <div className="sidebar-bottom"><a className="logout-button account-link" href="/account"><KeyRound size={16} />My account</a><span className="status-chip"><span className="live-dot" />Floor open</span><button className="logout-button" onClick={() => logout()}><LogOut size={16} />Sign out</button></div>
      </aside>

      <section className="admin-main">
        <header className="admin-topbar">
          <div>
            <p className="eyebrow">{new Date().toLocaleDateString("en-BD", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: data?.settings?.timeZone ?? "Asia/Dhaka" })}</p>
            <h1>{tabs.find((item) => item.key === tab)?.label}</h1>
          </div>
          <div className="admin-top-actions"><a className="button button-primary compact-button" href="/book">Customer booking page</a><button className="admin-top-logout" onClick={() => logout()}><LogOut size={15} />Sign out</button></div>
        </header>
        {currentUser?.mustChangePassword && <div className="outstanding-banner" role="alert"><span><strong>You're signed in with a temporary password.</strong> Choose your own before you continue.</span><a className="text-action" href="/account">Change password <span>↗</span></a></div>}
        {notice && <div className={`admin-notice ${notice.tone === "error" ? "error" : ""}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</div>}

        {isAdmin && tab === "overview" && <div className="admin-content">
          {outstanding && outstanding.count > 0 && <div className="outstanding-banner" role="status"><span><strong>{money(outstanding.total, currency)} outstanding</strong> across {outstanding.count} unpaid {outstanding.count === 1 ? "bill" : "bills"}{outstanding.oldestCheckOutAt ? `, oldest from ${billedAtLabel(outstanding.oldestCheckOutAt, settings?.timeZone)}` : ""}.</span><button className="text-action" onClick={() => setTab("floor")}>Collect payments <span>↗</span></button></div>}
          <div className="metric-strip">
            <article><span>Revenue this week</span><strong>{money(analytics?.totalRevenue ?? 0, currency)}</strong><small>Completed visit bills</small></article>
            <article><span>Guests today</span><strong>{analytics?.visitsToday ?? 0}</strong><small>{analytics?.activeVisits ?? 0} currently playing</small></article>
            <article><span>Bookings today</span><strong>{analytics?.bookingsToday ?? 0}</strong><small>{(data?.bookings ?? []).filter((booking: any) => booking.status === "CONFIRMED" && !booking.visit && bookingDayKey(booking.bookingDay) === todayKey(settings?.timeZone)).length} still to check in</small></article>
            <article><span>Average bill</span><strong>{money(analytics?.averageSpend ?? 0, currency)}</strong><small>Per completed visit</small></article>
          </div>

          <div className="overview-grid">
            <section className="report-panel">
              <div className="panel-heading"><div><p className="eyebrow">Last seven days</p><h2>Revenue</h2></div><span className="report-total">{money(analytics?.totalRevenue ?? 0, currency)}</span></div>
              <div className="revenue-chart" role="img" aria-label="Revenue by day for the last seven days">
                {(analytics?.dailyRevenue ?? []).map((row: any) => <div className="chart-column" key={row.date}><div className="bar-track"><span style={{ height: `${Math.max(3, (row.revenue / maxRevenue) * 100)}%` }} /></div><small>{new Date(`${row.date}T12:00:00`).toLocaleDateString("en", { weekday: "short" })}</small><b>{row.revenue ? money(row.revenue, currency) : "-"}</b></div>)}
              </div>
            </section>
            <section className="report-panel snack-report">
              <div className="panel-heading"><div><p className="eyebrow">Counter sales</p><h2>Top snacks</h2></div><Coffee size={19} /></div>
              {analytics?.topSnacks?.length ? analytics.topSnacks.map((snack: any) => <div className="rank-row" key={snack.name}><span>{snack.name}</span><strong>{snack.quantity} sold</strong></div>) : <p className="empty-note">Snack sales will appear after the first visit is billed.</p>}
            </section>
          </div>

          <section className="table-panel service-performance">
            <div className="panel-heading"><div><p className="eyebrow">Last seven days</p><h2>Service performance</h2></div><button className="text-action" onClick={() => setTab("services")}>Manage services <span>↗</span></button></div>
            {analytics?.serviceSales?.length ? <div className="performance-table"><div className="performance-header"><span>Service</span><span>Sessions</span><span>Service sales</span><span>Strongest hour</span></div>{analytics.serviceSales.map((service: any) => { const peak = (analytics.serviceByHour ?? []).filter((row: any) => row.serviceName === service.serviceName).sort((a: any, b: any) => b.visits - a.visits || b.sales - a.sales)[0]; return <div className="performance-row" key={service.serviceName}><strong>{service.serviceName}</strong><span>{service.visits}</span><strong>{money(service.sales, currency)}</strong><span>{peak ? `${peak.hour} · ${peak.visits} visits` : "-"}</span></div>; })}</div> : <p className="empty-note">Service sales and busy hours will appear as sessions are checked out.</p>}
          </section>

          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Coming up</p><h2>Today's bookings</h2></div><button className="text-action" onClick={() => setTab("bookings")}>All bookings <span>↗</span></button></div><BookingTable bookings={(data?.bookings ?? []).filter((booking: any) => bookingDayKey(booking.bookingDay) === todayKey(settings?.timeZone)).slice(0, 6)} onCheckIn={(bookingId) => void run(checkIn, { bookingId }, "Guest checked in.")} onCancel={(bookingId) => void run(setBookingStatus, { bookingId, status: "CANCELLED" }, "Booking cancelled.")} onNoShow={(bookingId) => void run(setBookingStatus, { bookingId, status: "NO_SHOW" }, "Marked as a no-show. The unit is free again.")} settings={settings} />{!data?.bookings?.length && <p className="empty-note">No bookings yet. Add a phone booking or share the public booking page.</p>}</section>
        </div>}

        {tab === "bookings" && <div className="admin-content split-content">
          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Online + phone</p><h2>Reservations</h2></div><span className="count-pill">{bookingList.data?.total ?? 0}</span></div>
            <div className="booking-filters">
              <div className="range-buttons" role="group" aria-label="Quick date ranges">
                <button type="button" className="text-action" onClick={() => setRange(todayKey(settings?.timeZone), todayKey(settings?.timeZone))}>Today</button>
                <button type="button" className="text-action" onClick={() => setRange(todayKey(settings?.timeZone), addDays(todayKey(settings?.timeZone), 13))}>Next 14 days</button>
                <button type="button" className="text-action" onClick={() => setRange(addDays(todayKey(settings?.timeZone), -7), addDays(todayKey(settings?.timeZone), -1))}>Past 7 days</button>
                <button type="button" className="text-action" onClick={() => setRange(addDays(todayKey(settings?.timeZone), -30), addDays(todayKey(settings?.timeZone), 90))}>Everything near</button>
              </div>
              <label>From<input type="date" value={bookingFilter.from} onChange={(event) => event.target.value && setBookingFilter({ ...bookingFilter, from: event.target.value, to: bookingFilter.to < event.target.value ? event.target.value : bookingFilter.to, page: 1 })} /></label>
              <label>To<input type="date" value={bookingFilter.to} min={bookingFilter.from} onChange={(event) => event.target.value && setBookingFilter({ ...bookingFilter, to: event.target.value, page: 1 })} /></label>
              <label>Status<select value={bookingFilter.status} onChange={(event) => setBookingFilter({ ...bookingFilter, status: event.target.value, page: 1 })}><option value="all">All</option><option value="CONFIRMED">Confirmed</option><option value="CHECKED_IN">Checked in</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option><option value="NO_SHOW">No-show</option></select></label>
              <label className="booking-search">Search<input type="search" value={bookingSearch} onChange={(event) => setBookingSearch(event.target.value)} placeholder="Name, phone, or reference" maxLength={80} /></label>
            </div>
            {bookingList.error ? <p className="empty-note">{bookingList.error.message}</p> : bookingList.isLoading ? <p className="empty-note">Loading bookings…</p> : <BookingTable bookings={bookingList.data?.bookings ?? []} onCheckIn={(bookingId) => void run(checkIn, { bookingId }, "Guest checked in.")} onCancel={(bookingId) => void run(setBookingStatus, { bookingId, status: "CANCELLED" }, "Booking cancelled.")} onNoShow={(bookingId) => void run(setBookingStatus, { bookingId, status: "NO_SHOW" }, "Marked as a no-show. The unit is free again.")} settings={settings} />}
            {(bookingList.data?.total ?? 0) > (bookingList.data?.pageSize ?? 25) && <div className="pager"><button type="button" className="text-action" disabled={bookingFilter.page <= 1} onClick={() => setBookingFilter({ ...bookingFilter, page: bookingFilter.page - 1 })}>← Previous</button><span>{(bookingFilter.page - 1) * bookingList.data!.pageSize + 1}–{Math.min(bookingFilter.page * bookingList.data!.pageSize, bookingList.data!.total)} of {bookingList.data!.total}</span><button type="button" className="text-action" disabled={bookingFilter.page * bookingList.data!.pageSize >= bookingList.data!.total} onClick={() => setBookingFilter({ ...bookingFilter, page: bookingFilter.page + 1 })}>Next →</button></div>}
          </section>
          <section className="form-panel"><div className="panel-heading"><div><p className="eyebrow">Phone / counter</p><h2>Book a slot</h2></div><CalendarDays size={19} /></div>
            <form className="stack-form" onSubmit={(event) => submit(addPhoneBooking, "Phone booking added.", () => setPhoneBooking((current) => ({ ...current, name: "", phone: "", startTime: "", notes: "" })))(event, phoneBooking)}>
              <label>Guest name<input required minLength={2} maxLength={80} value={phoneBooking.name} onChange={(event) => setPhoneBooking({ ...phoneBooking, name: event.target.value })} /></label>
              <label>Phone<input type="tel" required minLength={6} maxLength={32} value={phoneBooking.phone} onChange={(event) => setPhoneBooking({ ...phoneBooking, phone: event.target.value })} /></label>
              <label>Service<select required value={phoneBooking.serviceId} onChange={(event) => setPhoneBooking({ ...phoneBooking, serviceId: event.target.value, units: 1, startTime: "" })}>{services.filter((service: any) => service.active).map((service: any) => <option value={service.id} key={service.id}>{service.name} · {money(service.price, currency)} {service.billingUnit === "HOURLY" ? "/ unit / hr" : "/ unit"}</option>)}</select></label>
              <div className="form-two"><label>Date<input type="date" min={todayKey(settings?.timeZone)} required value={phoneBooking.date} onChange={(event) => setPhoneBooking({ ...phoneBooking, date: event.target.value, startTime: "" })} /></label><label>Available time<select required value={phoneBooking.startTime} onChange={(event) => setPhoneBooking({ ...phoneBooking, startTime: event.target.value })}><option value="">Choose a slot</option>{(phoneSlots.data?.slots ?? []).map((slot: any) => <option value={slot.startTime} key={slot.startTime}>{slot.startTime} · {slot.spotsLeft} units open</option>)}</select></label></div>
              <div className="form-two"><label>Players<input type="number" min="1" max={settings?.capacity ?? 32} required value={phoneBooking.partySize} onChange={(event) => setPhoneBooking({ ...phoneBooking, partySize: Number(event.target.value) })} /></label><label>Service units<select value={phoneBooking.units} onChange={(event) => setPhoneBooking({ ...phoneBooking, units: Number(event.target.value), startTime: "" })}>{Array.from({ length: Math.max(1, Math.min(20, Number(phoneService?.capacity ?? 1))) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label></div>
              <label>Length<select value={phoneBooking.sessions} onChange={(event) => setPhoneBooking({ ...phoneBooking, sessions: Number(event.target.value), startTime: "" })}>{[1, 2, 3].map((count) => <option key={count} value={count}>{count === 1 ? "1 session" : `${count} sessions`} · {count * Number(phoneService?.durationMinutes ?? 60)} min</option>)}</select></label>
              <label>Notes<input maxLength={500} value={phoneBooking.notes} onChange={(event) => setPhoneBooking({ ...phoneBooking, notes: event.target.value })} placeholder="Optional" /></label>
              <button className="button button-primary" type="submit" disabled={busy}><Plus size={16} /> Add phone booking</button>
            </form>
            <form className="stack-form spam-form" onSubmit={(event) => { event.preventDefault(); if (!window.confirm(`Cancel every upcoming booking made with ${spamPhone}? Guests who already arrived are not affected.`)) return; void (async () => { setNotice(null); try { const result = await cancelByPhone({ phone: spamPhone }); setNotice({ text: result.cancelled ? `Cancelled ${result.cancelled} upcoming booking${result.cancelled === 1 ? "" : "s"}.` : "No upcoming bookings found for that number.", tone: "success" }); if (result.cancelled) setSpamPhone(""); await refetch(); } catch (caught) { setNotice({ text: caught instanceof Error ? caught.message : "Could not cancel those bookings.", tone: "error" }); } })(); }}>
              <div className="setup-section-title"><p className="eyebrow">Spam clean-up</p><span>Cancel all upcoming bookings for one number</span></div>
              <label>Phone number<input type="tel" required minLength={6} maxLength={32} value={spamPhone} onChange={(event) => setSpamPhone(event.target.value)} placeholder="e.g. 01712 345678" /></label>
              <button className="button button-dark" type="submit">Cancel their upcoming bookings</button>
            </form>
          </section>
        </div>}

        {isAdmin && tab === "services" && <div className="admin-content split-content">
          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Customer-facing offers</p><h2>Games and services</h2></div><span className="count-pill">{services.filter((service: any) => service.active).length} live</span></div><div className="service-admin-list">{[...services].sort((a: any, b: any) => Number(b.active) - Number(a.active)).map((service: any) => <article className="service-admin-row" key={service.id}><div><strong>{service.name}</strong><small>{service.category} · {service.durationMinutes} min · {service.capacity} units</small><span>{service.billingUnit === "HOURLY" ? "Hourly" : "Fixed session"} · {money(service.price, currency)} per unit</span></div><button className={`availability-toggle ${service.active ? "available" : ""}`} onClick={() => void run(saveService, { ...service, price: Number(service.price), active: !service.active }, service.active ? "Service hidden from customers." : "Service available for booking.")}>{service.active ? "Visible" : "Hidden"}</button><button type="button" className="text-action row-edit" onClick={() => startServiceEdit(service)}>Edit</button></article>)}</div></section>
          <section className="form-panel"><div className="panel-heading"><div><p className="eyebrow">Configure an offer</p><h2>{editingService ? `Edit ${editingService.name}` : "Add a service"}</h2></div><Gamepad2 size={19} /></div><form className="stack-form" onSubmit={(event) => submit(saveService, editingService ? "Service updated. Existing bookings keep their price and length." : "Service added.", stopServiceEdit)(event, { ...serviceDraft, price: Number(serviceDraft.price), ...(editingService ? { id: editingService.id, active: editingService.active } : { active: true }) })}><label>Service name<input required minLength={2} maxLength={60} value={serviceDraft.name} onChange={(event) => setServiceDraft({ ...serviceDraft, name: event.target.value })} placeholder="e.g. Pool table" /></label><label>What's included<input maxLength={200} value={serviceDraft.description} onChange={(event) => setServiceDraft({ ...serviceDraft, description: event.target.value })} placeholder="Short customer-facing description" /></label><div className="form-two"><label>Category<input required maxLength={40} value={serviceDraft.category} onChange={(event) => setServiceDraft({ ...serviceDraft, category: event.target.value })} /></label><label>Billing<select value={serviceDraft.billingUnit} onChange={(event) => setServiceDraft({ ...serviceDraft, billingUnit: event.target.value })}><option value="HOURLY">Per unit / hour</option><option value="FIXED_SESSION">Per unit / session</option></select></label></div><label>Price per unit<input type="number" min="0" step="1" required value={serviceDraft.price} onChange={(event) => setServiceDraft({ ...serviceDraft, price: event.target.value })} /></label><div className="form-two"><label>Session duration<select value={serviceDraft.durationMinutes} onChange={(event) => setServiceDraft({ ...serviceDraft, durationMinutes: Number(event.target.value) })}>{[30, 60, 90, 120, 180, 240].map((minutes) => <option value={minutes} key={minutes}>{minutes} minutes</option>)}</select></label><label>Parallel units<input type="number" min="1" max="500" required value={serviceDraft.capacity} onChange={(event) => setServiceDraft({ ...serviceDraft, capacity: Number(event.target.value) })} /></label></div><button className="button button-primary" type="submit" disabled={busy}>{editingService ? <><Save size={16} /> Save changes</> : <><Plus size={16} /> Add service</>}</button>{editingService && <button type="button" className="text-action" onClick={stopServiceEdit}>Cancel editing</button>}</form></section>
        </div>}

        {tab === "floor" && <div className="admin-content split-content">
          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Live check-ins</p><h2>On the floor</h2></div><span className="count-pill">{activeVisits.length} active{overtimeCount ? ` · ${overtimeCount} over time` : ""}</span></div>{activeVisits.length ? <div className="visit-list">{activeVisits.map((visit: any) => <article className={`visit-row ${overtimeMinutes(visit) > 0 ? "overtime" : ""}`} key={visit.id}><div className="visit-identity"><span className="avatar-mark"><UserRound size={17} /></span><div><strong>{visit.name}</strong><small>{visit.serviceName} · {visit.units} units · {visit.partySize} players · in at {new Date(visit.checkInAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>{(() => {
  // Running estimate so staff can quote the bill before check-out (T-15).
  const elapsed = Math.max(1, Math.ceil((clock - new Date(visit.checkInAt).getTime()) / 60000));
  const billed = billableMinutes(elapsed, Number(settings?.billingGraceMinutes ?? 0), Number(settings?.billingIncrementMinutes ?? 60));
  const service = visit.billingUnit === "HOURLY" ? Number(visit.serviceRate) * visit.units * (billed / 60) : Number(visit.serviceRate) * visit.units;
  const snacksTotal = visit.snackOrders.reduce((sum: number, order: any) => sum + order.quantity * Number(order.unitPrice), 0);
  const over = overtimeMinutes(visit);
  return <small className="running-bill">{over > 0 && <span className="overtime-badge" role="status">Over by {durationLabel(over)}</span>}{durationLabel(elapsed)} so far · est. {money(service + snacksTotal, currency)}{visit.billingUnit === "HOURLY" ? ` (${durationLabel(billed)} billed)` : ""}</small>;
})()}</div></div><div className="visit-snacks">{visit.snackOrders.map((order: any) => <span key={order.id} className="snack-chip">{order.quantity} × {order.snackName}<button type="button" className="chip-remove" aria-label={`Remove ${order.snackName}`} title="Remove from tab" disabled={busy} onClick={() => { if (window.confirm(`Remove ${order.quantity} × ${order.snackName} from ${visit.name}'s tab?`)) void run(voidSnack, { orderId: order.id }, "Snack removed from the tab."); }}>×</button></span>)}</div><div className="visit-actions"><select aria-label={`Add snack for ${visit.name}`} id={`snack-${visit.id}`} defaultValue=""><option value="" disabled>Snack…</option>{snacks.filter((item: any) => item.available).map((item: any) => <option value={item.id} key={item.id}>{item.name} · {money(item.price, currency)}</option>)}</select><button className="icon-action" title="Add selected snack" onClick={() => { const select = document.getElementById(`snack-${visit.id}`) as HTMLSelectElement; if (select.value) void run(addSnack, { visitId: visit.id, snackItemId: select.value, quantity: 1 }, "Snack added to the tab."); }}><Plus size={16} /></button><button className="button button-dark compact-button" disabled={busy} onClick={() => { if (window.confirm(`Check out ${visit.name} and bill the session now? This ends their time on ${visit.serviceName}.`)) void run(checkOut, { visitId: visit.id }, "Session billed. Collect payment at the counter."); }}>Check out</button></div></article>)}</div> : <p className="empty-note">No active sessions. Check in a booking or start a walk-in.</p>}</section>
          <section className="form-panel"><div className="panel-heading"><div><p className="eyebrow">Walk-in</p><h2>Start a session</h2></div><Clock3 size={19} /></div><form className="stack-form" onSubmit={(event) => submit(checkIn, "Walk-in checked in.", () => setWalkIn((current) => ({ ...current, name: "", phone: "", partySize: 1, units: 1 })))(event, walkIn)}><label>Guest or group name<input required minLength={2} maxLength={80} value={walkIn.name} onChange={(event) => setWalkIn({ ...walkIn, name: event.target.value })} /></label><label>Phone<input type="tel" maxLength={32} value={walkIn.phone} onChange={(event) => setWalkIn({ ...walkIn, phone: event.target.value })} /></label><label>Service<select required value={walkIn.serviceId} onChange={(event) => setWalkIn({ ...walkIn, serviceId: event.target.value, units: 1 })}>{services.filter((service: any) => service.active).map((service: any) => <option value={service.id} key={service.id}>{service.name} · {money(service.price, currency)}</option>)}</select></label><div className="form-two"><label>Players<input type="number" min="1" max={data?.settings?.capacity ?? 32} required value={walkIn.partySize} onChange={(event) => setWalkIn({ ...walkIn, partySize: Number(event.target.value) })} /></label><label>Service units<select value={walkIn.units} onChange={(event) => setWalkIn({ ...walkIn, units: Number(event.target.value) })}>{Array.from({ length: Math.max(1, Math.min(20, Number(walkInService?.capacity ?? 1))) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label></div><button className="button button-primary" type="submit" disabled={busy}><Check size={16} /> Check in now</button></form></section>
          <section className="table-panel bills-panel"><div className="panel-heading"><div><p className="eyebrow">Ready at the counter</p><h2>Unpaid bills</h2></div>{unpaidVisits.length > 0 && <span className="count-pill">{unpaidVisits.length} · {money(data?.outstanding?.total ?? 0, currency)}</span>}</div><div className="bill-list">{unpaidVisits.map((visit: any) => <div className="bill-row" key={visit.id}><div><strong>{visit.name} · {visit.serviceName}</strong><small>{durationLabel(visit.billedMinutes ?? (visit.billedHours ?? 1) * 60)} · {visit.units} units · {visit.partySize} players · out {billedAtLabel(visit.checkOutAt, settings?.timeZone)}</small></div><div className="bill-amount"><strong>{money(visit.billTotal, currency)}</strong>{visit.discountAmount ? <small>incl. −{money(visit.discountAmount, currency)} ({visit.discountReason})</small> : null}</div>
              <div className="bill-actions">
                <a className="text-action" href={`/receipt/${visit.id}`} target="_blank" rel="noopener">Receipt</a>
                <button type="button" className="text-action" onClick={() => { setDiscountFor(discountFor === visit.id ? null : visit.id); setDiscountDraft({ amount: visit.discountAmount ? String(visit.discountAmount) : "", reason: visit.discountReason ?? "" }); }}>Discount</button>
                <select aria-label={`Payment method for ${visit.name}`} value={payMethods[visit.id] ?? "CASH"} onChange={(event) => setPayMethods({ ...payMethods, [visit.id]: event.target.value })}><option value="CASH">Cash</option><option value="CARD">Card</option><option value="BKASH">bKash</option><option value="NAGAD">Nagad</option><option value="OTHER">Other</option></select>
                <button className="button button-primary compact-button" disabled={busy} onClick={() => void run(markPaid, { visitId: visit.id, method: payMethods[visit.id] ?? "CASH" }, "Payment recorded.")}>Paid</button>
              </div>
              {discountFor === visit.id && <form className="discount-form" onSubmit={(event) => { event.preventDefault(); void run(discountBill, { visitId: visit.id, amount: Number(discountDraft.amount || 0), reason: discountDraft.reason }, Number(discountDraft.amount || 0) ? "Discount applied." : "Discount removed.").then((ok) => { if (ok) setDiscountFor(null); }); }}>
                <label>Amount<input type="number" min="0" step="1" value={discountDraft.amount} onChange={(event) => setDiscountDraft({ ...discountDraft, amount: event.target.value })} placeholder="0 removes it" /></label>
                <label>Reason<input maxLength={200} value={discountDraft.reason} onChange={(event) => setDiscountDraft({ ...discountDraft, reason: event.target.value })} placeholder="e.g. regular, console fault" /></label>
                <button className="button button-dark compact-button" type="submit" disabled={busy}>Apply</button>
              </form>}
            </div>)}{!unpaidVisits.length && <p className="empty-note">No unpaid bills.</p>}</div>
            {(() => {
              const recent = (data?.visits ?? []).filter((visit: any) => visit.payment === "PAID").sort((a: any, b: any) => new Date(b.paidAt ?? 0).getTime() - new Date(a.paidAt ?? 0).getTime()).slice(0, 5);
              return recent.length ? <div className="recent-paid"><p className="eyebrow">Recently paid</p>{recent.map((visit: any) => <div className="recent-paid-row" key={visit.id}><span>{visit.name} · {money(visit.billTotal, currency)}{visit.paymentMethod ? ` · ${visit.paymentMethod.toLowerCase()}` : ""}</span><a className="text-action" href={`/receipt/${visit.id}`} target="_blank" rel="noopener">Receipt</a></div>)}</div> : null;
            })()}</section>
        </div>}

        {isAdmin && tab === "setup" && settings && <div className="admin-content setup-layout">
          <section className="form-panel settings-panel"><div className="panel-heading"><div><p className="eyebrow">Customer-facing availability</p><h2>Hours and homepage</h2></div><Settings2 size={19} /></div>
            <form className="stack-form" onSubmit={(event) => submit(saveSettings, "Cafe settings saved.")(event, settings)}>
              <div className="setup-section-title"><p className="eyebrow">Homepage</p><span>Changes appear on the customer site</span></div>
              <label>Brand name<input maxLength={40} required value={settings.brandName} onChange={(event) => setSettings({ ...settings, brandName: event.target.value })} /></label>
              <div className="form-two"><label>Headline line one<input maxLength={50} required value={settings.heroTitleLine1} onChange={(event) => setSettings({ ...settings, heroTitleLine1: event.target.value })} /></label><label>Headline line two<input maxLength={50} required value={settings.heroTitleLine2} onChange={(event) => setSettings({ ...settings, heroTitleLine2: event.target.value })} /></label></div>
              <label>Eyebrow<input maxLength={70} value={settings.heroEyebrow} onChange={(event) => setSettings({ ...settings, heroEyebrow: event.target.value })} /></label>
              <label>Supporting copy<textarea maxLength={240} rows={3} required value={settings.heroBody} onChange={(event) => setSettings({ ...settings, heroBody: event.target.value })} /></label>
              <label>Hero image (HTTPS URL or a site path like /hero.jpg)<input type="text" pattern="(https://|/)[^\s]*" required value={settings.heroImageUrl} onChange={(event) => setSettings({ ...settings, heroImageUrl: event.target.value })} /></label>
              <div className="form-two"><label>Address<input maxLength={120} value={settings.address} onChange={(event) => setSettings({ ...settings, address: event.target.value })} /></label><label>Footer tagline<input maxLength={100} value={settings.tagline} onChange={(event) => setSettings({ ...settings, tagline: event.target.value })} /></label></div>
              <div className="setup-section-title"><p className="eyebrow">Availability</p><span>Bookings use these days and local times</span></div>
              <div className="form-two"><label>Opens<input type="time" required value={settings.openingTime} onChange={(event) => setSettings({ ...settings, openingTime: event.target.value })} /></label><label>Closes<input type="time" required value={settings.closingTime} onChange={(event) => setSettings({ ...settings, closingTime: event.target.value })} /></label></div>
              <fieldset className="days-field"><legend>Open days</legend><div className="day-picker">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => { const selected = String(settings.openDays).split(",").includes(String(index)); return <label key={day} className={selected ? "day-selected" : ""}><input type="checkbox" checked={selected} onChange={() => { const days = new Set(String(settings.openDays).split(",").filter(Boolean)); selected ? days.delete(String(index)) : days.add(String(index)); setSettings({ ...settings, openDays: [...days].sort().join(",") }); }} />{day}</label>; })}</div></fieldset>
              <div className="form-two"><label>Slot length<select value={settings.slotMinutes} onChange={(event) => setSettings({ ...settings, slotMinutes: Number(event.target.value) })}><option value="30">30 minutes</option><option value="60">1 hour</option><option value="90">1.5 hours</option><option value="120">2 hours</option></select></label><label>Player capacity<input type="number" min="1" max="500" required value={settings.capacity} onChange={(event) => setSettings({ ...settings, capacity: Number(event.target.value) })} /></label></div>
              <label>Early check-in (minutes before a booking)<input type="number" min="0" max="240" step="5" required value={settings.checkInEarlyMinutes ?? 30} onChange={(event) => setSettings({ ...settings, checkInEarlyMinutes: Number(event.target.value) })} /></label>
              <div className="setup-section-title"><p className="eyebrow">Billing</p><span>How hourly sessions are rounded at check-out</span></div>
              <div className="form-two"><label>Grace period<select value={settings.billingGraceMinutes ?? 0} onChange={(event) => setSettings({ ...settings, billingGraceMinutes: Number(event.target.value) })}>{[0, 5, 10, 15, 20, 30].map((minutes) => <option key={minutes} value={minutes}>{minutes ? `${minutes} minutes free` : "None"}</option>)}</select></label><label>Bill in steps of<select value={settings.billingIncrementMinutes ?? 60} onChange={(event) => setSettings({ ...settings, billingIncrementMinutes: Number(event.target.value) })}><option value={60}>1 hour</option><option value={30}>30 minutes</option><option value={15}>15 minutes</option></select></label></div>
              <p className="form-hint">Example: a 1 hr 7 min session is billed as {durationLabel(billableMinutes(67, Number(settings.billingGraceMinutes ?? 0), Number(settings.billingIncrementMinutes ?? 60)))}.</p>
              <label>Currency code<input minLength={3} maxLength={3} pattern="[A-Za-z]{3}" required value={settings.currency} onChange={(event) => setSettings({ ...settings, currency: event.target.value.toUpperCase() })} /></label>
              <div className="form-two"><label>Phone number<input type="tel" maxLength={32} value={settings.phone} onChange={(event) => setSettings({ ...settings, phone: event.target.value })} /></label><label>Cafe timezone<input maxLength={64} required value={settings.timeZone} onChange={(event) => setSettings({ ...settings, timeZone: event.target.value })} placeholder="Asia/Dhaka" /></label></div>
              <button className="button button-primary" type="submit" disabled={busy}><Save size={16} /> Save cafe settings</button>
            </form>
          </section>

          <section className="form-panel closed-days"><div className="panel-heading"><div><p className="eyebrow">Holidays and closures</p><h2>Closed dates</h2></div><CalendarDays size={19} /></div>
            {(closedDays.data ?? []).length ? <ul className="closed-list">{closedDays.data!.map((day: any) => <li key={day.date}><span><strong>{bookingDayLabel(day.date)}</strong>{day.note ? ` · ${day.note}` : ""}</span><button type="button" className="text-action" disabled={busy} onClick={() => void run(reopenDay, { date: day.date }, `Bookings open again on ${day.date}.`)}>Re-open</button></li>)}</ul> : <p className="empty-note">No upcoming closed dates. Weekly closed days are set under Open days.</p>}
            <form className="stack-form" onSubmit={(event) => { event.preventDefault(); if (busy) return; void (async () => { setNotice(null); setBusy(true); try { const result = await closeDay(closedDraft); setNotice({ text: result.affectedBookings ? `Closed ${result.date}. ${result.affectedBookings} booking(s) already exist on that day: call those guests and cancel them in Bookings.` : `Closed ${result.date} for bookings.`, tone: result.affectedBookings ? "error" : "success" }); setClosedDraft({ date: "", note: "" }); await closedDays.refetch(); } catch (caught) { setNotice({ text: caught instanceof Error ? caught.message : "Could not close that date.", tone: "error" }); } finally { setBusy(false); } })(); }}>
              <div className="form-two"><label>Date<input type="date" required min={todayKey(settings?.timeZone)} value={closedDraft.date} onChange={(event) => setClosedDraft({ ...closedDraft, date: event.target.value })} /></label><label>Note<input maxLength={80} value={closedDraft.note} onChange={(event) => setClosedDraft({ ...closedDraft, note: event.target.value })} placeholder="e.g. Eid holiday" /></label></div>
              <button className="button button-dark" type="submit" disabled={busy}>Close this date</button>
            </form>
          </section>

          <section className="form-panel menu-editor"><div className="panel-heading"><div><p className="eyebrow">Visible to customers</p><h2>Snack menu</h2></div><Coffee size={19} /></div><div className="menu-admin-list">{[...snacks].sort((a: any, b: any) => Number(b.available) - Number(a.available)).map((snack: any) => <div className="menu-admin-row" key={snack.id}><div><strong>{snack.name}</strong><small>{snack.category} · {money(snack.price, currency)}</small></div><button className={`availability-toggle ${snack.available ? "available" : ""}`} onClick={() => void run(saveSnack, { ...snack, available: !snack.available }, snack.available ? "Menu item hidden." : "Menu item visible to customers.")}>{snack.available ? "Visible" : "Hidden"}</button><button type="button" className="text-action row-edit" onClick={() => startSnackEdit(snack)}>Edit</button></div>)}</div>
            <form className="stack-form snack-form" onSubmit={(event) => submit(saveSnack, editingSnack ? "Menu item updated." : "Snack added to the menu.", stopSnackEdit)(event, { ...snackDraft, price: Number(snackDraft.price), ...(editingSnack ? { id: editingSnack.id, available: editingSnack.available } : { available: true }) })}><label>{editingSnack ? `Editing ${editingSnack.name}` : "New item"}<input required minLength={2} value={snackDraft.name} onChange={(event) => setSnackDraft({ ...snackDraft, name: event.target.value })} placeholder="e.g. Iced coffee" /></label><div className="form-two"><label>Category<input required value={snackDraft.category} onChange={(event) => setSnackDraft({ ...snackDraft, category: event.target.value })} /></label><label>Price<input type="number" min="0" step="1" required value={snackDraft.price} onChange={(event) => setSnackDraft({ ...snackDraft, price: event.target.value })} /></label></div><button className="button button-dark" type="submit" disabled={busy}>{editingSnack ? <><Save size={16} /> Save changes</> : <><Plus size={16} /> Add menu item</>}</button>{editingSnack && <button type="button" className="text-action" onClick={stopSnackEdit}>Cancel editing</button>}</form>
          </section>
        </div>}
        {isAdmin && tab === "reports" && <ReportsPanel timeZone={settings?.timeZone ?? "Asia/Dhaka"} />}

        {isAdmin && tab === "activity" && <ActivityPanel timeZone={settings?.timeZone} />}

        {isAdmin && tab === "team" && <div className="admin-content split-content">
          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Who can sign in</p><h2>Team and accounts</h2></div><span className="count-pill">{(team.data ?? []).filter((user: any) => !user.disabled).length} active</span></div>
            {secret && <div className="secret-box" role="status"><p><strong>One-time password for {secret.email}</strong></p><code>{secret.password}</code><p>Give it to them in person. It won't be shown again, and they'll be asked to change it after signing in.</p><button className="text-action" onClick={() => setSecret(null)}>I've handed it over</button></div>}
            {team.isLoading ? <p className="empty-note">Loading accounts…</p> : <div className="team-list">{(team.data ?? []).map((user: any) => <article className={`team-row ${user.disabled ? "is-disabled" : ""}`} key={user.id}>
              <div className="team-identity"><strong>{user.email ?? "(no email)"}{user.isSelf && <span className="source-tag">You</span>}</strong><small>{user.disabled ? "Deactivated" : "Active"}{user.mustChangePassword ? " · temporary password" : ""} · joined {bookingDayLabel(user.createdAt)}</small></div>
              <select aria-label={`Role for ${user.email}`} value={user.role} disabled={user.isSelf} onChange={(event) => void runTeam(changeRole, { userId: user.id, role: event.target.value }, "Role updated.", `Change ${user.email} to ${event.target.value.toLowerCase()}?`)}><option value="ADMIN">Admin</option><option value="STAFF">Staff</option><option value="CUSTOMER">Customer</option></select>
              <div className="table-actions">{!user.isSelf && <button className="text-action" onClick={() => void runTeam(resetPassword, { userId: user.id }, "Password reset. They have been signed out everywhere.", `Reset the password for ${user.email}? They will be signed out on every device.`)}>Reset password</button>}{!user.isSelf && <button className={user.disabled ? "text-action" : "cancel-action"} onClick={() => void runTeam(setDisabled, { userId: user.id, disabled: !user.disabled }, user.disabled ? "Account reactivated." : "Account deactivated and signed out.", user.disabled ? undefined : `Deactivate ${user.email}? They will be signed out and unable to sign in.`)}>{user.disabled ? "Reactivate" : "Deactivate"}</button>}</div>
            </article>)}</div>}
          </section>
          <section className="form-panel"><div className="panel-heading"><div><p className="eyebrow">No email needed</p><h2>Add a team member</h2></div><UserCog size={19} /></div>
            <form className="stack-form" onSubmit={(event) => { event.preventDefault(); void runTeam(addMember, memberDraft, "Account created.").then((ok) => { if (ok) setMemberDraft({ email: "", role: "STAFF" }); }); }}>
              <label>Email<input type="email" required maxLength={254} value={memberDraft.email} onChange={(event) => setMemberDraft({ ...memberDraft, email: event.target.value })} placeholder="name@example.com" /></label>
              <label>Role<select value={memberDraft.role} onChange={(event) => setMemberDraft({ ...memberDraft, role: event.target.value })}><option value="STAFF">Staff: bookings and floor</option><option value="ADMIN">Admin: everything</option><option value="CUSTOMER">Customer</option></select></label>
              <button className="button button-primary" type="submit"><Plus size={16} /> Create account</button>
              <p className="form-hint">You'll get a one-time password to hand over. They choose their own after signing in.</p>
            </form>
          </section>
        </div>}
      </section>
    </main>
  );
}
