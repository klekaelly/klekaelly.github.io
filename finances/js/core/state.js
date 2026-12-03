// Shared, mutable UI state for the whole dashboard.

export const state = {
  status: null,
  meta: null,
  settings: { display: "money", hourly_rate: 31.5, take_home_pct: 100, hours_per_week: 40 },
  alerts: null,
  alertsTab: "active",
  overviewMonths: 3,
  suggestionsOffset: 0,
  sorts: {},
  networthMonths: 24,
  networthMode: "growth",  // or "total"
  autoSyncTried: false,
  topCategoryId: null,
  trends: { months: 12, level: "category", perRow: false, filter: "", group: null },
  category: { id: null, months: 12 },
  planner: { lookback: 6, basis: "average", round: true },
};
