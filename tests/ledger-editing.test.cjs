const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the real stores and Zustand persistence without a native runtime.
// Only AsyncStorage and the native UUID adapter are replaced; no app data is read/written.
function loadStores(saved = new Map()) {
  const cache = new Map();
  const storage = {
    getItem: async key => saved.get(key) ?? null,
    setItem: async (key, value) => { saved.set(key, value); },
    removeItem: async key => { saved.delete(key); },
  };
  function load(relativePath) {
    const filename = path.resolve(__dirname, '..', relativePath);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const code = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
      fileName: filename,
    }).outputText;
    const localRequire = name => {
      if (name === '@react-native-async-storage/async-storage') return storage;
      if (name === 'react-native-uuid') return { v4: randomUUID };
      if (name.startsWith('.')) return load(path.resolve(path.dirname(filename), `${name}.ts`));
      return require(name);
    };
    vm.runInThisContext(`(function(require, module, exports) { ${code}\n})`, { filename })(localRequire, module, module.exports);
    return module.exports;
  }
  return {
    business: load('src/store/businessStore.ts').useBusinessStore,
    capital: load('src/store/capitalStore.ts').useCapitalStore,
    dates: load('src/utils/ledgerValidation.ts'),
    saved,
  };
}

async function ready(stores) {
  await stores.business.persist.rehydrate();
  await stores.capital.persist.rehydrate();
}

function addParty(store, name = 'Shop') {
  store.getState().addParty(name, '123', 'customer', 'Keep these notes');
  return store.getState().parties.at(-1);
}

function addExpense(store, poolId) {
  store.getState().addCapitalExpense(poolId, 'Bricks', 2, 100, 'Vendor', 'cash', 'Materials', '2025-01-10');
  return store.getState().capitalExpenses.at(-1);
}

test('Business edits replace all transaction fields, preserve identity and recompute only the owning balance', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.business;
  const first = addParty(store);
  const second = addParty(store, 'Other shop');
  store.getState().addBizTransaction(first.id, 'income', 100, 'Sales', 'Original', '2025-01-10');
  store.getState().addBizTransaction(second.id, 'expense', 20, 'Purchase', '', '2025-01-10');
  const before = store.getState().bizTransactions[0];
  store.getState().updateBizTransaction(before.id, {
    type: 'expense', amount: 250.75, category: ' Custom category ', description: ' Updated title ', transaction_date: '2025-02-28',
  });
  const after = store.getState().bizTransactions[0];
  assert.deepEqual({ ...after, updated_at: before.updated_at }, { ...before, type: 'expense', amount: 250.75, category: 'Custom category', description: 'Updated title', transaction_date: '2025-02-28' });
  assert.equal(store.getState().bizTransactions.length, 2);
  assert.equal(store.getState().parties[0].balance, -250.75); // customer expense: they owe more
  assert.equal(store.getState().parties[1].balance, -20);
  for (const [type, expected] of [['income', 250.75], ['credit', -250.75], ['debit', 250.75]]) {
    store.getState().updateBizTransaction(before.id, { type });
    assert.equal(store.getState().parties[0].balance, expected);
  }
});

test('Business ledger edits preserve transactions, identity and omitted notes; explicit blank notes clear them', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.business;
  const party = addParty(store);
  store.getState().addBizTransaction(party.id, 'income', 50, 'Sales', '', '2025-01-10');
  const transactions = store.getState().bizTransactions;
  store.getState().updateParty(party.id, { name: ' Renamed ', phone: ' 456 ', party_type: 'supplier' });
  assert.deepEqual({ ...store.getState().parties[0], updated_at: party.updated_at }, { ...party, name: 'Renamed', phone: '456', party_type: 'supplier', balance: -50 });
  assert.equal(store.getState().bizTransactions, transactions);
  store.getState().updateParty(party.id, { notes: '' });
  assert.equal(store.getState().parties[0].notes, undefined);
});

test('Unassigned Business cash entries can be edited without changing party balances', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.business;
  addParty(store);
  store.getState().addBizTransaction(null, 'credit', 10, 'Cash In', 'Cash', '2025-01-10');
  const before = store.getState().bizTransactions[0];
  store.getState().updateBizTransaction(before.id, { amount: 40, type: 'debit', category: 'Cash Out' });
  assert.equal(store.getState().bizTransactions[0].party_id, null);
  assert.equal(store.getState().bizTransactions[0].amount, 40);
  assert.equal(store.getState().bizTransactions[0].type, 'debit');
  assert.equal(store.getState().parties[0].balance, 0);
});

test('Capital expense edits recompute rounded totals and never move entries or change identity', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.capital;
  const poolId = store.getState().addCapitalPool('House', 1000, '', '2025-01-01');
  const before = addExpense(store, poolId);
  store.getState().updateCapitalExpense(before.id, {
    item_name: ' Cement ', quantity: 3, unit_price: 12.345, total_cost: 999,
    vendor_name: ' New vendor ', payment_method: 'bank', category: ' Custom ', expense_date: '2025-02-28',
    id: 'wrong', pool_id: 'wrong', created_at: 'wrong',
  });
  const after = store.getState().capitalExpenses[0];
  // 12.345 is rounded to 12.35 at the store boundary, so total is 3 x 12.35 = 37.05
  assert.deepEqual({ ...after, updated_at: before.updated_at }, { ...before, item_name: 'Cement', quantity: 3, unit_price: 12.35, total_cost: 37.05,
    vendor_name: 'New vendor', payment_method: 'bank', category: 'Custom', expense_date: '2025-02-28' });
  assert.equal(store.getState().capitalExpenses.length, 1);
  assert.equal(store.getState().capitalPools[0].total_budget - after.total_cost, 962.95); // 1000 - 37.05
  store.getState().updateCapitalExpense(before.id, { unit_price: 0, payment_method: 'credit' });
  assert.equal(store.getState().capitalExpenses[0].total_cost, 0);
});

test('Capital ledger edits preserve linked expenses and creation date', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.capital;
  const id = store.getState().addCapitalPool('House', 1000, '', '2025-01-01');
  addExpense(store, id);
  const before = store.getState().capitalPools[0];
  const expenses = store.getState().capitalExpenses;
  store.getState().updateCapitalPool(id, { title: ' Renovation ', total_budget: 1500, description: ' Notes ', start_date: '2024-02-29' });
  assert.deepEqual({ ...store.getState().capitalPools[0], updated_at: before.updated_at }, { ...before, title: 'Renovation', total_budget: 1500, description: 'Notes', start_date: '2024-02-29' });
  assert.equal(store.getState().capitalExpenses, expenses);
});

test('Invalid edits and missing IDs cannot alter stored financial data', async () => {
  const stores = loadStores();
  await ready(stores);
  const biz = stores.business;
  const cap = stores.capital;
  const party = addParty(biz);
  biz.getState().addBizTransaction(party.id, 'income', 100, 'Sales', '', '2025-01-10');
  const tx = biz.getState().bizTransactions[0];
  const id = cap.getState().addCapitalPool('House', 1000, '', '2025-01-01');
  const expense = addExpense(cap, id);
  const pool = cap.getState().capitalPools[0];
  for (const patch of [{ amount: 0 }, { amount: -1 }, { amount: Infinity }, { amount: NaN }, { category: ' ' }, { type: 'invalid' }, { transaction_date: '2025-02-30' }]) {
    biz.getState().updateBizTransaction(tx.id, patch);
    assert.deepEqual(biz.getState().bizTransactions[0], tx);
  }
  for (const patch of [{ quantity: 0 }, { unit_price: -1 }, { quantity: 1e308, unit_price: 1e308 }, { category: ' ' }, { payment_method: 'invalid' }, { expense_date: '2025-02-30' }]) {
    cap.getState().updateCapitalExpense(expense.id, patch);
    assert.deepEqual(cap.getState().capitalExpenses[0], expense);
  }
  for (const patch of [{ title: ' ' }, { total_budget: -1 }, { start_date: '2025-02-29' }]) {
    cap.getState().updateCapitalPool(id, patch);
    assert.deepEqual(cap.getState().capitalPools[0], pool);
  }
  biz.getState().updateParty(party.id, { name: ' ' });
  biz.getState().updateParty(party.id, { party_type: 'invalid' });
  assert.equal(biz.getState().parties[0].name, party.name);
  assert.equal(biz.getState().parties[0].party_type, party.party_type);
  biz.getState().updateBizTransaction('missing', { amount: 500 });
  cap.getState().updateCapitalExpense('missing', { quantity: 10 });
  assert.equal(biz.getState().bizTransactions.length, 1);
  assert.equal(cap.getState().capitalExpenses.length, 1);
});

test('Edits persist through JSON storage and fresh store hydration', async () => {
  const stores = loadStores();
  await ready(stores);
  const party = addParty(stores.business);
  stores.business.getState().addBizTransaction(party.id, 'income', 100, 'Sales', '', '2025-01-10');
  stores.business.getState().updateParty(party.id, { name: 'Saved name', party_type: 'supplier' });
  stores.business.getState().updateBizTransaction(stores.business.getState().bizTransactions[0].id, { type: 'expense', amount: 25 });
  const id = stores.capital.getState().addCapitalPool('House', 1000, '', '2025-01-01');
  const expense = addExpense(stores.capital, id);
  stores.capital.getState().updateCapitalPool(id, { title: 'Saved project', total_budget: 2000, start_date: '2024-02-29' });
  stores.capital.getState().updateCapitalExpense(expense.id, { quantity: 3, unit_price: 150 });
  const restored = loadStores(stores.saved);
  await ready(restored);
  assert.deepEqual(restored.business.getState().parties, stores.business.getState().parties);
  assert.deepEqual(restored.business.getState().bizTransactions, stores.business.getState().bizTransactions);
  assert.deepEqual(restored.capital.getState().capitalPools, stores.capital.getState().capitalPools);
  assert.deepEqual(restored.capital.getState().capitalExpenses, stores.capital.getState().capitalExpenses);
});

test('Date validation rejects rollover and accepts leap days and existing ISO timestamps', () => {
  const { dates } = loadStores();
  for (const invalid of ['2025-02-29', '2025-02-30', '2025-13-01', '2025-04-31', '', 'not a date']) {
    assert.equal(dates.isLedgerDateInput(invalid), false, invalid);
  }
  assert.equal(dates.isLedgerDateInput('2024-02-29'), true);
  assert.equal(dates.isLedgerDate('2025-01-10T12:30:00.000Z'), true);
  assert.equal(dates.isLedgerDateInput('2025-01-10T12:30:00.000Z'), false);
});

test('Business balance truth table: customer and supplier signs are opposite', async () => {
  const stores = loadStores();
  await ready(stores);
  const store = stores.business;
  store.getState().addParty('Customer A', '', 'customer');
  store.getState().addParty('Supplier B', '', 'supplier');
  const [customer, supplier] = store.getState().parties;
  // Customer: credit (udhar given) -> they owe more (-), payment (debit/income) -> they owe less (+)
  store.getState().addBizTransaction(customer.id, 'credit', 1000, 'Udhar', '', '2025-01-10');
  assert.equal(store.getState().parties[0].balance, -1000);
  store.getState().addBizTransaction(customer.id, 'debit', 400, 'Wapsi', '', '2025-01-11');
  assert.equal(store.getState().parties[0].balance, -600);
  // Supplier: credit (udhar taken) -> we owe more (+), payment (expense/debit) -> we owe less
  store.getState().addBizTransaction(supplier.id, 'credit', 1000, 'Udhar', '', '2025-01-10');
  assert.equal(store.getState().parties[1].balance, 1000);
  store.getState().addBizTransaction(supplier.id, 'debit', 400, 'Payment', '', '2025-01-11');
  assert.equal(store.getState().parties[1].balance, 600);
  // Changing party type recomputes with the other sign convention.
  store.getState().updateParty(customer.id, { party_type: 'supplier' });
  assert.equal(store.getState().parties[0].balance, 600);
});

test('Business and capital deletes write tombstones for sync', async () => {
  const stores = loadStores();
  await ready(stores);
  const biz = stores.business;
  const party = addParty(biz);
  biz.getState().addBizTransaction(party.id, 'credit', 100, 'Udhar', '', '2025-01-10');
  const txId = biz.getState().bizTransactions[0].id;
  biz.getState().deleteBizTransaction(txId);
  assert.equal(biz.getState().businessTombstones.some(t => t.entity === 'BUSINESS_TRANSACTION' && t.id === txId), true);
  biz.getState().deleteParty(party.id);
  assert.equal(biz.getState().businessTombstones.some(t => t.entity === 'BUSINESS_PARTY' && t.id === party.id), true);
  const cap = stores.capital;
  const poolId = cap.getState().addCapitalPool('House', 1000, '', '2025-01-01');
  const expense = addExpense(cap, poolId);
  cap.getState().deleteCapitalExpense(expense.id);
  assert.equal(cap.getState().capitalTombstones.some(t => t.entity === 'CAPITAL_EXPENSE' && t.id === expense.id), true);
  cap.getState().deleteCapitalPool(poolId);
  assert.equal(cap.getState().capitalTombstones.some(t => t.entity === 'CAPITAL_POOL' && t.id === poolId), true);
});

test('Money is rounded to 2dp at the store boundary, so 0.1 + 0.2 never drifts', async () => {
  const stores = loadStores();
  await ready(stores);
  const biz = stores.business;
  const party = addParty(biz);
  biz.getState().addBizTransaction(party.id, 'credit', 0.1, 'Udhar', '', '2025-01-10');
  biz.getState().addBizTransaction(party.id, 'credit', 0.2, 'Udhar', '', '2025-01-11');
  assert.equal(biz.getState().parties[0].balance, -0.3);
  assert.equal(biz.getState().bizTransactions[0].amount, 0.1);
  biz.getState().addBizTransaction(party.id, 'credit', 10.126, 'Udhar', '', '2025-01-12');
  assert.equal(biz.getState().bizTransactions.at(-1).amount, 10.13);
  const cap = stores.capital;
  const poolId = cap.getState().addCapitalPool('House', 1000.55, '', '2025-01-01');
  assert.equal(cap.getState().capitalPools[0].total_budget, 1000.55);
  const expense = addExpense(cap, poolId);
  // addExpense uses unit_price 100; check a fractional price rounds consistently
  cap.getState().addCapitalExpense(poolId, 'Cement', 3, 10.126, 'Vendor', 'cash', 'Materials', '2025-01-10');
  const last = cap.getState().capitalExpenses.at(-1);
  assert.equal(last.unit_price, 10.13);
  assert.equal(last.total_cost, 30.39);
  assert.equal(expense.total_cost, 200);
});
