/**
 * Money is stored as a JS number, so every amount that enters a store is
 * rounded to 2 decimal places (paisa) at the boundary. Without this,
 * 0.1 + 0.2 style float error accumulates in running balances and a
 * ledger can show e.g. 100.00000000001 instead of 100.00.
 *
 * Display code should still use toFixed(2); this helper is about what is
 * *stored*, so sums of stored values stay exact to the paisa.
 */
export const roundMoney = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  // Avoid storing -0, which compares equal to 0 but prints as "-0.00".
  return rounded === 0 ? 0 : rounded;
};

/** Sum already-rounded amounts and round the result, so a long running balance cannot drift. */
export const sumMoney = (values: number[]): number => roundMoney(values.reduce((a, b) => a + b, 0));
