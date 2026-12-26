// Owner auth lives in an HttpOnly cookie set by /api/chat. Scripts never see the token.
// A leftover localStorage token from the previous design is sent once as Bearer so the
// worker can upgrade it to the cookie, then the script-readable copy is removed.
const LEGACY = "srd-mira-owner";

export function ownerFetchHeaders() {
  const headers = { "content-type": "application/json" };
  try {
    const legacy = localStorage.getItem(LEGACY);
    if (legacy) headers.authorization = "Bearer " + legacy;
  } catch { /* storage unavailable */ }
  return headers;
}

export function clearLegacyOwner() {
  try { localStorage.removeItem(LEGACY); } catch { /* ignore */ }
}
