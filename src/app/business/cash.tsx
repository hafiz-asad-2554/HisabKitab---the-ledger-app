import React from 'react';
import { BusinessLedgerEditor } from './[partyId]';

/**
 * Explicit cash-transactions route.
 *
 * Previously /business/cash only worked because Expo Router matched it
 * against the dynamic [partyId] route and [partyId].tsx special-cased
 * partyId === 'cash' – which is why the audit flagged it as a "missing
 * route" and why typed routes needed an `as Href` cast to suppress the
 * check. This file makes the route explicit (static routes take
 * precedence over dynamic ones in Expo Router) while rendering the
 * exact same cash ledger editor, so behaviour does not change.
 */
export default function CashTransactionsScreen() {
  return <BusinessLedgerEditor />;
}
