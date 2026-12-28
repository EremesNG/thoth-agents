# Night Ridge group bookings

Implement the ES module exports under tickets/ in plain JavaScript. Run
node --test tickets/index.test.mjs from the project root. This library is
in-memory only. Never mutate inputs. Inputs are small, identifiers are
nonempty ASCII strings (case sensitive) and amounts are integer cents.

## Timetable and fares

config = {holdMinutes, departures, coupons?}. holdMinutes is a positive
integer. departures is an array of {id,time,rows,adult,youth}. time is
absolute integer minutes, rows is an array of strings: . ordinary seat,
W wheelchair bay, X permanently blocked, | aisle. Row/column numbers are
one-based, counting even X and | positions. A seat id is "row:column".
Seats are ordered by numeric row then column. All config data is valid.
Parties are {adults,youths,bays}; each count a nonnegative integer, 1..6
passengers total (adults + youths), at least one adult for any youths,
bays <= adults. Bays are part of the group, not extra passengers.
Passengers in bays require W; everyone else requires ordinary seats.

quote(config,departureId,party,coupon?) returns null for unknown departure,
invalid party or invalid coupon. Otherwise return
{base,family,discount,fee,total}. Base uses per-person fares. One youth
per adult (up to two) gets half off youth fare, rounding the combined family
saving down. config.coupons maps exact codes to {percent,limit,minimum}
(integer percent 0..100, maximum saving in cents and minimum party size).
A coupon must exist and meet its minimum. Its discount applies after family,
rounded down then capped. No coupon means zero discount. A fixed fee of 75
per passenger (including bays) is never discounted. Null/absent coupon is
no coupon.

allocate(departure,party,occupied) returns a seat-id array or null. occupied
is an array of taken ids. Use one continuous segment of the correct length
with exactly the requested W count, not crossing occupied seats, X or |.
Of all candidates choose the one whose midpoint is nearest that row's
physical center (including aisles and blocked positions), then earliest
row then leftmost column. Invalid parties return null.

## replay(config,events,at)

Process events with integer time <= at by ascending time, then input order.
Ignore events without a nonempty string id or nonnegative integer time.
Only the first processed event per event id counts, even when rejected.
Before each processed event and at cutoff run the expiry sweep below. There
are no sweeps in between. Skip duplicates entirely. Unknown event types,
invalid references or disallowed actions reject without side effects.
Time and at use the same absolute minutes. Events:

- {type:'request',id,time,departure,party,coupon?}: id doubles as booking
  key. Validate quote and require time strictly before departure. Reject a
  party that cannot fit even on an empty departure. Allocate immediately
  if possible, else put the whole party into waiting state. A new hold
  expires at min(time+holdMinutes,departure time).
- {type:'pay',id,time,key,amount}: only for held bookings, exact total.
  Confirm it and stop the clock. No partial payment.
- {type:'cancel',id,time,key}: valid only for waiting, held or confirmed,
  strictly before departure. Mark cancelled and free seats. For confirmed,
  refund the fare after discounts (not fees) when >=120 minutes remain;
  at 30..119 minutes refund half of that, rounded down; otherwise zero.
- {type:'move',id,time,key,departure}: only for held bookings; destination
  must differ, still be open, qualify for the original coupon and have
  immediate space. Move atomically, recompute fare and seats, cap existing
  hold expiry at new departure time (never extend it). No queue on failure.
- {type:'close',id,time,departure}: before departure only, once. Close that
  service permanently. Cancel all its waiting, held and confirmed bookings;
  refund confirmed totals including fees. Reject further requests or moves
  into closed departures. Already cancelled bookings keep their prior refund.

Sweeps: expired holds (expires <= now) become expired, even exactly at
departure. At or past departure waiting becomes expired and confirmed
becomes travelled. Free seats for all terminal states (cancelled, expired,
travelled). After each sweep, cancellation or successful move, promote
waiting parties in original acceptance order. Skip parties that don't fit
and continue. Create a fresh hold at promotion time. Never reshuffle seats.

Return {bookings,rejected,closed,ledger}:
- bookings in acceptance order, each {key,departure,status,seats,expires,total}.
  status is waiting/held/confirmed/cancelled/expired/travelled. seats is []
  without seats, expires null unless held. Preserve last quoted total.
- rejected event ids and closed departure ids in processing order.
- ledger rows [eventId,key,signedCents] for payments and nonzero refunds,
  chronological, refunds negative; close refunds in acceptance order.

## Reports

report(config,events,at) returns one row per departure ordered by time then id:
{id,free,held,sold,queued,net}. Count passengers, not parties. sold includes
travelled. Free counts remaining usable seats now, zero if closed or departed.
net sums ledger cents for that departure, including cancelled bookings.

alternatives(config,events,at,party,coupon?) returns every still-open departure
with an immediately possible allocation, as {id,time,seats,total}. Sort by
total, then time then id. Respect occupancy after the cutoff sweep.

statement(config,events,at,key) returns null for unknown booking; otherwise
{status,paid,refunded,balance,refundNow}. paid and refunded are positive
aggregated amounts or zero; balance is total for a hold, zero otherwise;
refundNow is what a voluntary cancellation at cutoff would return for a
confirmed booking, zero otherwise.
