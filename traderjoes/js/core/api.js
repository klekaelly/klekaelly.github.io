// Reading from the local JSON API (the dashboard's own server; nothing is fetched from Trader Joe's).

export async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(res.status === 404 ? "Not found." : `${path} failed (${res.status})`);
  return res.json();
}

// The one action: ask for a fresh set of insights. The custom header proves the request comes from this page.
export async function post(path, body) {
  const headers = { "X-Requested-With": "traderjoes-dashboard" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}
