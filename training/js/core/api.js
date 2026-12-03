// Reading from the local JSON API, and the one action that contacts Garmin (start a sync).

export async function api(path, params = {}) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const qs = new URLSearchParams(clean).toString();
  const res = await fetch(path + (qs ? `?${qs}` : ""));
  if (!res.ok) throw new Error(res.status === 404 ? "Not found." : `${path} failed (${res.status})`);
  return res.json();
}

export async function post(path, body) {
  const headers = { "X-Requested-With": "training-dashboard" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}
