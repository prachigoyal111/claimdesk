const BASE = "/api";

async function request(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || "Something went wrong. Please try again.");
  }
  return data;
}

export const api = {
  lookupPolicy: (policyNo, regNo) =>
    request(`/policies/lookup?policy_no=${encodeURIComponent(policyNo)}&reg_no=${encodeURIComponent(regNo)}`),
  garages: () => request("/garages"),
  fileClaim: (body) => request("/claims", { method: "POST", body: JSON.stringify(body) }),
  getClaim: (id) => request(`/claims/${encodeURIComponent(id)}`),
  myNotifications: () => request("/notifications"),
  estimatePreview: (body) => request("/estimate/preview", { method: "POST", body: JSON.stringify(body) }),
  suggestParts: (body) => request("/estimate/suggest", { method: "POST", body: JSON.stringify(body) }),
  parseGarageCopy: (body) => request("/estimate/parse-garage-copy", { method: "POST", body: JSON.stringify(body) }),
  uploadPhotos: (claimId, files) =>
    request(`/claims/${encodeURIComponent(claimId)}/photos`, { method: "POST", body: JSON.stringify({ files }) }),
  uploadDocuments: (claimId, documents) =>
    request(`/claims/${encodeURIComponent(claimId)}/documents`, { method: "POST", body: JSON.stringify({ documents }) }),
  chat: (claimId, message, fromRole) =>
    request(`/claims/${encodeURIComponent(claimId)}/chat`, {
      method: "POST",
      body: JSON.stringify({ message, from_role: fromRole }),
    }),
};
