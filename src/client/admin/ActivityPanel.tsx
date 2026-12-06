import { useState } from "react";
import { listAuditLog, useQuery } from "wasp/client/operations";

// Admin Activity tab: the audit log (T-07), split out of AdminDashboard.tsx (T-25 / U16).
const activityFilters = [
  { key: "all", label: "Everything" },
  { key: "bookings", label: "Bookings" },
  { key: "floor", label: "Floor & bills" },
  { key: "menu", label: "Services & menu" },
  { key: "settings", label: "Cafe setup" },
  { key: "team", label: "Team & sign-ins" },
];

const activityTime = (value: Date | string, timeZone = "Asia/Dhaka") => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));

export default function ActivityPanel({ timeZone = "Asia/Dhaka" }: { timeZone?: string }) {
  const [activityFilter, setActivityFilter] = useState("all");
  const [activityTake, setActivityTake] = useState(50);
  const activity = useQuery(listAuditLog, { category: activityFilter, take: activityTake });
    return <div className="admin-content">
          <section className="table-panel"><div className="panel-heading"><div><p className="eyebrow">Who did what</p><h2>Activity log</h2></div><select aria-label="Filter activity" className="activity-filter" value={activityFilter} onChange={(event) => { setActivityFilter(event.target.value); setActivityTake(50); }}>{activityFilters.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></div>
            {activity.isLoading ? <p className="empty-note">Loading activity…</p> : (activity.data?.entries ?? []).length ? <ol className="activity-list">{activity.data!.entries.map((entry: any) => <li key={entry.id} className={`activity-row activity-${String(entry.action).split(".")[0]}`}><time dateTime={new Date(entry.createdAt).toISOString()}>{activityTime(entry.createdAt, timeZone)}</time><div><strong>{entry.summary}</strong><small>{entry.actorEmail ?? "Customer (online)"}{entry.actorRole ? ` · ${String(entry.actorRole).toLowerCase()}` : ""} · {entry.action}</small></div></li>)}</ol> : <p className="empty-note">Nothing recorded yet for this filter.</p>}
            {activity.data?.hasMore && <button className="text-action activity-more" onClick={() => setActivityTake(activityTake + 50)}>Show older <span>↓</span></button>}
          </section>
        </div>;
}
