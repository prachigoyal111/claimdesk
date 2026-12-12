import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api.js";

const CLAIM_TYPES = [
  { id: "accident", label: "Accident", desc: "Collision or damage on the road", icon: "🚗" },
  { id: "theft", label: "Theft", desc: "The car was stolen", icon: "🔍" },
  { id: "flood", label: "Flood", desc: "Water or natural calamity damage", icon: "🌧" },
  { id: "glass", label: "Glass only", desc: "Windscreen or window damage", icon: "🪟" },
];

const CAUSES = [
  "Collision with another vehicle",
  "Hit a stationary object",
  "Fire",
  "Flood or storm",
  "Broken glass",
  "Theft",
  "Mechanical / electrical breakdown",
  "Something else",
];

const PART_TYPES = [
  { id: "metal", label: "Metal part" },
  { id: "plastic", label: "Plastic / rubber part" },
  { id: "fibreglass", label: "Fibreglass part" },
  { id: "glass", label: "Glass" },
  { id: "paint", label: "Paint" },
  { id: "labour", label: "Labour" },
];

const STEPS = ["Policy", "What happened", "Garage & docs", "Review"];

export default function FileClaim() {
  const { policyNo: urlPolicy, regNo: urlReg } = useParams();
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [error, setError] = useState("");

  // step 1 — identify
  const [policyNo, setPolicyNo] = useState(urlPolicy || "");
  const [regNo, setRegNo] = useState((urlReg || "").toUpperCase());
  const [policy, setPolicy] = useState(null);

  // step 2 — what happened
  const [claimType, setClaimType] = useState("");
  const [incidentDate, setIncidentDate] = useState("");
  const [cause, setCause] = useState("");
  const [causeOther, setCauseOther] = useState("");
  const [description, setDescription] = useState("");

  // step 3 — garage, docs, estimate
  const [garages, setGarages] = useState([]);
  const [garageId, setGarageId] = useState("");
  const [docs, setDocs] = useState([]);
  const [lines, setLines] = useState([]);

  // step 4 — submit
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (urlPolicy && urlReg && !policy) {
      api
        .lookupPolicy(urlPolicy, urlReg)
        .then((d) => setPolicy(d.policy))
        .catch((e) => setError(e.message));
    }
  }, []); // eslint-disable-line

  const docList = {
    accident: ["RC", "DRIVING_LICENCE", "REPAIR_ESTIMATE", "PHOTOS"],
    theft: ["RC", "DRIVING_LICENCE", "FIR", "BOTH_KEYS"],
    flood: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
    glass: ["RC", "PHOTOS", "REPAIR_ESTIMATE"],
  };
  const docLabels = {
    RC: "Registration certificate (RC)",
    DRIVING_LICENCE: "Driving licence",
    REPAIR_ESTIMATE: "Repair estimate",
    PHOTOS: "Photos of the damage",
    FIR: "FIR copy",
    BOTH_KEYS: "Both car keys",
  };

  const estimateTotal = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  async function identify(e) {
    e.preventDefault();
    setError("");
    try {
      const d = await api.lookupPolicy(policyNo, regNo);
      setPolicy(d.policy);
      setStep(1);
    } catch (err) {
      setError(err.message);
    }
  }

  function validateStep2() {
    if (!claimType) return "Please choose what happened to your car.";
    if (!incidentDate) return "Please pick the date of the incident.";
    if (!cause) return "Please tell us the cause.";
    if (cause === "Something else" && !causeOther.trim())
      return "Tell us briefly what happened, or pick one of the options.";
    return "";
  }

  function toStep3() {
    const v = validateStep2();
    if (v) return setError(v);
    setError("");
    api
      .garages()
      .then(setGarages)
      .catch((e) => setError(e.message));
    setDocs(docList[claimType] || []);
    setStep(2);
  }

  function addLine() {
    setLines([...lines, { item: "", part_type: "metal", amount: "" }]);
  }

  function updateLine(i, field, value) {
    const next = [...lines];
    next[i] = { ...next[i], [field]: value };
    setLines(next);
  }

  function toggleDoc(doc) {
    setDocs(docs.includes(doc) ? docs.filter((d) => d !== doc) : [...docs, doc]);
  }

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const body = {
        policy_no: policyNo.trim().toUpperCase(),
        claim_type: claimType,
        incident_date: incidentDate,
        description:
          description.trim() || (cause === "Something else" ? causeOther.trim() : ""),
        garage_id: garageId,
        declarations: {
          cause:
            cause === "Theft"
              ? "theft"
              : cause === "Fire"
                ? "fire"
                : cause === "Flood or storm"
                  ? "flood"
                  : cause === "Broken glass"
                    ? "glass"
                    : cause === "Mechanical / electrical breakdown"
                      ? "mechanical_breakdown"
                      : "collision",
          driver_had_valid_licence: true,
          alcohol_involved: false,
          commercial_use: false,
        },
        documents_submitted: docs,
        estimate: lines
          .filter((l) => l.item.trim() || Number(l.amount) > 0)
          .map((l) => ({
            item: l.item.trim() || "Damage repair",
            part_type: l.part_type,
            amount_inr: Number(l.amount) || 0,
          })),
      };
      const d = await api.fileClaim(body);
      setResult(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  // ---------- submitted success screen ----------
  if (result) {
    return (
      <div className="max-w-xl mx-auto px-5 py-16 text-center">
        <div className="w-16 h-16 mx-auto rounded-full bg-leaf-500/10 grid place-items-center text-3xl">
          ✅
        </div>
        <h1 className="mt-5 text-2xl font-bold">We've got your claim</h1>
        <p className="mt-2 text-ink-700">
          Claim <span className="font-semibold">{result.claim_id}</span> is filed and in the
          system. Nothing else is needed from you right now.
        </p>

        <div className="mt-8 rounded-2xl bg-white border border-cream-200 p-6 text-left space-y-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">Status</p>
            <p className="font-semibold">{result.status.replaceAll("_", " ").toLowerCase()}</p>
          </div>
          {result.missing_documents.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">
                Still needed from you
              </p>
              <ul className="mt-1 space-y-1 text-sm">
                {result.missing_documents.map((d) => (
                  <li key={d}>📎 {docLabels[d] || d}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">What happens next</p>
            <p className="text-sm text-ink-700">
              Our team takes it from here. You'll see every update on your claim's timeline.
            </p>
          </div>
        </div>

        <button
          onClick={() => navigate(`/track/${result.claim_id}`)}
          className="mt-8 rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold px-8 py-4"
        >
          Track this claim
        </button>
      </div>
    );
  }

  // ---------- stepper ----------
  return (
    <div className="max-w-xl mx-auto px-5 pb-20">
      {/* progress */}
      <div className="pt-6 pb-8">
        <div className="flex items-center gap-1.5">
          {STEPS.map((label, i) => (
            <div key={label} className="flex-1">
              <div
                className={`h-1.5 rounded-full transition-colors ${
                  i <= step ? "bg-peach-500" : "bg-cream-200"
                }`}
              />
              <p
                className={`mt-1.5 text-[11px] ${
                  i === step ? "font-semibold text-peach-600" : "text-ink-500"
                }`}
              >
                {label}
              </p>
            </div>
          ))}
        </div>
      </div>

      {error && (
        <div className="mb-5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3">
          {error}
        </div>
      )}

      {/* STEP 1 — identify */}
      {step === 0 && (
        <form onSubmit={identify} className="space-y-5">
          <div>
            <h1 className="text-2xl font-bold">Let's find your policy</h1>
            <p className="mt-1 text-sm text-ink-700">
              Both are on your policy card or the ACKO app.
            </p>
          </div>
          <label className="block">
            <span className="text-sm font-medium">Policy number</span>
            <input
              value={policyNo}
              onChange={(e) => setPolicyNo(e.target.value.toUpperCase())}
              placeholder="e.g. MP-1006"
              className="mt-1.5 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 outline-none focus:border-peach-500 transition"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">Vehicle registration</span>
            <input
              value={regNo}
              onChange={(e) => setRegNo(e.target.value.toUpperCase())}
              placeholder="e.g. KA-03-LM-4321"
              className="mt-1.5 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 outline-none focus:border-peach-500 transition"
            />
          </label>
          <button className="w-full rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3.5">
            Continue
          </button>
        </form>
      )}

      {/* STEP 2 — what happened */}
      {step === 1 && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold">
              Sorry about today, {policy?.holder_first_name || "there"}.
            </h1>
            <p className="mt-1 text-sm text-ink-700">
              Just a few taps — pick what fits, we do the rest.
            </p>
          </div>

          <div>
            <p className="text-sm font-medium mb-2">What happened?</p>
            <div className="grid grid-cols-2 gap-2.5">
              {CLAIM_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setClaimType(t.id)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    claimType === t.id
                      ? "border-peach-500 bg-peach-500/10"
                      : "border-cream-200 bg-white hover:border-peach-300"
                  }`}
                >
                  <span className="text-xl">{t.icon}</span>
                  <p className="mt-1.5 font-semibold text-sm">{t.label}</p>
                  <p className="text-xs text-ink-500 mt-0.5">{t.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="text-sm font-medium">When did it happen?</span>
            <input
              type="date"
              value={incidentDate}
              max="2026-12-12"
              onChange={(e) => setIncidentDate(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 outline-none focus:border-peach-500 transition"
            />
          </label>

          <div>
            <p className="text-sm font-medium mb-2">The cause was…</p>
            <div className="flex flex-wrap gap-2">
              {CAUSES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCause(c)}
                  className={`rounded-full border px-4 py-2 text-sm transition ${
                    cause === c
                      ? "border-peach-500 bg-peach-500 text-white"
                      : "border-cream-200 bg-white hover:border-peach-300"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            {cause === "Something else" && (
              <textarea
                value={causeOther}
                onChange={(e) => setCauseOther(e.target.value)}
                placeholder="Tell us in your own words what happened…"
                rows={2}
                className="mt-3 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 text-sm outline-none focus:border-peach-500 transition"
              />
            )}
          </div>

          <label className="block">
            <span className="text-sm font-medium">
              Anything else we should know?{" "}
              <span className="font-normal text-ink-500">(optional)</span>
            </span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Reversed into a pole in the parking lot; rear bumper cracked."
              rows={2}
              className="mt-1.5 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 text-sm outline-none focus:border-peach-500 transition"
            />
          </label>

          <div className="flex gap-3">
            <button
              onClick={() => setStep(0)}
              className="rounded-2xl border border-cream-200 bg-white px-6 py-3.5 font-medium"
            >
              Back
            </button>
            <button
              onClick={toStep3}
              className="flex-1 rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3.5"
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {/* STEP 3 — garage, docs, estimate */}
      {step === 2 && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold">Where will it be repaired?</h1>
            <p className="mt-1 text-sm text-ink-700">
              Network garages mean cashless — you don't pay upfront.
            </p>
          </div>

          <div>
            <label className="block">
              <span className="text-sm font-medium">Choose a garage</span>
              <select
                value={garageId}
                onChange={(e) => setGarageId(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-cream-200 bg-white px-4 py-3 outline-none focus:border-peach-500 transition"
              >
                <option value="">Pick a garage…</option>
                {garages.map((g) => (
                  <option key={g.garage_id} value={g.garage_id}>
                    {g.name} · {g.city}
                    {g.network ? " · cashless" : " · reimbursement"}
                  </option>
                ))}
              </select>
            </label>
            {garageId && (
              <p
                className={`mt-2 text-sm ${
                  garages.find((g) => g.garage_id === garageId)?.network
                    ? "text-leaf-500"
                    : "text-amber-soft"
                }`}
              >
                {garages.find((g) => g.garage_id === garageId)?.network
                  ? "✓ Cashless — the garage bills us directly."
                  : "You pay first and we reimburse the approved amount."}
              </p>
            )}
          </div>

          <div>
            <p className="text-sm font-medium">Documents you have with you</p>
            <p className="text-sm text-ink-500">
              Tick what you can get hold of — we'll chase the rest with you.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {docList[claimType].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDoc(d)}
                  className={`rounded-full border px-4 py-2 text-sm transition ${
                    docs.includes(d)
                      ? "border-leaf-500 bg-leaf-500/10 text-leaf-500"
                      : "border-cream-200 bg-white hover:border-peach-300"
                  }`}
                >
                  {docs.includes(d) ? "✓" : "○"} {docLabels[d]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Repair estimate</p>
              {lines.length === 0 && (
                <button
                  type="button"
                  onClick={addLine}
                  className="text-sm font-medium text-peach-600"
                >
                  + Add a line
                </button>
              )}
            </div>
            {lines.length === 0 ? (
              <p className="mt-1.5 text-sm text-ink-500">
                Don't have the garage estimate yet? Add rough lines now, or leave this and the
                garage can add them later.
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {lines.map((l, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <input
                      value={l.item}
                      onChange={(e) => updateLine(i, "item", e.target.value)}
                      placeholder="Item, e.g. Rear bumper"
                      className="flex-1 min-w-0 rounded-xl border border-cream-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-peach-500"
                    />
                    <select
                      value={l.part_type}
                      onChange={(e) => updateLine(i, "part_type", e.target.value)}
                      className="rounded-xl border border-cream-200 bg-white px-2 py-2.5 text-sm outline-none focus:border-peach-500"
                    >
                      {PART_TYPES.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      value={l.amount}
                      onChange={(e) => updateLine(i, "amount", e.target.value)}
                      placeholder="₹"
                      className="w-24 rounded-xl border border-cream-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-peach-500"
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
                <div className="flex justify-between items-center pt-1">
                  <button
                    type="button"
                    onClick={addLine}
                    className="text-sm font-medium text-peach-600"
                  >
                    + Add another line
                  </button>
                  <p className="text-sm text-ink-700">
                    Total: <span className="font-semibold">₹{estimateTotal.toLocaleString("en-IN")}</span>
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => setStep(1)}
              className="rounded-2xl border border-cream-200 bg-white px-6 py-3.5 font-medium"
            >
              Back
            </button>
            <button
              onClick={() => {
                if (!garageId) return setError("Please pick a garage to continue.");
                setError("");
                setStep(3);
              }}
              className="flex-1 rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3.5"
            >
              Continue
            </button>
          </div>
        </div>
      )}

      {/* STEP 4 — review */}
      {step === 3 && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold">One last look</h1>
            <p className="mt-1 text-sm text-ink-700">
              Check the details, then file it. You can always track and update later.
            </p>
          </div>

          <div className="rounded-2xl bg-white border border-cream-200 divide-y divide-cream-200">
            {[
              ["Policy", `${policyNo} · ${policy?.vehicle?.make_model} (${regNo})`],
              ["What happened", CLAIM_TYPES.find((t) => t.id === claimType)?.label],
              ["Incident date", incidentDate],
              ["Cause", cause === "Something else" ? `Other — ${causeOther}` : cause],
              ["Garage", garages.find((g) => g.garage_id === garageId)?.name],
              [
                "Documents provided",
                docs.length ? docs.map((d) => docLabels[d]).join(", ") : "None yet",
              ],
              [
                "Repair estimate",
                lines.length
                  ? `${lines.length} line${lines.length > 1 ? "s" : ""} · ₹${estimateTotal.toLocaleString("en-IN")}`
                  : "Not added yet",
              ],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-5 py-3 text-sm">
                <span className="text-ink-500 shrink-0">{k}</span>
                <span className="text-right font-medium">{v}</span>
              </div>
            ))}
          </div>

          <div className="flex gap-3">
            <button
              onClick={() => setStep(2)}
              className="rounded-2xl border border-cream-200 bg-white px-6 py-3.5 font-medium"
            >
              Back
            </button>
            <button
              onClick={submit}
              disabled={submitting}
              className="flex-1 rounded-2xl bg-peach-500 hover:bg-peach-600 transition text-white font-semibold py-3.5 disabled:opacity-60"
            >
              {submitting ? "Filing…" : "File my claim"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
