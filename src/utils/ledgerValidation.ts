/** Validate calendar dates without accepting JavaScript's rollover (e.g. February 30). */
export function isLedgerDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return false;
  const day = value.slice(0, 10);
  const parsedDay = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(parsedDay.getTime()) && parsedDay.toISOString().slice(0, 10) === day &&
    Number.isFinite(Date.parse(value));
}

export function isLedgerDateInput(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isLedgerDate(value);
}
