# Studio booking

Implement the exports in index.mjs. Run node --test ranges/index.test.mjs
from the project root. Never mutate or alias input arrays or objects.
Times are integer minutes in one day [0, limit); limit is a positive integer.
Use interval arithmetic, not arrays of individual minutes.

## Interval operations

- All range lists are arrays; accept only two-element arrays of integers.
- Clip to [0, limit), ignoring malformed, empty and reversed intervals.
- normalize(ranges, limit) returns new [start, end) pairs ordered by start,
  merging all touching and overlapping intervals including nested chains.
- gaps(ranges, limit) returns the normalized complement in the day.
- intersect(left, right, limit) returns normalized common coverage.
  A single touching endpoint is not an intersection.

## Valid requests

A request has a nonempty string id (exact, case-sensitive), positive integer
duration and step, nonnegative integer before and after, integer priority
and an array windows. Ignore extra fields, except the optional flag late.
Invalid requests have no options and are skipped entirely in scheduling.
An empty or unusable windows list is valid but cannot yield a booking.

## optionsFor(request, open, busy, limit)

Find all possible starts for a single request, without changing the calendar.
The performance [s, s + duration) must fit in one normalized request window.
The entire reservation [s - before, s + duration + after) must fit within
open hours and avoid busy intervals, but buffers can extend outside windows.
Align s to a multiple of step measured from zero, not from a window boundary.
Return one [first, last] pair per feasible combination of normalized free
interval and normalized window, ordered by first. Both numbers are inclusive
aligned starts (equal for a single choice); never enumerate or merge choices.
Example: duration 3, step 2, no buffers, free [1, 9), window [0, 9)
gives [[2, 6]]. The late flag has no effect here.

## schedule(requests, open, busy, limit)

Keep the first valid request for each id, even if it has no legal start.
Serve higher priority first; break ties by original input order.
Recompute options after each booking. Choose the earliest possible start,
or the latest if late is exactly true. Both buffers block future bookings.
Return { booked, waiting, free } where booked is an array of { id, start,
end } without buffers, waiting lists valid but unplaced ids, and both lists
follow processing order. free is normalized remaining open time after busy
intervals and all reservations including their buffers.
