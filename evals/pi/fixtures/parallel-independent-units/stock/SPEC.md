# Perishable inventory

Implement the exports in index.mjs. Run node --test stock/index.test.mjs
from the project root. Never mutate inputs. All ids and SKUs are exact,
nonempty case-sensitive strings. Use ASCII ordering when sorting them.
The input is an array of events; day is a nonnegative integer cutoff.

## Event types and replay order

Each event needs id, nonnegative integer day and one of these type values:
- receive: sku, positive integer qty and integer expires > event day.
  The event id is also the lot id.
- reserve or sell: sku and positive integer qty. The reserve event id
  becomes the hold id on success.
- release or ship: hold (the id of a prior outstanding reservation).
Ignore extra fields, malformed events and events after the cutoff.
Process valid events by ascending day, then input order. Only the first
such event with a given id counts, even if rejected. No implicit stock.

## Allocation and expiry

Order lots by earliest expiry, then lot id. Sell or reserve takes free
units in that order, splitting across lots as needed. A sale removes units;
a reservation moves them to the hold. Insufficient free stock rejects the
whole operation without consuming units. Shipping removes the held units;
release returns them to their original lots. Both close the hold. An
unknown or closed hold rejects either operation.
Before each processed event and once at cutoff, expire all lots with
expires <= that day. For each sweep, cancel every open hold touching any
expiring lot, in reservation order (not expiry order). Return ALL its units
to their lots, including surviving lots. Then discard the expiring lots,
counting their returned and free units as waste. No other action is waste.
Do not insert extra sweeps on days without processed events.

## Outputs

reconcile(events, day) returns an object with these five arrays:
- lots: [lotId, sku, expires, free] rows in allocation order for every
  unexpired lot, even if empty or fully reserved.
- holds: [holdId, [[lotId, qty], ...]] in reservation order, with each
  hold's parts in original allocation order. Only outstanding holds remain.
- rejected: rejected event ids in processing order (not malformed or duplicates).
- expired: cancelled hold ids in sweep order. No released or shipped holds.
- waste: [sku, discardedQty] totals sorted by sku; omit zeros.

balances(events, day) returns [sku, free, held] totals sorted by sku, excluding
SKUs with neither free nor held units. reorder(events, day, targets) takes
unique [sku, target, pack] rows (nonnegative integer target, positive integer
pack). In target order return [sku, unitsToBuy] only for shortages of FREE
units versus target. Round purchases up to full packs; missing stock is zero.
