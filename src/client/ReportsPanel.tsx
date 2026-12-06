import { useState } from "react";
import { getReport, useQuery } from "wasp/client/operations";
import { Download, Printer } from "lucide-react";

const METHOD_LABELS: Record<string, string> = { CASH: "Cash", CARD: "Card", BKASH: "bKash", NAGAD: "Nagad", OTHER: "Other" };
const dayKey = (timeZone: string, offsetDays = 0) => {
  const date = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
};
const monthStart = (key: string) => `${key.slice(0, 8)}01`;

// CSV with every value quoted; a leading = + - @ is neutralised so spreadsheets don't run formulas.
function toCsv(rows: Array<Record<string, unknown>>) {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const cell = (value: unknown) => {
    let text = value == null ? "" : String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [headers.map(cell).join(","), ...rows.map((row) => headers.map((header) => cell(row[header])).join(","))].join("\r\n");
}

// Admin Reports tab (T-22, F-12): date-range totals, daily cash-up by payment method, CSV export.
export default function ReportsPanel({ timeZone = "Asia/Dhaka" }: { timeZone?: string }) {
  const today = dayKey(timeZone);
  const [range, setRange] = useState({ from: today, to: today });
  const report = useQuery(getReport, range);
  const data = report.data;
  const money = (amount: number) => new Intl.NumberFormat("en-BD", { style: "currency", currency: data?.currency ?? "BDT", maximumFractionDigits: 2 }).format(amount);
  const singleDay = range.from === range.to;
  const time = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));

  const exportCsv = () => {
    if (!data) return;
    const rows = data.visits.map((visit: any) => ({
      checked_out: new Date(visit.checkOutAt).toISOString(),
      reference: visit.reference,
      guest: visit.name,
      service: visit.serviceName,
      units: visit.units,
      billed_minutes: visit.billedMinutes ?? "",
      service_subtotal: visit.serviceSubtotal,
      snacks: visit.snackSubtotal,
      discount: visit.discountAmount,
      total: visit.billTotal,
      payment: visit.payment,
      method: visit.paymentMethod ?? "",
    }));
    const blob = new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `playbox-bills-${data.from}${data.to !== data.from ? `-to-${data.to}` : ""}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  return (
    <div className="admin-content reports">
      <section className="table-panel">
        <div className="panel-heading"><div><p className="eyebrow">Bills by check-out time</p><h2>{singleDay ? `Cash-up for ${range.from}` : `${range.from} to ${range.to}`}</h2></div>
          <div className="report-actions"><button type="button" className="text-action" onClick={exportCsv} disabled={!data?.visits.length}><Download size={14} /> CSV</button><button type="button" className="text-action" onClick={() => window.print()}><Printer size={14} /> Print</button></div>
        </div>
        <div className="booking-filters report-filters">
          <div className="range-buttons" role="group" aria-label="Report ranges">
            <button type="button" className="text-action" onClick={() => setRange({ from: today, to: today })}>Today</button>
            <button type="button" className="text-action" onClick={() => { const y = dayKey(timeZone, -1); setRange({ from: y, to: y }); }}>Yesterday</button>
            <button type="button" className="text-action" onClick={() => setRange({ from: dayKey(timeZone, -6), to: today })}>Last 7 days</button>
            <button type="button" className="text-action" onClick={() => setRange({ from: monthStart(today), to: today })}>This month</button>
          </div>
          <label>From<input type="date" value={range.from} max={range.to} onChange={(event) => event.target.value && setRange({ ...range, from: event.target.value })} /></label>
          <label>To<input type="date" value={range.to} min={range.from} onChange={(event) => event.target.value && setRange({ ...range, to: event.target.value })} /></label>
        </div>
        {report.error ? <p className="empty-note">{report.error.message}</p> : !data ? <p className="empty-note">Loading report…</p> : <>
          <div className="metric-strip report-metrics">
            <article><span>Net sales</span><strong>{money(data.totals.net)}</strong><small>{data.totals.bills} bills · services {money(data.totals.services)} · snacks {money(data.totals.snacks)}</small></article>
            <article><span>Collected</span><strong>{money(data.totals.collected)}</strong><small>Marked paid</small></article>
            <article><span>Discounts</span><strong>{money(data.totals.discounts)}</strong><small>Gross {money(data.totals.gross)}</small></article>
            <article><span>Unpaid</span><strong>{money(data.totals.unpaid)}</strong><small>{data.totals.unpaidBills} bills still open</small></article>
          </div>
          <div className="report-grid">
            <section><h3>{singleDay ? "Count the drawer" : "Collected by method"}</h3><table className="booking-table"><thead><tr><th>Method</th><th>Bills</th><th>Amount</th></tr></thead><tbody>{data.byMethod.map((row: any) => <tr key={row.method}><td>{METHOD_LABELS[row.method]}</td><td>{row.bills}</td><td>{money(row.total)}</td></tr>)}</tbody></table></section>
            <section><h3>By service</h3>{data.byService.length ? <table className="booking-table"><thead><tr><th>Service</th><th>Bills</th><th>Net</th></tr></thead><tbody>{data.byService.map((row: any) => <tr key={row.name}><td>{row.name}</td><td>{row.bills}</td><td>{money(row.total)}</td></tr>)}</tbody></table> : <p className="empty-note">No bills in this range.</p>}</section>
            {!singleDay && <section><h3>By day</h3><table className="booking-table"><thead><tr><th>Day</th><th>Bills</th><th>Net</th><th>Collected</th></tr></thead><tbody>{data.byDay.map((row: any) => <tr key={row.name}><td>{row.name}</td><td>{row.bills}</td><td>{money(row.total)}</td><td>{money(row.paid)}</td></tr>)}</tbody></table></section>}
          </div>
          <section className="report-bills"><h3>Bills ({data.visits.length})</h3>{data.visits.length ? <div className="booking-table-wrap"><table className="booking-table"><thead><tr><th>Out</th><th>Guest</th><th>Service</th><th>Discount</th><th>Total</th><th>Paid</th></tr></thead><tbody>{data.visits.slice(0, 200).map((visit: any) => <tr key={visit.id}><td>{time(visit.checkOutAt)}</td><td><strong>{visit.name}</strong><small>Ref {visit.reference}</small></td><td>{visit.serviceName}</td><td>{visit.discountAmount ? money(visit.discountAmount) : "-"}</td><td>{money(visit.billTotal)}</td><td>{visit.payment === "PAID" ? METHOD_LABELS[visit.paymentMethod ?? "CASH"] : <span className="booking-status cancelled">unpaid</span>}</td></tr>)}</tbody></table>{data.visits.length > 200 && <p className="form-hint">Showing the first 200; the CSV has all {data.visits.length}.</p>}</div> : <p className="empty-note">No bills in this range.</p>}</section>
        </>}
      </section>
    </div>
  );
}
