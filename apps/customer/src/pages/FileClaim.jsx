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

const STEPS = ["Policy", "What happened", "Garage & docs", "Review"];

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

// The surveyor prepares the repair estimate during inspection — never the customer's job.
function DocLine({ doc }) {
  if (doc === "REPAIR_ESTIMATE") {
    return (
      <li className="text-ink-700">
        ✿ Repair estimate —{" "}
        <span className="text-ink-500">the surveyor will prepare this during inspection; nothing for you to do</span>
      </li>
    );
  }
  return <li>📎 {DOC_LABELS[doc] || doc}</li>;
}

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

  // step 3 — garage, docs, photos (no estimate: the surveyor assesses)
  const [garages, setGarages] = useState([]);
  const [garageId, setGarageId] = useState("");
  const [docInputs, setDocInputs] = useState({});
  const [photos, setPhotos] = useState([]);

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
    // Document upload cards: prefilled with what we know from the policy.
    const init = {};
    for (const d of DOC_LIST[claimType] || []) {
      if (d === "REPAIR_ESTIMATE" || d === "PHOTOS") continue; // surveyor prepares / photo section covers
      if (d === "RC")
        init[d] = { file: null, fields: { reg_no: policy?.vehicle?.reg_no || "", owner_name: policy?.holder_first_name || "" } };
      else if (d === "DRIVING_LICENCE")
        init[d] = { file: null, fields: { licence_no: "", holder_name: policy?.holder_first_name || "", expiry_date: "" } };
      else if (d === "FIR") init[d] = { file: null, fields: { fir_no: "" } };
      else if (d === "BOTH_KEYS") init[d] = { file: null, fields: { confirmed: false } };
    }
    setDocInputs(init);
    setStep(2);
  }

  function updateDocInput(doc, patch) {
    setDocInputs((prev) => ({ ...prev, [doc]: { ...prev[doc], ...patch } }));
  }

  function updateDocField(doc, field, value) {
    setDocInputs((prev) => ({
      ...prev,
      [doc]: { ...prev[doc], fields: { ...prev[doc].fields, [field]: value } },
    }));
  }

  function docReady(doc) {
    const input = docInputs[doc];
    if (!input) return false;
    if (doc === "DRIVING_LICENCE")
      return Boolean(input.fields.licence_no?.trim() && input.fields.expiry_date);
    if (doc === "FIR") return Boolean(input.fields.fir_no?.trim());
    if (doc === "BOTH_KEYS") return Boolean(input.fields.confirmed);
    if (doc === "RC") return Boolean(input.fields.reg_no?.trim());
    return Boolean(input.file);
  }

  function onPhotosPicked(e) {
    setPhotos(Array.from(e.target.files || []).slice(0, 6));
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

  async function fileToBase64(file) {
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve({ name: file.name, data_base64: r.result });
      r.readAsDataURL(file);
    });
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
        documents_submitted: [],
        estimate: [],
      });
      await uploadPhotos(d.claim_id);

      // upload the documents with their key fields — the backend validates each one
      const documents = [];
      for (const [doc, input] of Object.entries(docInputs)) {
        if (!docReady(doc)) continue;
        const f = input.file ? await fileToBase64(input.file) : { name: "", data_base64: "" };
        documents.push({ doc_type: doc, name: f.name, data_base64: f.data_base64, fields: input.fields });
      }
      let claim = null;
      if (documents.length) {
        claim = await api.uploadDocuments(d.claim_id, documents);
      } else {
        claim = await api.getClaim(d.claim_id);
      }
      setResult(claim);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const TERMINAL = ["APPROVED", "SETTLED", "REJECTED", "AUTO_CLOSED"];

  // ---------- submitted success screen ----------
  if (result) {
    const rejectedDocs = (result.doc_uploads || []).filter((d) => d.status === "rejected");
    const warningDocs = (result.doc_uploads || []).filter((d) => d.status === "warning");
    return (
      <div className="max-w-xl mx-auto px-5 py-16 text-center">
        <div
          className={`w-16 h-16 mx-auto rounded-full grid place-items-center text-3xl ${
            rejectedDocs.length ? "bg-red-500/10" : "bg-leaf-500/10"
          }`}
        >
          {rejectedDocs.length ? "⚠️" : "✅"}
        </div>
        <h1 className="mt-5 text-2xl font-bold">
          {rejectedDocs.length ? "There's a problem with a document" : "We've got your claim"}
        </h1>
        <p className="mt-2 text-ink-700">
          Claim <span className="font-semibold">{result.claim_id}</span> is filed.
          {uploading && " Finishing your photo upload…"}
        </p>

        <div className="mt-8 rounded-2xl bg-white border border-cream-200 p-6 text-left space-y-4">
          {result.estimated_payable_inr != null && result.estimated_payable_inr > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">Estimated payout</p>
              <p className="text-2xl font-bold text-leaf-500">{inr(result.estimated_payable_inr)}</p>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">Status</p>
            <p className="font-semibold">
              {result.status_info?.label || result.status.replaceAll("_", " ").toLowerCase()}
            </p>
            {result.status_info?.next && (
              <p className="mt-1 text-sm text-ink-700">{result.status_info.next}</p>
            )}
          </div>
          {rejectedDocs.length > 0 && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-4">
              <p className="text-sm font-medium text-red-700">Document problems</p>
              <ul className="mt-1.5 space-y-1.5 text-sm text-red-700">
                {rejectedDocs.map((d, i) => (
                  <li key={i}>
                    <span className="font-medium">{d.doc_type.replaceAll("_", " ")}</span> — {d.note}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {warningDocs.length > 0 && (
            <ul className="space-y-1.5 text-sm text-amber-soft">
              {warningDocs.map((d, i) => (
                <li key={i}>⚠ {d.note}</li>
              ))}
            </ul>
          )}
          {result.missing_documents.length > 0 && (
            <div>
              <p className="text-xs uppercase tracking-wide text-ink-500">Still needed from you</p>
              <ul className="mt-1 space-y-1 text-sm">
                {result.missing_documents.map((d) => (
                  <DocLine key={d} doc={d} />
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-wide text-ink-500">What happens next</p>
            <p className="text-sm text-ink-700">
              A surveyor will verify your documents, go through the photos and prepare the
              itemised assessment — <span className="font-medium">no estimate or paperwork needed from you</span>.
              Once they're done, you'll see the outcome and the payout on your timeline.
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
              <span className="font-normal text-ink-500">(optional — helps the surveyor)</span>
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

      {/* STEP 3 — garage, docs, photos */}
      {step === 2 && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold">Almost done</h1>
            <p className="mt-1 text-sm text-ink-700">
              Pick a garage and tell us what you have — the surveyor handles the assessment.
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
            <p className="text-sm font-medium">Upload your documents</p>
            <p className="text-sm text-ink-500">
              Snap a photo of each document and fill in its details — we verify them automatically.
            </p>
            <div className="mt-3 space-y-3">
              {(DOC_LIST[claimType] || [])
                .filter((d) => d !== "REPAIR_ESTIMATE" && d !== "PHOTOS")
                .map((doc) => {
                  const input = docInputs[doc] || { fields: {} };
                  const ready = docReady(doc);
                  return (
                    <div
                      key={doc}
                      className={`rounded-2xl border p-4 transition ${
                        ready ? "border-leaf-500/50 bg-leaf-500/5" : "border-cream-200 bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium">{DOC_LABELS[doc]}</p>
                        {ready && <span className="text-leaf-500 text-sm font-medium">✓ ready</span>}
                      </div>

                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => updateDocInput(doc, { file: e.target.files?.[0] || null })}
                        className="mt-2 text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-cream-100 file:px-3 file:py-2 file:font-medium file:text-peach-600"
                      />
                      {input.file && (
                        <p className="mt-0.5 text-xs text-ink-500">{input.file.name}</p>
                      )}

                      {doc === "RC" && (
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <input
                            value={input.fields.reg_no || ""}
                            onChange={(e) => updateDocField(doc, "reg_no", e.target.value.toUpperCase())}
                            placeholder="Registration no."
                            className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                          />
                          <input
                            value={input.fields.owner_name || ""}
                            onChange={(e) => updateDocField(doc, "owner_name", e.target.value)}
                            placeholder="Owner name"
                            className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                          />
                        </div>
                      )}
                      {doc === "DRIVING_LICENCE" && (
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <input
                            value={input.fields.licence_no || ""}
                            onChange={(e) => updateDocField(doc, "licence_no", e.target.value)}
                            placeholder="Licence number"
                            className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                          />
                          <label className="text-xs text-ink-500">
                            Expiry date
                            <input
                              type="date"
                              value={input.fields.expiry_date || ""}
                              onChange={(e) => updateDocField(doc, "expiry_date", e.target.value)}
                              className="mt-0.5 w-full rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                            />
                          </label>
                          <input
                            value={input.fields.holder_name || ""}
                            onChange={(e) => updateDocField(doc, "holder_name", e.target.value)}
                            placeholder="Name on licence"
                            className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                          />
                          <label className="text-xs text-ink-500">
                            Issue date
                            <input
                              type="date"
                              value={input.fields.issue_date || ""}
                              onChange={(e) => updateDocField(doc, "issue_date", e.target.value)}
                              className="mt-0.5 w-full rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                            />
                          </label>
                        </div>
                      )}
                      {doc === "FIR" && (
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <input
                            value={input.fields.fir_no || ""}
                            onChange={(e) => updateDocField(doc, "fir_no", e.target.value)}
                            placeholder="FIR number"
                            className="rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                          />
                          <label className="text-xs text-ink-500">
                            FIR date
                            <input
                              type="date"
                              value={input.fields.fir_date || ""}
                              onChange={(e) => updateDocField(doc, "fir_date", e.target.value)}
                              className="mt-0.5 w-full rounded-xl border border-cream-200 px-3 py-2 text-sm outline-none focus:border-peach-500"
                            />
                          </label>
                        </div>
                      )}
                      {doc === "BOTH_KEYS" && (
                        <button
                          type="button"
                          onClick={() => updateDocField(doc, "confirmed", !input.fields.confirmed)}
                          className={`mt-2 rounded-full border px-4 py-2 text-sm transition ${
                            input.fields.confirmed
                              ? "border-leaf-500 bg-leaf-500/10 text-leaf-500"
                              : "border-cream-200 hover:border-peach-300"
                          }`}
                        >
                          {input.fields.confirmed ? "✓" : "○"} I have both keys
                        </button>
                      )}
                      <p className="mt-2 text-[11px] text-ink-500">
                        {doc === "DRIVING_LICENCE"
                          ? "We check the licence was valid on the incident date — expired or issued-after means the claim can't be covered."
                          : "Details are auto-checked against your policy the moment you file."}
                      </p>
                    </div>
                  );
                })}
            </div>
          </div>

          <div>
            <p className="text-sm font-medium">Photos of the incident</p>
            <p className="text-sm text-ink-500">
              Optional, but they help the surveyor see the damage before arriving.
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
                "Documents uploaded",
                Object.entries(docInputs).filter(([d]) => docReady(d)).length
                  ? `${Object.entries(docInputs).filter(([d]) => docReady(d)).length} ready (auto-verified on filing)`
                  : "None yet",
              ],
              ["Photos", photos.length ? `${photos.length} attached` : "None"],
              ["Damage assessment", "A surveyor will inspect and itemise it — nothing for you to do"],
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
