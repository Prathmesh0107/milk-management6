import test from 'node:test'; import assert from 'node:assert/strict';
import { prefill, rateFor, toPayload, previewAmount } from '../src/lib/delivery.ts';
const products = [{ id: 'p', name: 'P', unit: 'packet' as const, price_paise: 5000, active: true, demo_batch_id: null }, { id: 'l', name: 'L', unit: 'ml' as const, price_paise: 6000, active: true, demo_batch_id: null }];
const saved = [{ product_id: 'p', planned_qty: 2, actual_qty: 0, rate_paise: 4500, unit: 'packet' as const }];
test('plan prefills the form, also after a skip', () => assert.deepEqual(prefill('CUSTOMER_SKIP', saved), [{ product_id: 'p', qty: '2' }]));
test('saved price wins over the current price', () => { assert.equal(rateFor('p', 'c', '2026-01-01', 'DELIVERED', [{ ...saved[0], actual_qty: 2 }], [], products), 4500); assert.equal(rateFor('p', 'c', '2026-01-01', 'CUSTOMER_SKIP', saved, [], products), 5000); assert.equal(rateFor('l', 'c', '2026-01-01', 'PENDING', saved, [{ custom_price: false, customer_id: 'c', product_id: 'l', price_paise: 1, start_date: '2026-01-01', end_date: null }], products), 6000); });
test('payload converts litres and rejects bad forms', () => {
  assert.deepEqual(toPayload([{ product_id: 'l', qty: '1.5' }], products), [{ product_id: 'l', qty: 1500 }]);
  for (const bad of [[], [{ product_id: 'p', qty: '0' }], [{ product_id: 'p', qty: '1' }, { product_id: 'p', qty: '1' }]]) assert.throws(() => toPayload(bad, products));
  assert.equal(previewAmount({ product_id: 'l', qty: '1.5' }, 6000, 'ml'), 9000);
});
