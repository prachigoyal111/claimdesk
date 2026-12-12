import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";

const TEMPLATE_COPY = {
  ACK: { icon: "📨", title: "We've received your claim" },
  DOCS_MISSING: { icon: "📎", title: "Documents still needed" },
  DOCS_RECEIVED: { icon: "✅", title: "Documents received — thank you" },
  APPROVED: { icon: "🎉", title: "Your claim is approved" },
  SETTLED: { icon: "🤝", title: "Claim settled" },
  NCB_ADVISORY: { icon: "🤔", title: "A decision for you to make" },
  STATUS_UPDATE: { icon: "🔄", title: "Update on your claim" },
  REJECTED: { icon: "❗", title: "About your claim" },
  REMINDER: { icon: "⏰", title: "Gentle reminder: documents pending" },
  SLA_DELAY: { icon: "⏳", title: "Running a little late — here's where things stand" },
  AUTO_CLOSED: { icon: "📁", title: "Claim closed automatically" },
  CUSTOM_MESSAGE: { icon: "💬", title: "Message from our team" },
};

const inr = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;

const TERMINAL = ["APPROVED", "SETTLED", "REJECTED", "AUTO_CLOSED"];

function NotificationCard({ n, claim }) {
  const copy = TEMPLATE_COPY[n.template] || { icon: "✉️", title: n.template };
  const p = n.payload || {};
  // A DOCS_MISSING message is history — show what (if anything) is still outstanding
  // now, instead of repeating the original list forever.
  const outstanding =
    n.template === "DOCS_MISSING"
      ? (p.missing_documents || []).filter(
          (d) => !(claim?.documents_submitted || []).includes(d)
        )
      : [];
  const resolved = n.template === "DOCS_MISSING" && outstanding.length === 0;
  return (
    <div
      className={`rounded-2xl bg-white border px-5 py-4 flex gap-3 items-start ${
        resolved ? "border-leaf-500/40 opacity-80" : "border-cream-200"
      }`}
    >
      <span className="text-lg">{resolved ? "✅" : copy.icon}</span>
      <div className="flex-1">
        <p className="font-medium text-sm">
          {resolved ? "Documents were needed — all received now" : copy.title}
        </p>
        <p className="text-xs text-ink-500 mt-0.5">{n.created_at.replace("T", " · ")} IST</p>

        {!resolved && n.template === "DOCS_MISSING" && outstanding.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink-700">
            {outstanding.map((d) => (
              <li key={d}>
                📎{" "}
                {d === "REPAIR_ESTIMATE"
                  ? "Repair estimate — the surveyor handles this"
                  : d.replaceAll("_", " ").toLowerCase()}
              </li>
            ))}
          </ul>
        )}
        {n.template === "DOCS_RECEIVED" && p.received?.length > 0 && (
          <p className="mt-1 text-sm text-ink-700">
            {p.received.join(", ").replaceAll("_", " ").toLowerCase()} — verified and on file.
          </p>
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

function PayoutBreakdown({ claim }) {
  const payout = claim.engine_trace?.payout;
  if (!payout?.lines?.length || claim.estimated_payable_inr == null) return null;
  const approved = claim.approved_amount_inr;
  const showApproved = approved != null && ["APPROVED", "SETTLED"].includes(claim.status);
  return (
    <section className="rounded-2xl bg-white border-2 border-peach-300 p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold text-sm">
          {showApproved ? "Your approved payout" : "Your estimated payout, in detail"}
        </h2>
        <p className={`text-2xl font-bold ${showApproved ? "text-leaf-500" : "text-leaf-500"}`}>
          {inr(showApproved ? approved : claim.estimated_payable_inr)}
        </p>
      </div>
      {showApproved && (
        <p className="mt-1 text-xs text-ink-700">
          Approved by the claims desk{claim.approved_amount_inr !== claim.estimated_payable_inr
            ? ` — adjusted from the ₹${claim.estimated_payable_inr.toLocaleString("en-IN")} estimate based on the itemised assessment`
            : " — matches the estimate"}
          . The estimate breakdown below shows how it was calculated.
        </p>
      )}
      <div className="mt-3 space-y-1.5 text-sm text-ink-700">
        {payout.lines.map((l, i) => (
          <div key={i} className="flex justify-between">
            <span>
              {l.item} <span className="text-ink-500 capitalize">({l.part_type})</span>
            </span>
            <span>
              {inr(l.amount_inr)}
              {l.depreciation_pct > 0 && (
                <span className="text-ink-500">
                  {" "}−{l.depreciation_pct}% → <span className="font-medium text-ink-700">{inr(l.depreciated_inr)}</span>
                </span>
              )}
            </span>
          </div>
        ))}
        <div className="flex justify-between pt-2 border-t border-cream-200">
          <span>After depreciation</span>
          <span>{inr(payout.depreciated_subtotal_inr)}</span>
        </div>
        <div className="flex justify-between">
          <span>Compulsory deductible</span>
          <span>−{inr(payout.deductible_inr)}</span>
        </div>
        {payout.zero_dep_applies && (
          <p className="text-xs text-leaf-500">✓ Zero-dep add-on applied — no depreciation charged</p>
        )}
        {claim.claim_type === "theft" && (
          <p className="text-xs text-ink-500">Theft pays the car's IDV minus the deductible.</p>
        )}
      </div>
      <p className="mt-3 text-[11px] text-ink-500">
        Estimate based on the surveyor's assessment — the final amount is confirmed at approval.
      </p>
    </section>
  );
}

function ChatWindow({ claim, onSent }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closed = TERMINAL.includes(claim.status);
  const thread = claim.events.filter((e) => e.kind === "chat");

  async function send() {
    if (!text.trim()) return;
    setBusy(true);
    setError("");
    try {
      const d = await api.chat(claim.claim_id, text, "customer");
      onSent(d);
      setText("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="font-semibold mb-2">Chat with the claims desk</h2>
      <div className="rounded-2xl bg-white border border-cream-200 p-4">
        {thread.length === 0 ? (
          <p className="text-sm text-ink-500">
            Questions about your claim? Add to the discussion here — the claims desk replies in this thread.
          </p>
        ) : (
          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {thread.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.actor === "customer" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${
                    m.actor === "customer"
                      ? "bg-peach-500 text-white rounded-br-md"
                      : "bg-cream-100 text-ink-900 rounded-bl-md"
                  }`}
                >
                  <p>{m.message}</p>
                  <p className={`text-[10px] mt-1 ${m.actor === "customer" ? "text-white/70" : "text-ink-500"}`}>
                    {m.actor === "customer" ? "You" : "Claims desk"} · {m.created_at.replace("T", " ").slice(0, 16)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
        {closed ? (
          <p className="mt-3 text-xs text-ink-500">This claim is closed — the conversation is read-only.</p>
        ) : (
          <>
            <div className="mt-3 flex gap-2">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && send()}
                placeholder="Type a message…"
                className="flex-1 rounded-xl border border-cream-200 px-4 py-2.5 text-sm outline-none focus:border-peach-500"
              />
              <button
                onClick={send}
                disabled={busy || !text.trim()}
                className="rounded-xl bg-peach-500 text-white px-5 py-2.5 text-sm font-medium hover:bg-peach-600 transition disabled:opacity-50"
              >
                Send
              </button>
            </div>
            {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function DocUploadPanel({ claim, onDone }) {
  const [inputs, setInputs] = useState(() => {
    const init = {};
    for (const d of claim.missing_documents || []) {
      if (d === "REPAIR_ESTIMATE") continue;
      if (d === "RC") init[d] = { file: null, fields: { reg_no: claim.policy?.vehicle?.reg_no || "", owner_name: claim.policy?.holder_first_name || "" } };
      else if (d === "DRIVING_LICENCE") init[d] = { file: null, fields: { licence_no: "", holder_name: claim.policy?.holder_first_name || "", expiry_date: "" } };
      else if (d === "FIR") init[d] = { file: null, fields: { fir_no: "" } };
      else if (d === "BOTH_KEYS") init[d] = { file: null, fields: { confirmed: false } };
      else init[d] = { file: null, fields: {} };
    }
    return init;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const docLabels = {
    RC: "Registration certificate (RC)",
    DRIVING_LICENCE: "Driving licence",
    FIR: "FIR copy",
    BOTH_KEYS: "Both car keys",
    PHOTOS: "Photos of the damage",
  };

  function field(doc, key, value) {
    setInputs((p) => ({ ...p, [doc]: { ...p[doc], fields: { ...p[doc].fields, [key]: value } } }));
  }
  function file(doc, f) {
    setInputs((p) => ({ ...p, [doc]: { ...p[doc], file: f } }));
  }
  function ready(doc) {
    const i = inputs[doc];
    if (!i) return false;
    if (doc === "DRIVING_LICENCE") return Boolean(i.fields.licence_no?.trim() && i.fields.expiry_date);
    if (doc === "FIR") return Boolean(i.fields.fir_no?.trim());
    if (doc === "BOTH_KEYS") return Boolean(i.fields.confirmed);
    if (doc === "RC") return Boolean(i.fields.reg_no?.trim());
    return Boolean(i.file);
  }

  async function toB64(f) {
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve({ name: f.name, data_base64: r.result });
      r.readAsDataURL(f);
    });
  }

  async function uploadAll() {
    setBusy(true);
    setError("");
    try {
      const documents = [];
      for (const [doc, i] of Object.entries(inputs)) {
        if (!ready(doc)) continue;
        const f = i.file ? await toB64(i.file) : { name: "", data_base64: "" };
        documents.push({ doc_type: doc, name: f.name, data_base64: f.data_base64, fields: i.fields });
      }
      if (!documents.length) return;
      const d = await api.uploadDocuments(claim.claim_id, documents);
      onDone(d);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const anyReady = Object.keys(inputs).some(ready);
  if (!(claim.missing_documents || []).some((d) => d !== "REPAIR_ESTIMATE")) return null;

  return (
    <section className="rounded-2xl bg-white border-2 border-peach-300 p-5 space-y-3">
      <div>
        <h2 className="font-semibold text-sm">Upload the missing documents</h2>
        <p className="text-xs text-ink-500 mt-0.5">
          Snap a photo of each and fill in its details — we verify them automatically the moment you send.
        </p>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="space-y-3">
        {(claim.missing_documents || [])
          .filter((d) => d !== "REPAIR_ESTIMATE")
          .map((doc) => {
            const i = inputs[doc] || { fields: {} };
            return (
              <div key={doc} className={`rounded-xl border p-3.5 ${ready(doc) ? "border-leaf-500/50 bg-leaf-500/5" : "border-cream-200"}`}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">{docLabels[doc] || doc}</p>
                  {ready(doc) && <span className="text-leaf-500 text-xs font-medium">✓ ready</span>}
                </div>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => file(doc, e.target.files?.[0] || null)}
                  className="mt-1.5 text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-cream-100 file:px-3 file:py-1.5 file:font-medium file:text-peach-600"
                />
                {doc === "RC" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input value={i.fields.reg_no || ""} onChange={(e) => field(doc, "reg_no", e.target.value.toUpperCase())} placeholder="Registration no." className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                    <input value={i.fields.owner_name || ""} onChange={(e) => field(doc, "owner_name", e.target.value)} placeholder="Owner name" className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                    <input value={i.fields.vehicle_class || ""} onChange={(e) => field(doc, "vehicle_class", e.target.value)} placeholder="Vehicle class (e.g. LMV — private)" className="col-span-2 rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                  </div>
                )}
                {doc === "DRIVING_LICENCE" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input value={i.fields.licence_no || ""} onChange={(e) => field(doc, "licence_no", e.target.value)} placeholder="Licence number" className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                    <input type="date" value={i.fields.expiry_date || ""} onChange={(e) => field(doc, "expiry_date", e.target.value)} className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                    <input type="date" value={i.fields.issue_date || ""} onChange={(e) => field(doc, "issue_date", e.target.value)} className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" placeholder="" />
                    <input value={i.fields.holder_name || ""} onChange={(e) => field(doc, "holder_name", e.target.value)} placeholder="Name on licence" className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                  </div>
                )}
                {doc === "FIR" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input value={i.fields.fir_no || ""} onChange={(e) => field(doc, "fir_no", e.target.value)} placeholder="FIR number" className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                    <input type="date" value={i.fields.fir_date || ""} onChange={(e) => field(doc, "fir_date", e.target.value)} className="rounded-lg border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500" />
                  </div>
                )}
                {doc === "BOTH_KEYS" && (
                  <button type="button" onClick={() => field(doc, "confirmed", !i.fields.confirmed)} className={`mt-2 rounded-full border px-4 py-1.5 text-sm ${i.fields.confirmed ? "border-leaf-500 bg-leaf-500/10 text-leaf-500" : "border-cream-200"}`}>
                    {i.fields.confirmed ? "✓" : "○"} I have both keys
                  </button>
                )}
              </div>
            );
          })}
      </div>
      <button
        onClick={uploadAll}
        disabled={busy || !anyReady}
        className="w-full rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3 disabled:opacity-50"
      >
        {busy ? "Sending…" : "Send documents for verification"}
      </button>
    </section>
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
                {claim.approved_amount_inr != null ? "Approved payout: " : "Estimated payout: "}
                <span className="font-bold text-leaf-500">
                  {inr(claim.approved_amount_inr ?? claim.estimated_payable_inr)}
                </span>
              </p>
            )}
          </div>

          {/* messages */}
          {claim.notifications.length > 0 && (
            <section>
              <h2 className="font-semibold mb-2">Messages from us</h2>
              <div className="space-y-2">
                {[...claim.notifications]
                  .filter((n) => n.to_role === "customer")
                  .reverse()
                  .map((n) => (
                  <NotificationCard key={n.id} n={n} claim={claim} />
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

          {/* upload missing docs right here */}
          {claim.status === "DOCS_PENDING" && <DocUploadPanel claim={claim} onDone={setClaim} />}

          {/* detailed payout */}
          <PayoutBreakdown claim={claim} />

          {/* chat with the claims desk */}
          <ChatWindow claim={claim} onSent={setClaim} />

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
