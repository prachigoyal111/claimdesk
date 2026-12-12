import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

// The work lanes: what needs a human first.
const LANES = [
  {
    id: "survey",
    name: "Survey needed",
    hint: "Awaiting surveyor inspection & assessment",
    statuses: ["SURVEY_PENDING"],
    dot: "bg-peach-500",
  },
  {
    id: "attention",
    name: "Needs attention",
    hint: "Reviews waiting too long, docs stuck",
    statuses: ["SENIOR_REVIEW", "MANUAL_REVIEW", "REJECT_RECOMMENDED"],
    dot: "bg-red-400",
  },
  {
    id: "waiting",
    name: "Waiting on someone",
    hint: "Docs pending · customer confirmations",
    statuses: ["DOCS_PENDING", "CUSTOMER_CONFIRMATION_PENDING"],
    dot: "bg-amber-soft",
  },
  {
    id: "flowing",
    name: "Approved & settled",
    hint: "Fast track, approved, settled, closed",
    statuses: ["FAST_TRACK_APPROVED", "APPROVED", "SETTLED", "REJECTED", "AUTO_CLOSED"],
    dot: "bg-leaf-500",
  },
];

const STATUS_BADGE = {
  SURVEY_PENDING: "bg-peach-500/10 text-peach-600",
  DOCS_PENDING: "bg-amber-soft/10 text-amber-soft",
  MANUAL_REVIEW: "bg-peach-500/10 text-peach-600",
  SENIOR_REVIEW: "bg-red-500/10 text-red-500",
  CUSTOMER_CONFIRMATION_PENDING: "bg-amber-soft/10 text-amber-soft",
  FAST_TRACK_APPROVED: "bg-leaf-500/10 text-leaf-500",
  REJECT_RECOMMENDED: "bg-red-500/10 text-red-500",
  APPROVED: "bg-leaf-500/10 text-leaf-500",
  SETTLED: "bg-ink-500/10 text-ink-700",
  REJECTED: "bg-ink-500/10 text-ink-700",
  AUTO_CLOSED: "bg-ink-500/10 text-ink-500",
};

function hoursSince(ts) {
  if (!ts) return 0;
  return (Date.now() - new Date(ts + "+05:30").getTime()) / 36e5;
}

// "3h 12m left" / "4h overdue" for the urgent bar.
function fmtClock(h) {
  const abs = Math.abs(h);
  const label =
    abs >= 1
      ? `${Math.floor(abs)}h ${Math.round((abs % 1) * 60)}m`
      : `${Math.max(1, Math.round(abs * 60))}m`;
  return h >= 0 ? `${label} left` : `${label} overdue`;
}

export default function Queue() {
  const [claims, setClaims] = useState([]);
  const [q, setQ] = useState("");
  const [lane, setLane] = useState("attention");
  const [loading, setLoading] = useState(true);

  function load() {
    fetch("/api/claims")
      .then((r) => r.json())
      .then((rows) => {
        setClaims(rows);
        setLoading(false);
      });
  }

  useEffect(load, []);

  // Urgent attention bar: every non-terminal claim past 80% of its SLA clock.
  // Breached first (most overdue on top), then approaching (least time left on top).
  const urgent = useMemo(() => {
    return claims
      .filter((c) => c.sla && c.sla.level !== "OK")
      .sort((a, b) => a.sla.remaining_h - b.sla.remaining_h);
  }, [claims]);

  const filtered = useMemo(() => {
    let rows = claims;
    const l = LANES.find((x) => x.id === lane);
    if (l) rows = rows.filter((c) => l.statuses.includes(c.status));
    if (q.trim()) {
      const n = q.trim().toLowerCase();
      rows = rows.filter(
        (c) =>
          c.claim_id.toLowerCase().includes(n) ||
          c.policy_no.toLowerCase().includes(n) ||
          (c.policy?.vehicle?.reg_no || "").toLowerCase().includes(n) ||
          (c.policy?.holder_first_name || "").toLowerCase().includes(n)
      );
    }
    // oldest status change first inside a lane = waiting longest = top
    return [...rows].sort((a, b) => a.status_updated_at.localeCompare(b.status_updated_at));
  }, [claims, lane, q]);

  const counts = useMemo(() => {
    const m = {};
    for (const l of LANES) {
      m[l.id] = claims.filter((c) => l.statuses.includes(c.status)).length;
    }
    return m;
  }, [claims]);

  return (
    <div className="max-w-5xl mx-auto px-5 pb-16">
      {/* header row */}
      <div className="pt-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Claims queue</h1>
          <p className="text-sm text-ink-500">
            {claims.length} claims · sorted by waiting longest
          </p>
        </div>
        <div className="flex gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search ID, policy, reg, name…"
            className="rounded-xl border border-cream-200 bg-white px-4 py-2 text-sm outline-none focus:border-peach-500 w-56"
          />
          <button
            onClick={() => {
              setLoading(true);
              fetch("/api/admin/reset", { method: "POST" }).then(() => load());
            }}
            className="rounded-xl border border-cream-200 bg-white px-4 py-2 text-sm font-medium hover:border-peach-400 transition"
            title="Reset database to seed data"
          >
            ↺ Reset
          </button>
        </div>
      </div>

      {/* urgent attention bar — claims past 80% of their SLA clock */}
      {!loading && urgent.length > 0 && (
        <div className="mt-5 rounded-2xl border border-red-300 bg-red-50/70 overflow-hidden">
          <div className="px-5 py-3 flex items-center gap-2 border-b border-red-200/70">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <p className="text-sm font-semibold text-red-600">
              Urgent attention — SLA clocks running out
            </p>
            <span className="text-xs text-red-500">({urgent.length})</span>
          </div>
          <ul className="divide-y divide-red-200/60">
            {urgent.map((c) => (
              <li key={c.claim_id}>
                <Link
                  to={`/claims/${c.claim_id}`}
                  className="px-5 py-2.5 flex items-center gap-3 hover:bg-red-100/50 transition"
                >
                  <span className="text-sm font-semibold text-peach-600">{c.claim_id}</span>
                  <span className="text-xs text-ink-500">{c.status.replaceAll("_", " ").toLowerCase()}</span>
                  <span className="text-xs text-ink-500 flex-1 truncate">{c.sla.watch}</span>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap ${
                      c.sla.level === "BREACHED" && c.sla.owner === "ops"
                        ? "text-red-600"
                        : "text-amber-600"
                    }`}
                  >
                    {c.sla.level === "BREACHED"
                      ? c.sla.owner === "ops"
                        ? "⏰ "
                        : "⌛ "
                      : "⏳ "}
                    {c.sla.owner === "customer" && c.sla.level === "BREACHED"
                      ? `waiting on customer · ${fmtClock(c.sla.remaining_h)}`
                      : fmtClock(c.sla.remaining_h)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* lanes */}
      <div className="mt-5 flex flex-wrap gap-2">
        {LANES.map((l) => (
          <button
            key={l.id}
            onClick={() => setLane(l.id)}
            className={`rounded-2xl border px-4 py-2.5 text-left transition ${
              lane === l.id
                ? "border-peach-500 bg-peach-500/10"
                : "border-cream-200 bg-white hover:border-peach-300"
            }`}
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <span className={`w-2 h-2 rounded-full ${l.dot}`} />
              {l.name}
              <span className="text-ink-500 font-normal">({counts[l.id] || 0})</span>
            </span>
            <span className="text-xs text-ink-500">{l.hint}</span>
          </button>
        ))}
      </div>

      {/* table */}
      <div className="mt-5 rounded-2xl bg-white border border-cream-200 overflow-hidden">
        {loading ? (
          <p className="px-5 py-10 text-center text-sm text-ink-500">Loading claims…</p>
        ) : filtered.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="font-medium">Nothing in this lane</p>
            <p className="mt-1 text-sm text-ink-500">
              {lane === "attention"
                ? "Every review claim is handled. Nice."
                : "No claims waiting here right now."}
            </p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-ink-500 border-b border-cream-200">
                <th className="px-5 py-3 font-medium">Claim</th>
                <th className="px-3 py-3 font-medium">Policyholder</th>
                <th className="px-3 py-3 font-medium">Type</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium text-right">Estimate</th>
                <th className="px-5 py-3 font-medium text-right">Waiting</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const hrs = hoursSince(c.status_updated_at);
                const breached = c.sla?.level === "BREACHED";
                const approaching = c.sla?.level === "APPROACHING";
                return (
                  <tr
                    key={c.claim_id}
                    className="border-b border-cream-200/60 last:border-0 hover:bg-cream-100/60 transition"
                  >
                    <td className="px-5 py-3">
                      <Link
                        to={`/claims/${c.claim_id}`}
                        className="font-semibold text-peach-600 hover:underline"
                      >
                        {c.claim_id}
                      </Link>
                      <p className="text-xs text-ink-500">{c.policy_no}</p>
                    </td>
                    <td className="px-3 py-3">
                      {c.policy?.holder_first_name}
                      <p className="text-xs text-ink-500">
                        {c.policy?.vehicle?.reg_no}
                      </p>
                    </td>
                    <td className="px-3 py-3 capitalize">{c.claim_type}</td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${
                          STATUS_BADGE[c.status] || "bg-ink-500/10"
                        }`}
                      >
                        {c.status.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {c.estimate_total_inr
                        ? `₹${c.estimate_total_inr.toLocaleString("en-IN")}`
                        : "—"}
                    </td>
                    <td
                      className={`px-5 py-3 text-right tabular-nums ${
                        breached
                          ? "text-red-500 font-semibold"
                          : approaching
                            ? "text-amber-600 font-medium"
                            : "text-ink-500"
                      }`}
                    >
                      {hrs < 1 ? "just now" : `${Math.floor(hrs)}h`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
