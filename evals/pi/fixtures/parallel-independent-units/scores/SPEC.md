# Tournament desk

Implement the exports in index.mjs. Run node --test scores/index.test.mjs
from the project root. Never mutate events. Names use ASCII ordering.
Input event lists are arrays in arrival order. Skip unknown or invalid events.
Every event requires a nonempty, case-sensitive string id (no trimming).

## replay(events)

- A submit event has type "submit", player and team (strings; trim and
  lowercase both, then require nonempty names), positive integer round
  and finite numeric points. Negative and zero points are valid.
- Keep only the first valid submission per id. Later submissions cannot
  replace a voided attempt either.
- For an already submitted id, type "void" hides it, "restore" makes it
  active again, and "adjust" adds a finite numeric delta to its points.
  Adjustments apply even while hidden. Ignore changes to unknown ids.
- Return active {id, player, team, round, points} attempts in original
  submission order. A restore does not move the attempt.

## scorecards(events, drop)

Use only the replay result. Each player's first active attempt sets their
team; ignore all their attempts for other teams. Per player and round,
keep the highest adjusted score, breaking ties by earlier submission.
Drop the lowest drop round scores per player, retaining at least one round.
Drop later round numbers first among equal scores.
Return one {player, team, score, wins, ids} row per player in ascending
player order. score sums retained points; wins counts strictly positive
retained rounds. ids lists surviving attempt ids in increasing round order.

## Rankings

- leaderboard(events, drop, take) adds rank to each scorecard. Sort by
  score descending, wins descending, then player ascending. Equal score
  AND wins share competition rank (1,1,3). Keep every rank <= take.
- teams(events, drop, roster, take) takes the first roster players per team
  from the unlimited leaderboard. Never extend rosters for a tie. Return
  {team, score, wins, members, rank}, summing chosen scores and wins and
  listing member names in selection order. Rank and cut like leaderboard,
  using team instead of player for the final alphabetical tie break.
- movements(before, after, drop) compares two complete event histories using
  unlimited leaderboards. Return only changed {player, from, to} ranks;
  use null for absent players. List arrivals and movers in new leaderboard
  order, then departures in old leaderboard order.

drop and take are nonnegative integers; roster is a positive integer.
Ignore extra fields. Assume all arithmetic stays finite.
