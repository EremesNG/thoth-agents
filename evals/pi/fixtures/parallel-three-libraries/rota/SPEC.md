# Duty desk

Implement the ES module exports in this folder, with no dependencies. Run
node --test rota/index.test.mjs from the project root. Do not mutate inputs.
The small plans are validated upstream: assume fields and types below, unique
lowercase ASCII ids, no more than 7 slots and 4 people. All times and amounts
are integers. Sort ids by code point. Intervals are half-open.

## Plan format and slots

- plan.people: [{id, skills, rate, ...}]. skills maps skill to last valid
  day inclusive. rate is cents per minute. Optional fields: sites (allowed
  sites, absent means all), blocked (absolute [start,end] intervals), target
  (desired paid minutes, default 0), limit (maximum paid minutes, unlimited),
  regular (paid minutes before weekly overtime, unlimited), rest (minimum
  gap in minutes, default 0), streak (max consecutive duty days, unlimited),
  prefer and avoid (arrays of shift ids, default empty).
- plan.shifts: [{id,day,start,end,site,needs,breaks?,weight?}]. Day zero
  is Monday. Start and end are wall minutes 0..1439; end <= start means
  next day. needs maps skill to positive seat count. For each skill create
  seats numbered from 1. Use key "shift:skill:seat". weight is positive and defaults to 1.
  breaks are pairs of offsets from shift start, representing unpaid time.
  Clip breaks to the shift, discard empty/reversed ones, merge overlapping
  or adjacent ones. They never free the worker for another duty.
- plan.travel (optional) maps "from:to" site pairs to directional minutes,
  default 0. Same-site travel is always 0. plan.pins (optional) maps
  existing seat keys to required existing person ids. plan.previous (optional)
  maps some seat keys to prior ids or null. Unknown previous seats are ignored.
- expand(plan) returns [{key,shift,skill,site,start,end,paid,weight}] in
  ascending absolute start, then key order. start/end are absolute minutes
  (day*1440 plus wall minute); paid excludes breaks. Use that slot order
  throughout. Picks are objects mapping seat keys to ids or null (unfilled).
  Treat missing picks as null. Ignore unknown seat keys.

## audit(plan,picks) and candidates(plan,picks,key)

Return an array of [key,code] violations in slot order, and within a slot
in the exact order below. Report every applicable code once per seat.
1. pin: assignment differs from a pin, including missing. An empty seat
   needs no other checks. Leaving unpinned seats vacant is always legal.
2. unknown: person id not found. Skip remaining checks for that seat.
3. skill: missing or expires before last occupied calendar day, even if the
   final minutes are unpaid. A shift ending exactly at midnight does not
   occupy the following day.
4. site: site not allowed. 5. blocked: intersects any blocked interval.
6. overlap: same person assigned to any earlier overlapping seat.
7. rest: only when no overlap, compare with their latest earlier slot by
   slot order; gap must cover personal rest PLUS directional travel.
8. limit: cumulative paid minutes through this slot exceed personal limit.
9. streak: count all distinct occupied calendar days so far (including
   overnight duties). Report if the longest consecutive run exceeds streak.
Count all earlier assignments to that person even if already invalid.
candidates returns sorted person ids for which REPLACING this seat results
in an entirely clean audit, including all later and pinned slots. Unknown
seat => []. Never silently fill other seats in this query.

## payroll(plan,picks)

For non-overlapping assignments to known workers, return one object per person
(including idle people), sorted by id:
{id,minutes,regular,overtime,night,weekend,pay}.
Count only paid minutes. Weekly regular allowance does not reset at midnight.
Night is [22:00,06:00); weekend is Saturday or Sunday. Premiums stack:
each paid minute earns rate plus 50% for overtime, 25% for night and 20%
for weekend. Round the entire person's pay to the nearest cent ONCE, halves
up. Split at pay boundaries and breaks; no rate rounding per interval.
Use interval arithmetic, not a per-minute calendar.

## solve(plan) and changes(plan,picks)

Return null if no legal solution exists. Otherwise return {picks,score}
with every seat present, including nulls. Globally minimize the following
numeric tuple in lexicographic order, not a weighted sum or a greedy choice:
1. Total weight of unfilled seats.
2. Number of changes against explicit previous assignments (including null).
3. Preference cost: +3 for assigning an avoided shift, -1 for a preferred
   shift. Add both if both apply. Vacancies have no preference cost.
4. Sum of absolute differences between paid minutes and personal targets.
5. Total rounded payroll.
Break remaining ties by the vector of person ids in slot order, smaller ids
first, with null AFTER all ids. Pinned seats are mandatory; infeasible seats
without pins can be vacant.
changes returns [key,oldId,newId] rows for changes counted in criterion 2,
in slot order. Neither solve nor changes updates plan.previous.

## revise(plan,edits)

Apply edits in order to a private copy, then solve. Formats:
- {type:'pin',key,id}: replace a pin. null id removes the pin.
- {type:'block',id,start,end}: append an absolute unavailability interval.
- {type:'close',shift}: remove that entire shift and its pins.
- {type:'target',id,minutes}: replace personal target.
An unknown edit type or reference (including to a closed shift), an empty
or reversed block or negative target makes the whole request invalid:
return {error:index} using the first invalid zero-based edit index.
Otherwise return null if infeasible or {picks,score,changes,payroll} for
the revised plan. Changes compare to the original previous assignments but
only for surviving seats. Never mutate even partially on an error.

## rescue(plan)

When conflicting pins prevent a solution, find the smallest number of pin
removals that restores feasibility, never changing any other rule. Return
{count,options} with one {remove,picks,score} per minimum-size successful
removal set. remove is the list of removed seat keys in slot order; solve
the resulting plan normally (an unpinned seat can still be filled).
Order options by score tuple, then ascending lexicographic order of the
removed slot INDEX vectors. Preserve all equal-scoring alternatives.
A feasible plan has count 0 and one option with remove: [].
