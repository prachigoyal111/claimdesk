import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";

const TEMPLATE_COPY = {
  ACK: { icon: "📨", title: "We've received your claim" },
  DOCS_MISSING: { icon: "📎", title: "Documents still needed" },
  APPROVED: { icon: "🎉", title: "Your claim is approved" },
  NCB_ADVISORY: { icon: "🤔", title: "A decision for you to make" },
  REMINDER: { icon: "⏰", title: "Gentle reminder: documents pending" },
  AUTO_CLOSED: { icon: "📁", title: "Claim closed automatically" },
};

function Timeline({ events }) {
  const relevant = events.filter(
    (e) => e.kind === "filed" || e.kind === "status_change" || e.kind === "docs_received"
  );
  return (
    <ol className="relative border-l-2 border-cream-200 ml-3 space-y-6">
      {relevant.map((e, i) => (
        <li key={e.id} className="ml-6">
          <span
            className={`absolute -left-[9px] w-4 h-4 rounded-full border-2 ${
              i === relevant.length - 1
                ? "bg-peach-500 border-peach-500"
                : "bg-white border-peach-300"
            }`}
          />
          <p className="font-medium text-sm">{e.message}</p>
          <p className="text-xs text-ink-500 mt-0.5">
            {e.created_at.replace("T", " · ")} IST
          </p>
        </li>
      ))}
    </ol>
  );
}

export default function TrackClaim() {
  const { claimId: urlId } = useParams();
  const navigate = useNavigate();
  const [input, setInput] = useState(urlId || "");
  const [claim, setClaim] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback((id) => {
    setError("");
    setLoading(true);
    api
      .getClaim(id)
      .then(setClaim)
      .catch((e) => {
        setClaim(null);
        setError(
          id
            ? e.message
            : "Enter your claim ID (it looks like CL-0101) — it's in your confirmation."
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (urlId) load(urlId);
  }, [urlId, load]);

  const statusInfo = claim?.status_info;

  return (
    <div className="max-w-xl mx-auto px-5 pb-20">
      {!claim && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`/track/${input.trim().toUpperCase()}`);
          }}
          className="pt-12"
        >
          <h1 className="text-2xl font-bold">Track your claim</h1>
          <p className="mt-1 text-sm text-ink-700">
            One live timeline. No phone calls, no "we'll get back to you".
          </p>
          <div className="mt-5 flex gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value.toUpperCase())}
              placeholder="Claim ID, e.g. CL-0101"
              className="flex-1 rounded-xl border border-cream-200 bg-white px-4 py-3 outline-none focus:border-peach-500 transition"
            />
            <button className="rounded-xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold px-6">
              {loading ? "…" : "Track"}
            </button>
          </div>
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        </form>
      )}

      {claim && (
        <div className="pt-8 space-y-6">
          <button
            onClick={() => {
              setClaim(null);
              setInput("");
            }}
            className="text-sm text-ink-500 hover:text-peach-600"
          >
            ← Track a different claim
          </button>

          {/* status hero */}
          <div className="rounded-2xl bg-white border border-cream-200 p-6">
            <p className="text-xs uppercase tracking-wide text-ink-500">
              {claim.claim_id} · {claim.claim_type} claim
            </p>
            <h1 className="mt-1 text-xl font-bold">{statusInfo?.label}</h1>
            <p className="mt-2 text-sm text-ink-700 leading-relaxed">{statusInfo?.next}</p>
            {claim.status === "DOCS_PENDING" && claim.missing_documents.length > 0 && (
              <div className="mt-4 rounded-xl bg-cream-100 p-4">
                <p className="text-sm font-medium">Please send us:</p>
                <ul className="mt-1.5 space-y-1 text-sm">
                  {claim.missing_documents.map((d) => (
                    <li key={d}>📎 {d.replaceAll("_", " ").toLowerCase()}</li>
                  ))}
                </ul>
              </div>
            )}
            {claim.estimated_payable_inr != null && (
              <p className="mt-4 text-sm">
                Estimated payout:{" "}
                <span className="font-bold text-leaf-500">
                  ₹{claim.estimated_payable_inr.toLocaleString("en-IN")}
                </span>
              </p>
            )}
          </div>

          {/* messages */}
          {claim.notifications.length > 0 && (
            <section>
              <h2 className="font-semibold mb-2">Messages from us</h2>
              <div className="space-y-2">
                {[...claim.notifications].reverse().map((n) => {
                  const copy = TEMPLATE_COPY[n.template] || { icon: "✉️", title: n.template };
                  return (
                    <div
                      key={n.id}
                      className="rounded-2xl bg-white border border-cream-200 px-5 py-4 flex gap-3 items-start"
                    >
                      <span className="text-lg">{copy.icon}</span>
                      <div>
                        <p className="font-medium text-sm">{copy.title}</p>
                        <p className="text-xs text-ink-500 mt-0.5">
                          {n.created_at.replace("T", " · ")} IST
                        </p>
                        {n.template === "DOCS_MISSING" &&
                          n.payload?.missing_documents?.length > 0 && (
                            <p className="text-sm text-ink-700 mt-1">
                              Needed: {n.payload.missing_documents.join(", ")}
                            </p>
                          )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* timeline */}
          <section>
            <h2 className="font-semibold mb-4">Your claim's journey</h2>
            <Timeline events={claim.events} />
          </section>

          {/* claim facts */}
          <section className="rounded-2xl bg-white border border-cream-200 divide-y divide-cream-200 text-sm">
            {[
              ["Car", `${claim.policy?.vehicle?.make_model} · ${claim.policy?.vehicle?.reg_no}`],
              ["Garage", claim.garage ? `${claim.garage.name}, ${claim.garage.city}` : "—"],
              [
                "Repair estimate",
                claim.estimate_total_inr
                  ? `₹${claim.estimate_total_inr.toLocaleString("en-IN")}`
                  : "Not submitted yet",
              ],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-5 py-3">
                <span className="text-ink-500">{k}</span>
                <span className="text-right font-medium">{v}</span>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
