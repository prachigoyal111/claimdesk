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
};
