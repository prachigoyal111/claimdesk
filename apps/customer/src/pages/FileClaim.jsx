import { useEffect, useRef, useState } from "react";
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

const CAUSE_TO_CODE = {
  "Collision with another vehicle": "collision",
  "Hit a stationary object": "collision",
  Fire: "fire",
  "Flood or storm": "flood",
  "Broken glass": "glass",
  Theft: "theft",
  "Mechanical / electrical breakdown": "mechanical_breakdown",
  "Something else": "other",
};

const PART_TYPES = [
  { id: "metal", label: "Metal part" },
  { id: "plastic", label: "Plastic / rubber" },
  { id: "fibreglass", label: "Fibreglass" },
  { id: "glass", label: "Glass" },
  { id: "paint", label: "Paint" },
  { id: "labour", label: "Labour" },
];

const STEPS = ["Policy", "What happened", "Garage & estimate", "Review"];

const DOC_LIST = {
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

const inr = (n) => `₹${(n || 0).toLocaleString("en-IN")}`;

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

  // step 3 — garage, docs, estimate, photos
  const [garages, setGarages] = useState([]);
  const [garageId, setGarageId] = useState("");
  const [docs, setDocs] = useState([]);
  const [lines, setLines] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [photos, setPhotos] = useState([]);

  // live payout preview
  const [preview, setPreview] = useState(null);
  const previewTimer = useRef(null);

  // step 4 — submit
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (urlPolicy && urlReg && !policy) {
      api
        .lookupPolicy(urlPolicy, urlReg)
        .then((d) => setPolicy(d.policy))
        .catch((e) => setError(e.message));
    }
  }, []); // eslint-disable-line

  const estimateTotal = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  // ---- live depreciated payout (debounced) ----
  useEffect(() => {
    if (step < 2 || !policy || !claimType || !incidentDate) return;
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      api
        .estimatePreview({
          policy_no: policy.policy_no,
          claim_type: claimType,
          incident_date: incidentDate,
          garage_id: garageId,
          estimate: lines.map((l) => ({
            item: l.item,
            part_type: l.part_type,
            amount_inr: Number(l.amount) || 0,
          })),
          declarations: {
            cause:
              cause === "Something else"
                ? "other"
                : CAUSE_TO_CODE[cause] || "collision",
          },
          documents_submitted: docs,
        })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 350);
  }, [step, policy, claimType, incidentDate, garageId, lines, cause, docs]);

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
    setDocs(DOC_LIST[claimType] || []);
    if (description.trim() || causeOther.trim()) {
      api
        .suggestParts({ description: `${description} ${causeOther}`, claim_type: claimType })
        .then((d) => setSuggestions(d.suggestions || []))
        .catch(() => setSuggestions([]));
    }
    setStep(2);
  }

  function addLine(line = { item: "", part_type: "metal", amount: "" }) {
    setLines((ls) => [...ls, { item: line.item || "", part_type: line.part_type || "metal", amount: line.amount_inr ?? line.amount ?? "" }]);
  }

  function updateLine(i, field, value) {
    const next = [...lines];
    next[i] = { ...next[i], [field]: value };
    setLines(next);
  }

  function toggleDoc(doc) {
    setDocs(docs.includes(doc) ? docs.filter((d) => d !== doc) : [...docs, doc]);
  }

  function addSuggestion(s) {
    if (lines.some((l) => l.item === s.item)) return;
    addLine(s);
    setSuggestions(suggestions.filter((x) => x.item !== s.item));
  }

  async function parseGarageCopy() {
    setError("");
    try {
      const d = await api.parseGarageCopy({ text: pasteText });
      setLines(d.lines.map((l) => ({ item: l.item, part_type: l.part_type, amount: l.amount_inr })));
      setPasteOpen(false);
      setPasteText("");
    } catch (e) {
      setError(e.message);
    }
  }

  function onGarageFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(txt|csv|tsv)$/i.test(file.name)) {
      setError("Garage copies work best as .csv or .txt — or paste the lines below.");
      return;
    }
    file.text().then((t) => {
      setPasteText(t);
      setPasteOpen(true);
    });
  }

  function onPhotosPicked(e) {
    const picked = Array.from(e.target.files || []).slice(0, 6);
    setPhotos(picked);
  }

  async function uploadPhotos(claimId) {
    if (!photos.length) return;
    setUploading(true);
    try {
      const files = await Promise.all(
        photos.map(
          (p) =>
            new Promise((resolve) => {
              const r = new FileReader();
              r.onload = () => resolve({ name: p.name, data_base64: r.result });
              r.readAsDataURL(p);
            })
        )
      );
      await api.uploadPhotos(claimId, files);
    } catch {
      /* photos are additive; don't block the success screen */
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const d = await api.fileClaim({
        policy_no: policyNo.trim().toUpperCase(),
        claim_type: claimType,
        incident_date: incidentDate,
        description: description.trim() || (cause === "Something else" ? causeOther.trim() : ""),
        garage_id: garageId,
        declarations: {
          cause: cause === "Something else" ? "other" : CAUSE_TO_CODE[cause] || "collision",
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
      });
      await uploadPhotos(d.claim_id);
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
          Claim <span className="font-semibold">{result.claim_id}</span> is filed.
          {uploading && " Finishing your photo upload…"}
        </p>

        <div className="mt-8 rounded-2xl bg-white border border-cream-200 p-6 text-left space-y-4">
          {result.estimated_payable_inr != null && result.estimated_payable_inr > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">Estimated payout</p>
              <p className="text-2xl font-bold text-leaf-500">{inr(result.estimated_payable_inr)}</p>
              <p className="text-xs text-ink-500 mt-1">
                Final amount is confirmed after review — you'll see every update on the timeline.
              </p>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">Status</p>
            <p className="font-semibold">{result.status.replaceAll("_", " ").toLowerCase()}</p>
          </div>
          {result.missing_documents.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">Still needed from you</p>
              <ul className="mt-1 space-y-1 text-sm">
                {result.missing_documents.map((d) => (
                  <li key={d}>📎 {DOC_LABELS[d] || d}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">What happens next</p>
            <p className="text-sm text-ink-700">
              Our team takes it from here — every step lands on your timeline, and we'll tell
              you the moment anything is needed.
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
            <p className="mt-1 text-sm text-ink-700">Both are on your policy card or the ACKO app.</p>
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
              What exactly got damaged?{" "}
              <span className="font-normal text-ink-500">(optional — we can suggest the parts)</span>
            </span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Reversed into a pole in the parking lot; rear bumper cracked and paint scraped."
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

      {/* STEP 3 — garage, docs, estimate + live payout */}
      {step === 2 && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold">Where will it be repaired?</h1>
            <p className="mt-1 text-sm text-ink-700">
              Network garages mean cashless — you don't pay upfront.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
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
            <label className="block sm:self-end">
              <span className="text-sm font-medium sm:invisible">.</span>
              <input
                type="file"
                accept=".csv,.txt,.tsv"
                onChange={onGarageFile}
                className="mt-1.5 w-full text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-cream-100 file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-peach-600"
              />
            </label>
          </div>
          {garageId && (
            <p
              className={`text-sm ${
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

          <div>
            <p className="text-sm font-medium">Documents you have with you</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {DOC_LIST[claimType].map((d) => (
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
                  {docs.includes(d) ? "✓" : "○"} {DOC_LABELS[d]}
                </button>
              ))}
            </div>
          </div>

          {/* photos */}
          <div>
            <p className="text-sm font-medium">Photos of the incident</p>
            <p className="text-sm text-ink-500">
              Optional, but they help the reviewer see what happened — faster decision.
            </p>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={onPhotosPicked}
              className="mt-2 text-sm file:mr-3 file:rounded-xl file:border-0 file:bg-cream-100 file:px-4 file:py-2.5 file:text-sm file:font-medium file:text-peach-600"
            />
            {photos.length > 0 && (
              <p className="mt-1.5 text-sm text-leaf-500">
                {photos.length} photo{photos.length > 1 ? "s" : ""} ready to attach
              </p>
            )}
          </div>

          {/* suggestions from description */}
          {suggestions.length > 0 && (
            <div className="rounded-2xl bg-cream-100 border border-cream-200 p-4">
              <p className="text-sm font-medium">
                From what you described, these lines are typical:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s.item}
                    type="button"
                    onClick={() => addSuggestion(s)}
                    className="rounded-full border border-peach-300 bg-white px-4 py-2 text-sm hover:border-peach-500 transition"
                  >
                    + {s.item} · {inr(s.amount_inr)}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-500">
                Tap to add — amounts are typical figures you can edit.
              </p>
            </div>
          )}

          {/* estimate + live payout */}
          <div>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Repair estimate</p>
              <button type="button" onClick={() => setPasteOpen(!pasteOpen)} className="text-sm font-medium text-peach-600">
                {pasteOpen ? "Hide paste box" : "Paste itemised copy"}
              </button>
            </div>
            {pasteOpen && (
              <div className="mt-2 rounded-2xl border border-cream-200 bg-white p-4">
                <textarea
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  rows={4}
                  placeholder={"Rear bumper, plastic, 7000\nPaint, 3000\nLabour, 2000"}
                  className="w-full rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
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
            {lines.length === 0 ? (
              <div className="mt-2">
                <button type="button" onClick={() => addLine()} className="text-sm font-medium text-peach-600">
                  + Add a line
                </button>
                <p className="mt-1 text-sm text-ink-500">
                  No estimate from the garage yet? Add rough lines or upload their itemised copy —
                  we'll show what each part pays after depreciation.
                </p>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                {lines.map((l, i) => {
                  const p = preview?.lines?.[i];
                  return (
                    <div key={i} className="space-y-1">
                      <div className="flex gap-2 items-center">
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
                          {PART_TYPES.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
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
                      {p && p.depreciation_pct > 0 && (
                        <p className="text-xs text-ink-500 pl-1">
                          {p.part_type} {p.car_age_info || ""}→ {p.depreciation_pct}% depreciation:{" "}
                          <span className="text-ink-700 font-medium">
                            {inr(p.amount_inr)} → {inr(p.depreciated_inr)}
                          </span>
                        </p>
                      )}
                    </div>
                  );
                })}
                <div className="flex justify-between items-center pt-1">
                  <button type="button" onClick={() => addLine()} className="text-sm font-medium text-peach-600">
                    + Add another line
                  </button>
                  <p className="text-sm text-ink-700">
                    Total: <span className="font-semibold">{inr(estimateTotal)}</span>
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* live payout panel */}
          {preview && (
            <div className="rounded-2xl bg-white border-2 border-peach-300 p-5">
              <div className="flex items-baseline justify-between">
                <p className="text-sm font-medium">What you'll likely get</p>
                <p className="text-2xl font-bold text-leaf-500">
                  {inr(preview.estimated_payable_inr)}
                </p>
              </div>
              <div className="mt-3 space-y-1.5 text-sm text-ink-700">
                <div className="flex justify-between">
                  <span>Estimate total</span>
                  <span>{inr(preview.gross_estimate_inr)}</span>
                </div>
                {!preview.zero_dep_applies && preview.depreciated_subtotal_inr < preview.gross_estimate_inr && (
                  <div className="flex justify-between text-ink-500">
                    <span>− depreciation</span>
                    <span>−{inr(preview.gross_estimate_inr - preview.depreciated_subtotal_inr)}</span>
                  </div>
                )}
                {preview.zero_dep_applies && (
                  <div className="flex justify-between text-leaf-500">
                    <span>Zero-dep add-on ✓</span>
                    <span>no depreciation</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>− deductible</span>
                  <span>−{inr(preview.deductible_inr)}</span>
                </div>
              </div>
              {preview.notes.length > 0 && (
                <ul className="mt-3 pt-3 border-t border-cream-200 space-y-1.5">
                  {preview.notes.map((n, i) => (
                    <li key={i} className="text-xs text-ink-700 flex gap-1.5">
                      <span>ℹ</span>
                      <span>{n}</span>
                    </li>
                  ))}
                </ul>
              )}
              {preview.integrity_flags.length > 0 && (
                <p className="mt-3 text-xs text-amber-soft">
                  Our estimate checker flagged something unusual — a reviewer will take a closer look.
                </p>
              )}
              <p className="mt-3 text-[11px] text-ink-500">
                Estimate only — the final amount is confirmed after review.
              </p>
            </div>
          )}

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

          {preview && (
            <div className="rounded-2xl bg-white border border-cream-200 p-5 flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">Estimated payout</p>
                <p className="text-xs text-ink-500">After depreciation & deductible</p>
              </div>
              <p className="text-2xl font-bold text-leaf-500">{inr(preview.estimated_payable_inr)}</p>
            </div>
          )}

          <div className="rounded-2xl bg-white border border-cream-200 divide-y divide-cream-200">
            {[
              ["Policy", `${policyNo} · ${policy?.vehicle?.make_model} (${regNo})`],
              ["What happened", CLAIM_TYPES.find((t) => t.id === claimType)?.label],
              ["Incident date", incidentDate],
              ["Cause", cause === "Something else" ? `Other — ${causeOther}` : cause],
              ["Garage", garages.find((g) => g.garage_id === garageId)?.name],
              ["Documents provided", docs.length ? docs.map((d) => DOC_LABELS[d]).join(", ") : "None yet"],
              ["Photos", photos.length ? `${photos.length} attached` : "None"],
              [
                "Repair estimate",
                lines.length ? `${lines.length} line${lines.length > 1 ? "s" : ""} · ${inr(estimateTotal)}` : "Not added yet",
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
