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

async function api_post(path, body) {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await res.json();
  if (!res.ok) throw new Error(d.detail || "Request failed.");
  return d;
}

const inr = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;
const REQUIRED_DOCS = {
  accident: ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
  theft: ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
  flood: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
  glass: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
};
const DOC_LABELS = {
  RC: "Registration certificate (RC)",
  DRIVING_LICENCE: "Driving licence",
  REPAIR_ESTIMATE: "Repair estimate",
  PHOTOS: "Photos of the damage",
  FIR: "FIR copy",
  BOTH_KEYS: "Both car keys",
};
const PART_TYPES = ["metal", "plastic", "rubber", "fibreglass", "glass", "paint", "labour"];

const TERMINAL_STATUSES_SET = new Set(["APPROVED", "SETTLED", "REJECTED", "AUTO_CLOSED"]);

const COPILOT_TABS = [
  { id: "explain", label: "Explain", hint: "Why is this claim where it is?" },
  { id: "next_action", label: "Next step", hint: "What should I do right now?" },
  { id: "draft", label: "Draft reply", hint: "Write the customer message for me" },
  { id: "ask", label: "Ask", hint: "Anything about this claim's record" },
];

function CopilotPanel({ claimId }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("explain");
  const [intent, setIntent] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [sentNote, setSentNote] = useState("");
  const [error, setError] = useState("");

  async function run(cap, text = "") {
    setBusy(true);
    setError("");
    setSentNote("");
    try {
      const d = await api_post(`/claims/${claimId}/copilot`, { capability: cap, text });
      setResult(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendDraft() {
    if (!result?.text) return;
    setBusy(true);
    try {
      await api_post(`/claims/${claimId}/message`, { message: result.text });
      setSentNote("Sent to the customer's inbox ✓");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function pickTab(id) {
    setTab(id);
    setResult(null);
    setError("");
    setSentNote("");
    if (id === "explain" || id === "next_action") run(id);
  }

  const needsInput = tab === "draft" || tab === "ask";

  return (
    <section className="rounded-2xl border border-peach-300 bg-peach-500/5 overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-5 py-3 flex items-center gap-2 text-left"
      >
        <span className="text-base">✨</span>
        <span className="font-semibold text-sm flex-1">
          Copilot <span className="font-normal text-ink-500">— reads the record, drafts the words; you decide</span>
        </span>
        <span className="text-xs text-ink-500">{open ? "hide" : "open"}</span>
      </button>

      {open && (
        <div className="px-5 pb-4">
          <div className="flex flex-wrap gap-2">
            {COPILOT_TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => pickTab(t.id)}
                title={t.hint}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  tab === t.id
                    ? "bg-peach-500 text-white"
                    : "bg-white border border-cream-200 text-ink-700 hover:border-peach-400"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {needsInput && (
            <div className="mt-3 flex gap-2">
              <input
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && intent.trim() && run(tab, intent)}
                placeholder={
                  tab === "draft"
                    ? "What should the message say? e.g. 'photos are blurry, ask for clearer ones'"
                    : "Ask anything about this claim…"
                }
                className="flex-1 rounded-xl border border-cream-200 bg-white px-4 py-2 text-sm outline-none focus:border-peach-500"
              />
              <button
                onClick={() => run(tab, intent)}
                disabled={busy || !intent.trim()}
                className="rounded-xl bg-peach-500 text-white px-4 py-2 text-sm font-medium disabled:opacity-40"
              >
                {busy ? "…" : tab === "draft" ? "Draft" : "Ask"}
              </button>
            </div>
          )}

          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

          {result && (
            <div className="mt-3 rounded-xl bg-white border border-cream-200 p-4">
              <p className="text-sm whitespace-pre-wrap leading-relaxed">{result.text}</p>
              <div className="mt-3 flex items-center gap-3 flex-wrap">
                <span
                  className="text-[11px] text-ink-500"
                  title={result.mode === "llm" ? `Phrased by ${result.model}` : "Deterministic engine — no LLM key configured"}
                >
                  {result.mode === "llm" ? `✨ ${result.model}` : "⚙️ deterministic"}
                </span>
                {result.capability === "draft" && (
                  <button
                    onClick={sendDraft}
                    disabled={busy}
                    className="ml-auto rounded-xl bg-leaf-500 text-white px-4 py-1.5 text-xs font-semibold disabled:opacity-40"
                  >
                    Send to customer
                  </button>
                )}
                {sentNote && <span className="text-xs text-leaf-500 font-medium">{sentNote}</span>}
              </div>
            </div>
          )}

          <p className="mt-2 text-[11px] text-ink-500">
            Read-only: the copilot can't change the claim. Drafts are sent only when you press Send; decisions only through the decision panel.
          </p>
        </div>
      )}
    </section>
  );
}

const inrDecision = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;

function DecisionPanel({ claim, onDone }) {
  const [amount, setAmount] = useState(claim.estimated_payable_inr ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/claims/${claim.claim_id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, amount: amount ? Number(amount) : null, note }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Decision failed.");
      onDone(d);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl bg-cream-100 border border-peach-300 p-4 space-y-2.5">
      <p className="text-sm font-medium">
        Final decision on {claim.claim_id}
        <span className="font-normal text-ink-500">
          {" "}— the customer sees the amount and reason word for word
        </span>
      </p>
      <div className="flex gap-2 items-center">
        <label className="text-sm text-ink-700 shrink-0">Approve payout</label>
        <input
          type="number"
          min="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-36 rounded-xl border border-cream-200 bg-white px-3 py-2 text-sm outline-none focus:border-peach-500"
        />
        <span className="text-xs text-ink-500">
          engine said {inrDecision(claim.estimated_payable_inr)} — adjust from the itemised copy
        </span>
      </div>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Reason, e.g. estimate verified with garage; bumper replaced not repaired"
        className="w-full rounded-xl border border-cream-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-peach-500"
      />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          disabled={busy || !note.trim() || !amount}
          onClick={() => decide("approve")}
          className="rounded-xl bg-leaf-500 text-white px-5 py-2.5 text-sm font-medium hover:opacity-90 transition disabled:opacity-50"
        >
          ✓ Approve {amount ? inrDecision(Number(amount)) : ""}
        </button>
        <button
          disabled={busy || !note.trim()}
          onClick={() => decide("reject")}
          className="rounded-xl bg-red-500/10 text-red-500 px-5 py-2.5 text-sm font-medium hover:bg-red-500/20 transition disabled:opacity-50"
        >
          ✗ Reject claim
        </button>
      </div>
    </div>
  );
}

function SurveyPanel({ claim, onDone }) {
  const [docs, setDocs] = useState(() => {
    const initial = {};
    for (const d of REQUIRED_DOCS[claim.claim_type] || []) {
      initial[d] = (claim.documents_submitted || []).includes(d);
    }
    return initial;
  });
  const [lines, setLines] = useState(
    (claim.estimate || []).map((l) => ({ item: l.item, part_type: l.part_type, amount: l.amount_inr }))
  );
  const [suggestions, setSuggestions] = useState(() => claim.engine_trace?.description_analysis?.suggested_lines || []);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [preview, setPreview] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // suggestions come from the customer's own description (deterministic keyword
  // extraction), preloaded so the surveyor starts from real signal, not a blank page
  const [suggestLoaded, setSuggestLoaded] = useState(
    Boolean(claim.engine_trace?.description_analysis?.suggested_lines?.length)
  );

  useEffect(() => {
    if (suggestLoaded || !(claim.description || "").trim()) return;
    api_post("/estimate/suggest", { description: claim.description, claim_type: claim.claim_type })
      .then((d) => setSuggestions(d.suggestions || []))
      .catch(() => {})
      .finally(() => setSuggestLoaded(true));
  }, []); // eslint-disable-line

  function addLine(line = { item: "", part_type: "metal", amount: "" }) {
    setLines((ls) => [
      ...ls,
      { item: line.item || "", part_type: line.part_type || "metal", amount: line.amount_inr ?? line.amount ?? "" },
    ]);
  }

  function updateLine(i, field, value) {
    const next = [...lines];
    next[i] = { ...next[i], [field]: value };
    setLines(next);
  }

  function loadSuggestions() {
    api_post("/estimate/suggest", { description: claim.description || "", claim_type: claim.claim_type })
      .then((d) => setSuggestions(d.suggestions || []))
      .catch(() => {});
  }

  function loadPreview(nextLines) {
    const est = (nextLines ?? lines)
      .filter((l) => Number(l.amount) > 0)
      .map((l) => ({ item: l.item, part_type: l.part_type, amount_inr: Number(l.amount) || 0 }));
    if (!est.length) return setPreview(null);
    api_post("/estimate/preview", {
      policy_no: claim.policy_no,
      claim_type: claim.claim_type,
      incident_date: claim.incident_date,
      garage_id: claim.garage_id,
      estimate: est,
      declarations: claim.declarations || {},
      documents_submitted: Object.entries(docs).filter(([, v]) => v).map(([k]) => k),
    })
      .then(setPreview)
      .catch(() => setPreview(null));
  }

  async function parseGarageCopy() {
    setError("");
    try {
      const d = await api_post("/estimate/parse-garage-copy", { text: pasteText });
      applyParsed(d.lines);
    } catch (e) {
      setError(e.message);
    }
  }

  function applyParsed(lines) {
    setLines(lines.map((l) => ({ item: l.item, part_type: l.part_type, amount: l.amount_inr })));
    setPasteOpen(false);
    setPasteText("");
    // suggest part-type corrections and show the payout for exactly this copy
    api_post("/estimate/suggest", {
      description: lines.map((l) => l.item).join(", ") + " " + (claim.description || ""),
      claim_type: claim.claim_type,
    })
      .then((d) => setSuggestions((d.suggestions || []).filter((s) => !lines.some((l) => l.item.toLowerCase() === s.item.toLowerCase()))))
      .catch(() => {});
    loadPreview(lines.map((l) => ({ part_type: l.part_type, amount: l.amount_inr })));
  }

  function onGarageFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(txt|csv|tsv)$/i.test(file.name)) {
      setError("Garage copies work as .csv or .txt — or paste the lines below.");
      return;
    }
    file.text().then((t) => {
      setError("");
      try {
        api_post("/estimate/parse-garage-copy", { text: t }).then((d) => applyParsed(d.lines));
      } catch (err) {
        setError(err.message);
      }
    });
  }

  async function submitSurvey() {
    setBusy(true);
    setError("");
    try {
      await api_post(`/claims/${claim.claim_id}/survey`, {
        estimate: lines
          .filter((l) => l.item.trim() || Number(l.amount) > 0)
          .map((l) => ({
            item: l.item.trim() || "Damage repair",
            part_type: l.part_type,
            amount_inr: Number(l.amount) || 0,
          })),
        docs_verified: docs,
        note,
      });
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const verifiedCount = Object.values(docs).filter(Boolean).length;

  return (
    <section className="rounded-2xl bg-white border-2 border-peach-300 p-5 space-y-5">
      <div>
        <h2 className="font-semibold text-sm">Surveyor assessment</h2>
        <p className="text-xs text-ink-500 mt-0.5">
          Validate documents, review the photos, itemise the damage — on submit, the engine triages the claim.
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3">{error}</div>
      )}

      {/* doc validation */}
      <div>
        <p className="text-sm font-medium mb-2">
          Document validation{" "}
          <span className="font-normal text-ink-500">
            ({verifiedCount}/{(REQUIRED_DOCS[claim.claim_type] || []).length} verified)
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          {(REQUIRED_DOCS[claim.claim_type] || []).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDocs({ ...docs, [d]: !docs[d] })}
              className={`rounded-full border px-4 py-2 text-sm transition ${
                docs[d]
                  ? "border-leaf-500 bg-leaf-500/10 text-leaf-500"
                  : "border-cream-200 bg-white hover:border-peach-300"
              }`}
            >
              {docs[d] ? "✓ verified" : "○ unverified"} · {DOC_LABELS[d]}
            </button>
          ))}
        </div>
      </div>

      {/* photos */}
      {claim.photos?.length > 0 && (
        <div>
          <p className="text-sm font-medium mb-2">Incident photos ({claim.photos.length})</p>
          <div className="grid grid-cols-4 gap-2">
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
        </div>
      )}

      {/* itemised damage copy */}
      <div>
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Itemised damage copy</p>
          <div className="flex gap-3">
            {(claim.description || "").trim() && suggestions.length === 0 && (
              <button type="button" onClick={loadSuggestions} className="text-sm font-medium text-peach-600">
                Suggest from description
              </button>
            )}
            <button type="button" onClick={() => setPasteOpen(!pasteOpen)} className="text-sm font-medium text-peach-600">
              {pasteOpen ? "Hide paste box" : "Paste garage copy"}
            </button>
          </div>
        </div>
        {pasteOpen && (
          <div className="mt-2 rounded-2xl border border-cream-200 bg-cream-50 p-4">
            <label className="block text-xs text-ink-500 mb-2">
              Upload the itemised copy (.csv / .txt) or paste its lines:
              <input
                type="file"
                accept=".csv,.txt,.tsv"
                onChange={onGarageFile}
                className="mt-1 block text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-cream-100 file:px-3 file:py-2 file:font-medium file:text-peach-600"
              />
            </label>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={4}
              placeholder={"Rear bumper, plastic, 7000\nPaint, 3000\nLabour, 2000"}
              className="w-full rounded-xl border border-cream-200 bg-white px-3 py-2 text-sm outline-none focus:border-peach-500"
            />
            <button
              type="button"
              onClick={parseGarageCopy}
              className="mt-2 rounded-xl bg-peach-500 text-white px-4 py-2 text-sm font-medium hover:bg-peach-600"
            >
              Read these lines
            </button>
          </div>
        )}
        {suggestions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s.item}
                type="button"
                onClick={() => {
                  addLine(s);
                  setSuggestions(suggestions.filter((x) => x.item !== s.item));
                }}
                className="rounded-full border border-peach-300 bg-white px-4 py-2 text-sm hover:border-peach-500 transition"
              >
                + {s.item} · {inr(s.amount_inr)}
              </button>
            ))}
          </div>
        )}
        <div className="mt-2 space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="flex gap-2 items-center">
              <input
                value={l.item}
                onChange={(e) => updateLine(i, "item", e.target.value)}
                placeholder="Item, e.g. Rear bumper"
                className="flex-1 min-w-0 rounded-xl border border-cream-200 px-3 py-2.5 text-sm outline-none focus:border-peach-500"
              />
              <select
                value={l.part_type}
                onChange={(e) => updateLine(i, "part_type", e.target.value)}
                className="rounded-xl border border-cream-200 px-2 py-2.5 text-sm outline-none focus:border-peach-500"
              >
                {PART_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                value={l.amount}
                onChange={(e) => updateLine(i, "amount", e.target.value)}
                placeholder="₹"
                className="w-24 rounded-xl border border-cream-200 px-3 py-2.5 text-sm outline-none focus:border-peach-500"
              />
              <button
                type="button"
                onClick={() => setLines(lines.filter((_, j) => j !== i))}
                className="text-ink-500 hover:text-red-500 px-1"
                aria-label="Remove line"
              >
                ✕
              </button>
            </div>
          ))}
          <div className="flex justify-between items-center">
            <button type="button" onClick={() => addLine()} className="text-sm font-medium text-peach-600">
              + Add line
            </button>
            <p className="text-sm text-ink-700">
              Gross:{" "}
              <span className="font-semibold">
                {inr(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))}
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* live payout preview for the surveyor */}
      {preview && (
        <div className="rounded-2xl bg-cream-100 border border-cream-200 p-4">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-medium">Payout after depreciation & deductible</p>
            <p className="text-xl font-bold text-leaf-500">{inr(preview.estimated_payable_inr)}</p>
          </div>
          <div className="mt-2 space-y-1 text-xs text-ink-700">
            {preview.lines.map((l, i) => (
              <div key={i} className="flex justify-between">
                <span>
                  {l.item} <span className="text-ink-500 capitalize">({l.part_type})</span>
                </span>
                <span>
                  {inr(l.amount_inr)}
                  {l.depreciation_pct > 0 && <> −{l.depreciation_pct}% → {inr(l.depreciated_inr)}</>}
                </span>
              </div>
            ))}
          </div>
          {preview.integrity_flags.length > 0 && (
            <ul className="mt-2 pt-2 border-t border-cream-200 space-y-1">
              {preview.integrity_flags.map((w, i) => (
                <li key={i} className="text-xs text-amber-soft">
                  ⚠ {w.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {lines.some((l) => Number(l.amount) > 0) && !preview && (
        <button
          type="button"
          onClick={() => loadPreview()}
          className="text-sm font-medium text-peach-600"
        >
          Preview payout →
        </button>
      )}

      {/* submit */}
      <div>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Survey note, e.g. On-site inspection done, damage matches photos…"
          className="w-full rounded-xl border border-cream-200 px-4 py-2.5 text-sm outline-none focus:border-peach-500"
        />
        <button
          disabled={busy || lines.length === 0 || verifiedCount === 0}
          onClick={submitSurvey}
          className="mt-2 w-full rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3 disabled:opacity-50"
        >
          {busy ? "Submitting…" : "Complete survey & run triage"}
        </button>
        <p className="mt-1.5 text-[11px] text-ink-500">
          Verified documents count as held. The engine then decides the route (fast track, review,
          docs pending…) and the customer is notified.
        </p>
      </div>
    </section>
  );
}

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
  const sla = claim.sla;

  return (
    <div className="max-w-3xl mx-auto px-5 pb-16">
      <Link to="/" className="inline-block mt-5 text-sm text-ink-500 hover:text-peach-600">
        ← Back to queue
      </Link>

      {/* SLA clock banner */}
      {sla && sla.level !== "OK" && (
        <div
          className={`mt-4 rounded-2xl border px-5 py-3 text-sm ${
            sla.level === "BREACHED" && sla.owner === "ops"
              ? "border-red-300 bg-red-50 text-red-600"
              : "border-amber-300 bg-amber-50 text-amber-700"
          }`}
        >
          {sla.level === "BREACHED" && sla.owner === "ops" ? "⏰ SLA breached — " : sla.owner === "customer" ? "⌛ Waiting on the customer — " : "⏳ Urgent — "}
          <span className="font-semibold">
            {sla.remaining_h >= 0
              ? `${Math.floor(sla.remaining_h)}h ${Math.round((sla.remaining_h % 1) * 60)}m left`
              : `${Math.floor(-sla.remaining_h)}h ${Math.round((-sla.remaining_h % 1) * 60)}m overdue`}
          </span>{" "}
          · {sla.watch}
        </div>
      )}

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
          {claim.approved_amount_inr != null ? (
            <p className="mt-1 text-sm text-ink-700">
              Approved payout: <span className="font-bold text-leaf-500">{inr(claim.approved_amount_inr)}</span>
              {claim.estimated_payable_inr != null && claim.approved_amount_inr !== claim.estimated_payable_inr && (
                <span className="text-ink-500"> (engine estimated {inr(claim.estimated_payable_inr)})</span>
              )}
            </p>
          ) : (
            claim.estimated_payable_inr != null && (
              <p className="mt-1 text-sm text-ink-700">
                Engine payout: <span className="font-bold">{inr(claim.estimated_payable_inr)}</span>
              </p>
            )
          )}
        </div>
      </div>

      {error && (
        <div className="mt-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3">
          {error}
        </div>
      )}

      <div className="mt-5 grid gap-4">
        {/* L3 copilot — explain, next step, draft, ask */}
        <CopilotPanel claimId={claim.claim_id} />

        {/* surveyor workspace — where the estimate work now lives */}
        {(claim.status === "SURVEY_PENDING" || claim.status === "DOCS_PENDING") && (
          <SurveyPanel claim={claim} onDone={load} />
        )}

        {/* what the customer described — keyword extraction for the reviewer */}
        {claim.description && trace.description_analysis && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <h2 className="font-semibold text-sm">What the customer described</h2>
            <p className="mt-1.5 text-sm text-ink-700 italic">"{claim.description}"</p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {trace.description_analysis.incident_type && (
                <span className="rounded-full bg-peach-500/10 text-peach-600 px-3 py-1 font-medium">
                  Likely: {trace.description_analysis.incident_type}
                </span>
              )}
              {(trace.description_analysis.keywords || []).map((k) => (
                <span key={k} className="rounded-full bg-cream-100 text-ink-700 px-3 py-1">
                  {k}
                </span>
              ))}
            </div>
            {(trace.description_analysis.suggested_lines || []).length > 0 && (
              <p className="mt-2 text-xs text-ink-500">
                Suggested estimate lines from this description are pre-loaded in the surveyor workspace.
              </p>
            )}
          </section>
        )}

        {/* customer-uploaded documents — auto-verified by the backend */}
        {claim.doc_uploads?.length > 0 && (
          <section className="rounded-2xl bg-white border border-cream-200 p-5">
            <h2 className="font-semibold text-sm">
              Customer documents ({claim.doc_uploads.length}) — auto-verified
            </h2>
            <div className="mt-3 space-y-2.5">
              {claim.doc_uploads.map((d, i) => (
                <div key={i} className="flex gap-3 items-start">
                  {d.file ? (
                    <a href={d.file} target="_blank" rel="noreferrer" className="shrink-0">
                      <img
                        src={d.file}
                        alt={d.doc_type}
                        className="w-14 h-14 rounded-xl border border-cream-200 object-cover hover:opacity-90"
                      />
                    </a>
                  ) : (
                    <span className="w-14 h-14 shrink-0 rounded-xl bg-cream-100 grid place-items-center text-xl">📄</span>
                  )}
                  <div className="flex-1 text-sm">
                    <p className="font-medium">
                      {d.doc_type.replaceAll("_", " ")}{" "}
                      <span
                        className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          d.status === "verified"
                            ? "bg-leaf-500/10 text-leaf-500"
                            : d.status === "warning"
                              ? "bg-amber-soft/10 text-amber-soft"
                              : "bg-red-500/10 text-red-500"
                        }`}
                      >
                        {d.status === "verified" ? "✓ auto-verified" : d.status === "warning" ? "⚠ check" : "✗ failed"}
                      </span>
                    </p>
                    {d.note && <p className="text-xs text-ink-700 mt-0.5">{d.note}</p>}
                    <p className="text-xs text-ink-500 mt-0.5">
                      {Object.entries(d.fields || {})
                        .filter(([k, v]) => v && k !== "confirmed")
                        .map(([k, v]) => `${k.replace("_", " ")}: ${v}`)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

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

          {/* final decision: approve a specific payout / reject — the human gate */}
          {["MANUAL_REVIEW", "SENIOR_REVIEW", "REJECT_RECOMMENDED", "CUSTOMER_CONFIRMATION_PENDING"].includes(
            claim.status
          ) && (
            <DecisionPanel claim={claim} onDone={(d) => { setClaim(d); }} />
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

          {/* two-way chat with the customer */}
          <div>
            <p className="text-sm font-medium mb-2">Conversation with the customer</p>
            {claim.events.filter((e) => e.kind === "chat").length > 0 ? (
              <div className="space-y-2 max-h-56 overflow-y-auto mb-2">
                {claim.events
                  .filter((e) => e.kind === "chat")
                  .map((m) => (
                    <div key={m.id} className={`flex ${m.actor === "ops" ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${
                          m.actor === "ops"
                            ? "bg-peach-500 text-white rounded-br-md"
                            : "bg-cream-100 text-ink-900 rounded-bl-md"
                        }`}
                      >
                        <p>{m.message}</p>
                        <p className={`text-[10px] mt-1 ${m.actor === "ops" ? "text-white/70" : "text-ink-500"}`}>
                          {m.actor === "ops" ? "You (ops)" : "Customer"} · {m.created_at.replace("T", " ").slice(0, 16)}
                        </p>
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-xs text-ink-500 mb-2">
                No messages yet — anything you send lands in the customer's claim chat.
              </p>
            )}
            {!TERMINAL_STATUSES_SET.has(claim.status) && (
              <div className="flex gap-2">
                <input
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && message.trim() && act("/chat", { message, from_role: "ops" })}
                  placeholder="Reply to the customer…"
                  className="flex-1 rounded-xl border border-cream-200 px-4 py-2.5 text-sm outline-none focus:border-peach-500"
                />
                <button
                  disabled={busy || !message.trim()}
                  onClick={() => act("/chat", { message, from_role: "ops" })}
                  className="rounded-xl border border-peach-500 text-peach-600 px-5 py-2.5 text-sm font-medium hover:bg-peach-500/10 transition disabled:opacity-50"
                >
                  Send
                </button>
              </div>
            )}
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
