import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

const STATUSES = [
  "DOCS_PENDING",
  "MANUAL_REVIEW",
  "SENIOR_REVIEW",
  "CUSTOMER_CONFIRMATION_PENDING",
  "FAST_TRACK_APPROVED",
  "APPROVED",
  "SETTLED",
  "REJECT_RECOMMENDED",
  "REJECTED",
  "AUTO_CLOSED",
];

export default function ClaimDetail() {
  const { claimId } = useParams();
  const [claim, setClaim] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetch(`/api/claims/${claimId}`)
      .then((r) => r.json())
      .then((d) => (d.detail ? setError(d.detail) : setClaim(d)))
      .catch(() => setError("Could not load this claim."));
  }, [claimId]);

  useEffect(load, [load]);

  async function act(path, body, method = "POST") {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/claims/${claimId}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Action failed.");
      setClaim(d);
      setNote("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !claim) {
    return (
      <div className="max-w-3xl mx-auto px-5 py-12">
        <p className="text-red-600">{error}</p>
        <Link to="/" className="text-sm text-peach-600 mt-2 inline-block">
          ← Back to queue
        </Link>
      </div>
    );
  }
  if (!claim) {
    return <p className="max-w-3xl mx-auto px-5 py-12 text-sm text-ink-500">Loading…</p>;
  }

  return (
    <div className="max-w-3xl mx-auto px-5 pb-16">
      <Link to="/" className="inline-block mt-5 text-sm text-ink-500 hover:text-peach-600">
        ← Back to queue
      </Link>

      {/* header */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{claim.claim_id}</h1>
          <p className="text-sm text-ink-500 capitalize">
            {claim.claim_type} · {claim.policy?.vehicle?.make_model} ·{" "}
            {claim.policy?.vehicle?.reg_no}
          </p>
        </div>
        <span className="rounded-full bg-peach-500/10 text-peach-600 px-3 py-1.5 text-sm font-semibold">
          {claim.status.replaceAll("_", " ")}
        </span>
      </div>

      {error && (
        <div className="mt-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3">
          {error}
        </div>
      )}

      <div className="mt-5 grid gap-4">
        {/* why this status — the engine trace */}
        {claim.engine_trace?.engine && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <h2 className="font-semibold text-sm mb-2">Why this status</h2>
            <ul className="space-y-1.5 text-sm text-ink-700">
              {claim.engine_trace.engine.map((t, i) => (
                <li key={i} className="flex gap-2">
                  <span
                    className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${
                      t.matched ? "bg-peach-500" : "bg-cream-300"
                    }`}
                  />
                  <span>
                    <span className="font-medium">{t.rule}</span> — {t.reason}
                  </span>
                </li>
              ))}
            </ul>
            {claim.missing_documents.length > 0 && (
              <p className="mt-3 text-sm text-amber-soft">
                Missing: {claim.missing_documents.join(", ")}
              </p>
            )}
          </section>
        )}

        {/* facts */}
        <section className="rounded-2xl bg-white border border-cream-200 divide-y divide-cream-200 text-sm">
          {[
            ["Policyholder", claim.policy?.holder_first_name],
            ["Policy", `${claim.policy_no} · IDV ₹${claim.policy?.idv_inr?.toLocaleString("en-IN")}`],
            ["Policy window", `${claim.policy?.start_date} → ${claim.policy?.end_date}`],
            ["Incident", `${claim.incident_date} · reported ${claim.reported_at?.replace("T", " ")}`],
            ["Garage", claim.garage ? `${claim.garage.name}, ${claim.garage.city}${claim.garage.network ? " (network)" : " (out of network)"}` : "—"],
            ["Repair estimate", claim.estimate_total_inr ? `₹${claim.estimate_total_inr.toLocaleString("en-IN")}` : "—"],
            ["Description", claim.description || "—"],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-6 px-5 py-2.5">
              <span className="text-ink-500 shrink-0">{k}</span>
              <span className="text-right">{v}</span>
            </div>
          ))}
        </section>

        {/* estimate lines */}
        {claim.estimate.length > 0 && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <h2 className="font-semibold text-sm mb-2">Estimate lines</h2>
            <table className="w-full text-sm">
              <tbody>
                {claim.estimate.map((l, i) => (
                  <tr key={i} className="border-b border-cream-200/60 last:border-0">
                    <td className="py-1.5">{l.item}</td>
                    <td className="py-1.5 text-ink-500 capitalize">{l.part_type}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      ₹{l.amount_inr?.toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* ops actions */}
        <section className="rounded-2xl bg-white border border-cream-200 p-5 space-y-3">
          <h2 className="font-semibold text-sm">Actions</h2>
          <div className="flex flex-wrap gap-2">
            {claim.status === "DOCS_PENDING" && (
              <button
                disabled={busy}
                onClick={() => act("/docs-received")}
                className="rounded-xl bg-leaf-500/10 text-leaf-500 px-4 py-2 text-sm font-medium hover:bg-leaf-500/20 transition disabled:opacity-50"
              >
                ✓ Documents received
              </button>
            )}
            <select
              value=""
              disabled={busy}
              onChange={(e) => e.target.value && act("/status", { status: e.target.value }, "PATCH")}
              className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
            >
              <option value="">Change status to…</option>
              {STATUSES.filter((s) => s !== claim.status).map((s) => (
                <option key={s} value={s}>
                  {s.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note to the audit trail…"
              className="flex-1 rounded-xl border border-cream-200 px-4 py-2.5 text-sm outline-none focus:border-peach-500"
            />
            <button
              disabled={busy || !note.trim()}
              onClick={() => act("/notes", { note })}
              className="rounded-xl bg-peach-500 text-white px-5 py-2.5 text-sm font-medium hover:bg-peach-600 transition disabled:opacity-50"
            >
              Add note
            </button>
          </div>
        </section>

        {/* audit trail */}
        <section className="rounded-2xl bg-white border border-cream-200 p-5">
          <h2 className="font-semibold text-sm mb-3">Audit trail</h2>
          <ol className="space-y-3">
            {claim.events.map((e) => (
              <li key={e.id} className="flex gap-3 text-sm">
                <span
                  className={`mt-1 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    e.actor === "ops"
                      ? "bg-peach-500/10 text-peach-600"
                      : e.actor === "engine"
                        ? "bg-ink-500/10 text-ink-700"
                        : "bg-leaf-500/10 text-leaf-500"
                  }`}
                >
                  {e.actor}
                </span>
                <div>
                  <p>{e.message}</p>
                  <p className="text-xs text-ink-500">
                    {e.created_at.replace("T", " · ")} IST
                    {e.to_status && e.from_status
                      ? ` · ${e.from_status} → ${e.to_status}`
                      : e.to_status
                        ? ` · → ${e.to_status}`
                        : ""}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* outbox */}
        {claim.notifications.length > 0 && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <h2 className="font-semibold text-sm mb-2">Messages sent to customer</h2>
            <div className="flex flex-wrap gap-2">
              {claim.notifications.map((n) => (
                <span
                  key={n.id}
                  className="rounded-full bg-cream-100 px-3 py-1 text-xs font-medium text-ink-700"
                >
                  {n.template}
                </span>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
