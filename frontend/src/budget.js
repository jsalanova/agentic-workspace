// Shared quota utilization & soft budget guard helper across UsagePanel, ModeMenu, and App.

export const CLI_LABELS = {
  copilot: "Copilot CLI",
  agy: "Antigravity (agy)",
  claude: "Claude CLI",
};

export function providerUsagePct(usage, activeCopilotAccount = null) {
  const out = { copilot: null, agy: null, claude: null };
  if (!usage) return out;

  const accounts = usage.accounts || [];
  const acc = accounts.find((x) => x.account === activeCopilotAccount && x.quota)
    || accounts.find((x) => x.quota);
  if (acc?.quota?.limit > 0) {
    out.copilot = Math.min(100, Math.round((acc.quota.used / acc.quota.limit) * 100));
  }

  const agyGroups = usage.cli_quotas?.agy?.payload?.groups || [];
  const buckets = agyGroups.flatMap((g) => g.buckets || []).filter((b) => b.remaining_fraction != null);
  if (buckets.length) {
    out.agy = Math.max(0, Math.min(100, Math.max(...buckets.map((b) => Math.round((1 - b.remaining_fraction) * 100)))));
  }
  return out;
}

export function budgetAlert(cli, pctByCli, threshold = 80, installedClis = null) {
  const pct = pctByCli?.[cli];
  if (pct == null || pct < threshold) return null;
  const candidates = ["agy", "copilot", "claude"]
    .filter((c) => c !== cli)
    .filter((c) => !installedClis || installedClis[c] !== false)
    .filter((c) => pctByCli?.[c] == null || pctByCli[c] < threshold)
    .sort((a, b) => (pctByCli?.[a] ?? 50) - (pctByCli?.[b] ?? 50));
  return {
    cli,
    pct,
    threshold,
    recommended: candidates[0] || null,
  };
}
