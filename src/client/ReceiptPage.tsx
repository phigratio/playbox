import { useParams } from "react-router";
import { getReceipt, useQuery } from "wasp/client/operations";
import { Printer } from "lucide-react";
import "./Receipt.css";

const METHOD_LABELS: Record<string, string> = { CASH: "Cash", CARD: "Card", BKASH: "bKash", NAGAD: "Nagad", OTHER: "Other" };

// Printable receipt for a checked-out visit (T-19, F-09). Staff open it from Floor & bills.
export default function ReceiptPage() {
  const { visitId = "" } = useParams();
  const { data, error, isLoading } = useQuery(getReceipt, { visitId });
  if (isLoading) return <main className="receipt-page"><p>Loading receipt…</p></main>;
  if (error || !data) return <main className="receipt-page"><p>{error?.message ?? "Receipt not found."}</p><a href="/admin">Back to cafe operations</a></main>;

  const { cafe, visit } = data;
  const money = (amount: number) => new Intl.NumberFormat("en-BD", { style: "currency", currency: cafe.currency, maximumFractionDigits: 2 }).format(amount);
  const when = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { timeZone: cafe.timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
  const minutes = visit.billedMinutes ?? (visit.billedHours ?? 1) * 60;
  const duration = minutes % 60 ? `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} hr ` : ""}${minutes % 60} min` : `${minutes / 60} hr`;

  return (
    <main className="receipt-page">
      <div className="receipt-actions"><a href="/admin">← Cafe operations</a><button type="button" onClick={() => window.print()}><Printer size={16} /> Print</button></div>
      <article className="receipt">
        <header>
          <h1>{cafe.brandName}</h1>
          {cafe.address && <p>{cafe.address}</p>}
          {cafe.phone && <p>{cafe.phone}</p>}
        </header>
        <dl className="receipt-meta">
          <div><dt>Receipt</dt><dd>{visit.reference}</dd></div>
          <div><dt>Guest</dt><dd>{visit.name}</dd></div>
          <div><dt>In</dt><dd>{when(visit.checkInAt)}</dd></div>
          <div><dt>Out</dt><dd>{visit.checkOutAt ? when(visit.checkOutAt) : "-"}</dd></div>
        </dl>
        <table>
          <tbody>
            <tr><td>{visit.serviceName} × {visit.units}{visit.billingUnit === "HOURLY" ? ` · ${duration}` : " · session"}</td><td>{money(Number(visit.serviceSubtotal ?? 0))}</td></tr>
            {visit.snackOrders.map((order: any) => <tr key={order.id}><td>{order.quantity} × {order.snackName}</td><td>{money(order.quantity * Number(order.unitPrice))}</td></tr>)}
            {Number(visit.discountAmount ?? 0) > 0 && <tr className="discount"><td>Discount{visit.discountReason ? ` (${visit.discountReason})` : ""}</td><td>−{money(Number(visit.discountAmount))}</td></tr>}
          </tbody>
          <tfoot><tr><th>Total</th><th>{money(Number(visit.billTotal ?? 0))}</th></tr></tfoot>
        </table>
        <p className="receipt-status">{visit.payment === "PAID" ? `Paid${visit.paymentMethod ? ` by ${METHOD_LABELS[visit.paymentMethod] ?? visit.paymentMethod}` : ""}${visit.paidAt ? ` · ${when(visit.paidAt)}` : ""}` : "Not yet paid"}</p>
        <footer>Thanks for playing!</footer>
      </article>
    </main>
  );
}
