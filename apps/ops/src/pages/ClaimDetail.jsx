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

// Statuses where the reason goes straight to the customer — make it count.
const CUSTOMER_FACING = new Set(["APPROVED", "SETTLED", "REJECTED", "FAST_TRACK_APPROVED", "DOCS_PENDING", "AUTO_CLOSED"]);

const inr = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;

export default function ClaimDetail() {
  const { claimId } = useParams();
  const [claim, setClaim] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [pendingStatus, setPendingStatus] = useState("");
  const [statusReason, setStatusReason] = useState("");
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
      setClaim(d); // full detail shape (events + notifications included)
      setNote("");
      setMessage("");
      setPendingStatus("");
      setStatusReason("");
    } catch (e) {
      setError(e.message);
      load(); // resync anyway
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

  const trace = claim.engine_trace || {};
  const flags = trace.flags || [];
  const integrity = trace.integrity || [];
  const payout = trace.payout || {};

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
            {claim.policy?.vehicle?.reg_no} · {claim.policy?.holder_first_name}
          </p>
        </div>
        <div className="text-right">
          <span className="rounded-full bg-peach-500/10 text-peach-600 px-3 py-1.5 text-sm font-semibold">
            {claim.status.replaceAll("_", " ")}
          </span>
          {claim.estimated_payable_inr != null && (
            <p className="mt-1 text-sm text-ink-700">
              Engine payout: <span className="font-bold">{inr(claim.estimated_payable_inr)}</span>
            </p>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3">
          {error}
        </div>
      )}

      <div className="mt-5 grid gap-4">
        {/* integrity warnings */}
        {integrity.length > 0 && (
          <section className="rounded-2xl bg-amber-soft/5 border border-amber-soft/30 p-5">
            <h2 className="font-semibold text-sm text-amber-soft mb-2">
              ⚠ Estimate checks — {integrity.length} thing{integrity.length > 1 ? "s" : ""} to verify
            </h2>
            <ul className="space-y-1.5 text-sm text-ink-700">
              {integrity.map((w, i) => (
                <li key={i}>
                  <span className="font-medium">{w.code.replaceAll("_", " ")}</span> — {w.reason}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-500">
              These are automatic signals, not decisions. Verify, then decide below — if a charge
              isn't covered, reject with the reason and the customer is told exactly why.
            </p>
          </section>
        )}

        {/* why this status — the engine trace */}
        <section className="rounded-2xl bg-white border border-cream-200 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm">Why this status</h2>
            {flags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 justify-end">
                {flags.map((f) => (
                  <span key={f} className="rounded-full bg-red-500/10 text-red-500 px-2.5 py-0.5 text-[11px] font-medium">
                    {f.replaceAll("_", " ")}
                  </span>
                ))}
              </div>
            )}
          </div>
          <ul className="mt-2 space-y-1.5 text-sm text-ink-700">
            {(trace.engine || []).map((t, i) => (
              <li key={i} className="flex gap-2">
                <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${t.matched ? "bg-peach-500" : "bg-cream-300"}`} />
                <span>
                  <span className="font-medium">{t.rule}</span> — {t.reason}
                </span>
              </li>
            ))}
          </ul>
          {payout.lines?.length > 0 && (
            <div className="mt-3 rounded-xl bg-cream-100 p-3 text-xs text-ink-700 space-y-1">
              {payout.lines.map((l, i) => (
                <div key={i} className="flex justify-between">
                  <span>
                    {l.item} <span className="text-ink-500 capitalize">({l.part_type})</span>
                  </span>
                  <span>
                    {inr(l.amount_inr)}
                    {l.depreciation_pct > 0 && (
                      <span className="text-ink-500">
                        {" "}
                        −{l.depreciation_pct}% → <span className="font-medium text-ink-700">{inr(l.depreciated_inr)}</span>
                      </span>
                    )}
                  </span>
                </div>
              ))}
              <div className="flex justify-between pt-1 border-t border-cream-200 font-medium">
                <span>Payout</span>
                <span>
                  {inr(payout.depreciated_subtotal_inr)} − {inr(payout.deductible_inr)} ={" "}
                  {inr(claim.estimated_payable_inr)}
                </span>
              </div>
            </div>
          )}
          {claim.missing_documents.length > 0 && (
            <p className="mt-3 text-sm text-amber-soft">Missing: {claim.missing_documents.join(", ")}</p>
          )}
        </section>

        {/* facts */}
        <section className="rounded-2xl bg-white border border-cream-200 divide-y divide-cream-200 text-sm">
          {[
            ["Policyholder", claim.policy?.holder_first_name],
            ["Policy", `${claim.policy_no} · IDV ${inr(claim.policy?.idv_inr)}`],
            ["Policy window", `${claim.policy?.start_date} → ${claim.policy?.end_date}`],
            ["Incident", `${claim.incident_date} · reported ${claim.reported_at?.replace("T", " ")}`],
            ["Garage", claim.garage ? `${claim.garage.name}, ${claim.garage.city}${claim.garage.network ? " (network)" : " (out of network)"}` : "—"],
            ["Repair estimate", claim.estimate_total_inr ? inr(claim.estimate_total_inr) : "—"],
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
                    <td className="py-1.5 text-right tabular-nums">{inr(l.amount_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* photos */}
        {claim.photos?.length > 0 && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Incident photos ({claim.photos.length})</h2>
              <button
                disabled={busy}
                onClick={() => act("/photos-reviewed")}
                className="text-sm font-medium text-peach-600 hover:underline"
              >
                Mark photos reviewed
              </button>
            </div>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {claim.photos.map((p, i) => (
                <a key={i} href={p.file} target="_blank" rel="noreferrer">
                  <img
                    src={p.file}
                    alt={p.name || "Incident photo"}
                    className="rounded-xl border border-cream-200 object-cover aspect-square w-full hover:opacity-90"
                  />
                </a>
              ))}
            </div>
          </section>
        )}

        {/* ops actions */}
        <section className="rounded-2xl bg-white border border-cream-200 p-5 space-y-3">
          <h2 className="font-semibold text-sm">Actions</h2>
          <div className="flex flex-wrap gap-2 items-center">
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
              value={pendingStatus}
              disabled={busy}
              onChange={(e) => {
                setPendingStatus(e.target.value);
                setStatusReason("");
              }}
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

          {pendingStatus && (
            <div className="rounded-xl bg-cream-100 p-4">
              <p className="text-sm font-medium">
                Why {pendingStatus.replaceAll("_", " ").toLowerCase()}?
                {CUSTOMER_FACING.has(pendingStatus) && (
                  <span className="font-normal text-ink-500"> — the customer will see this word for word.</span>
                )}
              </p>
              <textarea
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                rows={2}
                placeholder={
                  pendingStatus === "REJECTED"
                    ? "e.g. Claim cause is mechanical breakdown — not covered under policy section M-6."
                    : pendingStatus === "APPROVED" || pendingStatus === "SETTLED"
                      ? "e.g. Photos and estimate verified with garage. Approved at full estimate."
                      : "e.g. Need senior sign-off: payout above fast-track limit."
                }
                className="mt-2 w-full rounded-xl border border-cream-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-peach-500"
              />
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => {
                    setPendingStatus("");
                    setStatusReason("");
                  }}
                  className="rounded-xl border border-cream-200 bg-white px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  disabled={busy || !statusReason.trim()}
                  onClick={() => act("/status", { status: pendingStatus, note: statusReason }, "PATCH")}
                  className="rounded-xl bg-peach-500 text-white px-5 py-2 text-sm font-medium hover:bg-peach-600 transition disabled:opacity-50"
                >
                  Confirm & notify customer
                </button>
              </div>
            </div>
          )}

          <div className="flex gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Internal note for the audit trail…"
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

          <div className="flex gap-2">
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Message the customer — lands in their inbox…"
              className="flex-1 rounded-xl border border-cream-200 px-4 py-2.5 text-sm outline-none focus:border-peach-500"
            />
            <button
              disabled={busy || !message.trim()}
              onClick={() => act("/message", { message })}
              className="rounded-xl border border-peach-500 text-peach-600 px-5 py-2.5 text-sm font-medium hover:bg-peach-500/10 transition disabled:opacity-50"
            >
              Send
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
                        : e.actor === "system"
                          ? "bg-amber-soft/10 text-amber-soft"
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
                  title={n.payload?.reason || n.payload?.message || ""}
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
