import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";

const TEMPLATE_COPY = {
  ACK: { icon: "📨", title: "We've received your claim" },
  DOCS_MISSING: { icon: "📎", title: "Documents still needed" },
  APPROVED: { icon: "🎉", title: "Your claim is approved" },
  SETTLED: { icon: "🤝", title: "Claim settled" },
  NCB_ADVISORY: { icon: "🤔", title: "A decision for you to make" },
  STATUS_UPDATE: { icon: "🔄", title: "Update on your claim" },
  REJECTED: { icon: "❗", title: "About your claim" },
  REMINDER: { icon: "⏰", title: "Gentle reminder: documents pending" },
  AUTO_CLOSED: { icon: "📁", title: "Claim closed automatically" },
  CUSTOM_MESSAGE: { icon: "💬", title: "Message from our team" },
};

const inr = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;

function NotificationCard({ n }) {
  const copy = TEMPLATE_COPY[n.template] || { icon: "✉️", title: n.template };
  const p = n.payload || {};
  return (
    <div className="rounded-2xl bg-white border border-cream-200 px-5 py-4 flex gap-3 items-start">
      <span className="text-lg">{copy.icon}</span>
      <div className="flex-1">
        <p className="font-medium text-sm">{copy.title}</p>
        <p className="text-xs text-ink-500 mt-0.5">{n.created_at.replace("T", " · ")} IST</p>

        {n.template === "DOCS_MISSING" && p.missing_documents?.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink-700">
            {p.missing_documents.map((d) => (
              <li key={d}>📎 {d.replaceAll("_", " ").toLowerCase()}</li>
            ))}
          </ul>
        )}
        {n.template === "APPROVED" && p.amount_inr != null && (
          <p className="mt-1 text-sm text-leaf-500 font-semibold">Payout: {inr(p.amount_inr)}</p>
        )}
        {n.template === "SETTLED" && p.amount_inr != null && (
          <p className="mt-1 text-sm text-leaf-500 font-semibold">Paid: {inr(p.amount_inr)}</p>
        )}
        {n.template === "NCB_ADVISORY" && p.estimated_payable_inr != null && p.ncb_at_stake_inr != null && (
          <p className="mt-1 text-sm text-ink-700">
            Claiming pays {inr(p.estimated_payable_inr)}, but you'd lose {inr(p.ncb_at_stake_inr)} of
            your no-claim bonus at renewal. You decide — contact us to proceed or withdraw.
          </p>
        )}
        {p.reason && <p className="mt-1.5 text-sm text-ink-700">"{p.reason}"</p>}
        {n.template === "CUSTOM_MESSAGE" && p.message && (
          <p className="mt-1 text-sm text-ink-700">{p.message}</p>
        )}
      </div>
    </div>
  );
}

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

function PhotoUpload({ claimId, onDone }) {
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);

  async function upload() {
    setBusy(true);
    try {
      const payload = await Promise.all(
        files.map(
          (p) =>
            new Promise((resolve) => {
              const r = new FileReader();
              r.onload = () => resolve({ name: p.name, data_base64: r.result });
              r.readAsDataURL(p);
            })
        )
      );
      await api.uploadPhotos(claimId, payload);
      setFiles([]);
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl bg-white border border-cream-200 p-5">
      <p className="text-sm text-ink-700">
        A photo of the damage helps the reviewer understand what happened — and speeds up the decision.
      </p>
      <input
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 6))}
        className="mt-3 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-cream-100 file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-peach-600"
      />
      {files.length > 0 && (
        <button
          onClick={upload}
          disabled={busy}
          className="mt-3 block rounded-xl bg-peach-500 hover:bg-peach-600 transition text-white text-sm font-medium px-5 py-2.5 disabled:opacity-60"
        >
          {busy ? "Uploading…" : `Upload ${files.length} photo${files.length > 1 ? "s" : ""}`}
        </button>
      )}
    </div>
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
                  {claim.missing_documents.map((d) =>
                    d === "REPAIR_ESTIMATE" ? (
                      <li key={d} className="text-ink-700">
                        ✿ Repair estimate — the surveyor will handle this on inspection
                      </li>
                    ) : (
                      <li key={d}>📎 {d.replaceAll("_", " ").toLowerCase()}</li>
                    )
                  )}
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
                {[...claim.notifications].reverse().map((n) => (
                  <NotificationCard key={n.id} n={n} />
                ))}
              </div>
            </section>
          )}

          {/* photos */}
          <section>
            <h2 className="font-semibold mb-2">Incident photos</h2>
            {claim.photos?.length > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {claim.photos.map((p, i) => (
                  <img
                    key={i}
                    src={p.file}
                    alt={p.name || "Incident photo"}
                    className="rounded-xl border border-cream-200 object-cover aspect-square w-full"
                  />
                ))}
              </div>
            ) : (
              <PhotoUpload claimId={claim.claim_id} onDone={load} />
            )}
          </section>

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
