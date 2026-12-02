import { useEffect, useState } from "react";
import { Users, Mails, MailPlus, Ticket, HardDrive, CalendarClock, Clock, Webhook } from "lucide-react";
import api from "../../../api";
import StatCard from "./StatCard";
import { formatBytes } from "./shared";

function elapsed(ms) {
  if (ms < 60_000) return "Less than a minute";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h`;
}

const num = (value) => (value ?? 0).toLocaleString();
const cleanupStatus = { ok: "Last run succeeded", partial: "Last run incomplete", failed: "Last run failed" };

function DeliveryHealth({ metrics, loading }) {
  const { smtp, webhooks, cleanup } = metrics ?? {};
  let webhookValue = "Unknown";
  if (webhooks) {
    if (!webhooks.configured) webhookValue = "None configured";
    else if (!webhooks.attempted) webhookValue = "Awaiting first delivery";
    else webhookValue = num(webhooks.failing);
  }

  return (
    <section aria-labelledby="delivery-health">
      <h2 id="delivery-health" className="mb-2 text-base font-semibold text-ink">
        Delivery health
      </h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Average SMTP processing"
          value={smtp?.averageMs != null ? `${smtp.averageMs} ms` : smtp ? "No samples" : "Unknown"}
          sub={smtp?.processed ? `${num(smtp.processed)} processed · ${num(smtp.failed)} failed over 24 hourly buckets` : undefined}
          icon={Clock}
          loading={loading}
        />
        <StatCard
          label="Webhook failures"
          value={webhookValue}
          sub={webhooks?.attempted ? `${num(webhooks.disabledAfterFailures)} disabled after failures` : undefined}
          icon={Webhook}
          loading={loading}
        />
        <StatCard
          label="Time since successful cleanup"
          value={cleanup?.lagMs != null ? elapsed(cleanup.lagMs) : cleanup ? "No successful run" : "Unknown"}
          sub={cleanupStatus[cleanup?.status]}
          icon={CalendarClock}
          loading={loading}
        />
      </div>
    </section>
  );
}

const OverviewTab = () => {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get("/api/admin/stats");
        if (!cancelled) setStats(res.data);
      } catch (err) {
        console.error("Failed to fetch stats:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Users"
          value={num(stats?.totalUsers)}
          sub={stats?.disabledUsers ? `${stats.disabledUsers} disabled` : undefined}
          icon={Users}
          loading={loading}
        />
        <StatCard label="Total Emails" value={num(stats?.totalEmails)} icon={Mails} loading={loading} />
        <StatCard label="Emails Today" value={num(stats?.emailsToday)} icon={MailPlus} loading={loading} />
        <StatCard
          label="Active Invites"
          value={num(stats?.activeInvites)}
          sub={stats?.usedInvites ? `${stats.usedInvites} used` : undefined}
          icon={Ticket}
          loading={loading}
        />
        <StatCard label="Attachment Storage" value={formatBytes(stats?.attachmentStorageBytes)} icon={HardDrive} loading={loading} />
        <StatCard label="Email Retention" value={stats ? `${stats.emailRetentionDays}d` : "—"} icon={CalendarClock} loading={loading} />
      </div>
      <DeliveryHealth metrics={stats?.observability} loading={loading} />
    </div>
  );
};

export default OverviewTab;
