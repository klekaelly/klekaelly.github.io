// Reading from the local JSON API.

import { state } from "./state.js";

export async function api(path, params = {}) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const qs = new URLSearchParams(clean).toString();
  const res = await fetch(path + (qs ? `?${qs}` : ""));
  if (!res.ok) throw new Error(`${path} failed (${res.status})`);
  return res.json();
}

export async function ensureMeta() {
  if (!state.meta) state.meta = await api("/api/meta");
  return state.meta;
}
