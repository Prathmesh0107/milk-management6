import {
  genericMilk,
  singlePlanned,
  closestNames,
  useDailyQuantity,
  parseOrder,
  hasProduct,
  productMatches,
  voiceLine,
} from './voice.ts';
import { rateFor, toPayload, type Plan, type Product } from './delivery.ts';
import { eligible, type Row } from './deliveryRows.ts';
import { buildMessageItems, lineAmount } from './logic.ts';

export type Catalogue = {
  rows: Row[];
  products: Product[];
  plans: Plan[];
  date: string;
  canEdit: (row: Row) => boolean;
};
export function autoDelivery(raw: string, { rows, products, plans, date, canEdit }: Catalogue) {
  const parsed = parseOrder(raw, products);
  if (!parsed) return 'format';

  const result = closestNames(rows, parsed.name);
  const row = result.winner;
  if (!row) return result.tied ? 'name' : !parsed.name.includes(' ') ? 'full' : 'missing';
  if (!eligible(row, date) || !canEdit(row)) return 'blocked';
  const command = useDailyQuantity(parsed, row.delivery_items);
  const planned = singlePlanned(row.delivery_items);
  const generic = genericMilk(command);
  if (!hasProduct(command) && (!generic || !planned)) return 'brand';
  const matching = products.filter(
    (p) =>
      p.active &&
      p.demo_batch_id === row.demo_batch_id &&
      (generic ? p.id === planned : productMatches(p, command.product)),
  );
  if (!matching.length) return generic ? 'brand' : 'product';
  // A type such as cow can cover multiple sizes. Only use a planned item
  // if it also matches the spoken type. Never substitute a conflicting brand.
  const product = matching.length === 1 ? matching[0] : matching.find((p) => p.id === planned);
  if (!product) return 'multiple';
  const line = voiceLine(command, product);
  if (!line) return 'size';
  const [item] = toPayload([line], [product]);
  const rate = rateFor(product.id, row.customer_id, date, row.status, row.delivery_items, plans, products);
  const msg = buildMessageItems(
    {
      customerName: row.customers.name,
      deliveredAt: new Date().toISOString(),
      items: [{ name: product.name, qty: item.qty, unit: product.unit }],
    },
    row.customers.language ?? 'en',
  );
  return {
    row,
    product,
    qty: item.qty,
    amount: lineAmount(item.qty, rate, product.unit),
    params: {
      p_delivery: row.id,
      p_version: row.version,
      p_status: 'DELIVERED',
      p_message: msg,
      p_items: [
        {
          ...item,
          rate,
          unit: product.unit,
          packet_ml: product.unit === 'packet' ? (product.packet_ml ?? null) : null,
        },
      ],
    },
  };
}
