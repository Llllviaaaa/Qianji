// Shared by the host half (`/usage` text) and the client half of this plugin.

export type UsageCurrency = "CNY" | "USD";

export function formatCurrencyAmount(costUsd: number, currency: UsageCurrency, usdToCnyRate: number): string {
  const symbol = currency === "CNY" ? "¥" : "$";
  const amount = currency === "CNY" ? costUsd * usdToCnyRate : costUsd;
  if (!Number.isFinite(amount) || amount <= 0) return `${symbol}0.00`;
  if (amount >= 10) return `${symbol}${amount.toFixed(1)}`;
  if (amount >= 0.1) return `${symbol}${amount.toFixed(2)}`;
  if (amount >= 0.001) return `${symbol}${amount.toFixed(3)}`;
  return `<${symbol}0.001`;
}
