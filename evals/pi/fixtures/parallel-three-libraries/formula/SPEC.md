# Pocket sheet

Finish this folder's ES modules, preserving index.mjs exports. No dependencies,
eval or Function. Run node --test formula/index.test.mjs from the project root.
Inputs are small; correctness matters more than caching. Do not mutate input.

## Grid and notation

Single sheet A1:Z99. Addresses are case insensitive, one ASCII letter then
a row without leading zeros. Public API addresses never have dollar signs.
Within formulas either component may be pinned with $ as in $b2, C$4 or $A$1.
Canonical addresses are uppercase, unpinned. Sort addresses in row-major
order (A1, B1, A2, A10). A rectangle a:b includes both corners and every
intervening cell, even for reversed endpoints. Expand it row-major.

translate(formula, dx, dy) moves a formula by those signed integer offsets.
Shift each unpinned component, retain pins and uppercase references. Replace
an off-sheet reference with #REF! (per endpoint). Leave other bytes alone:
do not rewrite double-quoted strings, function names, whitespace or operators.
For non-formulas (no leading =) return the input unchanged.

dependencies(formula) returns unique canonical addresses sorted row-major,
including cells in ranges and unchosen branches. Return [] for non-formulas
and syntax errors. Explicit #REF! has no dependencies. Input formulas to
translate are syntactically valid; generated #REF! is legal syntax.

## Expression language

- A string starting with = is a formula, with optional whitespace between
  tokens. All others are literal strings. Raw finite numbers and booleans
  stay themselves. A missing or cleared cell has value null (blank).
- Literals: unsigned decimal numbers (digits required before a decimal point,
  and after it when present), TRUE/FALSE, double-quoted strings with doubled
  quotes for a literal quote, #REF!. No backslash escapes. Names and literals
  other than strings ignore case. Additional primary forms: references,
  rectangular ranges, parentheses, calls NAME(expr, ...) with zero or more
  arguments. Names are ASCII letters. Off-grid coordinates count as #REF!.
  A range endpoint must be a reference or #REF!. No chained ranges.
- Tightest to loosest: primary, power ^ (right associative), unary +/-,
  * and /, + and -, & concatenation, comparisons = <> < <= > >=.
  Other binary operators associate left. Power allows a signed exponent:
  -2^2 is -4, 2^-2 is 0.25. Reject trailing input, unknown characters,
  unclosed groups or strings, empty operands and trailing commas as #PARSE!.
- Errors are returned as strings: #PARSE!, #REF!, #VALUE!, #DIV/0!,
  #NUM!, #NAME?, #CYCLE!. Inputs never use error codes as literal data.
  Errors propagate in left-to-right order. A range used as a scalar, including
  a bare range result, gives #VALUE!. Ranges are legal only as direct arguments
  to aggregates (parentheses do not matter).
- Arithmetic: blank becomes 0, booleans become 0/1, strings are #VALUE!
  even if numeric. Divide by zero gives #DIV/0!. Nonfinite results yield
  #NUM!. Concatenation uses empty string for blank, TRUE/FALSE for booleans,
  standard JS string form otherwise. Compare like types only, case-sensitive
  for strings; blank compares as 0. Mixed comparison gives #VALUE!.
- Unknown functions give #NAME? without evaluating arguments. Check arity
  first; wrong arity gives #VALUE!. IF(test,yes,no) is lazy: a boolean or
  number (0 false) or blank (false) selects exactly one arm; text is #VALUE!.
  IFERROR(value,fallback) only evaluates fallback on an error, including a
  cycle encountered in value. AND/OR take at least one scalar, use the same
  truth rules and short-circuit. NOT takes one such scalar. ROUND(x,digits)
  coerces like arithmetic, requires integer digits in 0..6 (#NUM! otherwise);
  round halves away from zero using JS Math.round on scaled magnitude.
- SUM, MIN, MAX, AVG, COUNT accept any number of arguments. Flatten ranges
  in order and include only numbers (ignore strings, booleans and blanks);
  propagate the first error even for COUNT. With no numbers return 0 except
  AVG returns #DIV/0!. Include repeated and overlapping references each time.
- Resolve a formula by reading cells recursively; reentering an active address
  yields #CYCLE! at that point, not a global failure. Evaluate each requested
  root with a fresh stack. Unused branches must not trigger cycles.

## Workbook

createSheet(initial = {}) returns a mutable workbook with methods below.
initial maps valid addresses to raw values. null means clear; zero, false
and the empty string are not clears. Methods use canonical addresses and
return snapshots (no mutable internal state). Invalid address arguments or
destinations throw RangeError before any mutation.

- get(address) returns evaluated value. raw(address) returns stored input
  or null. dump() returns an object of all populated canonical addresses
  and raw values, no nulls. dependents(address) returns all transitive reverse
  dependencies, sorted, excluding the queried address even in a cycle.
- set(entries) applies an array of [address,raw] edits atomically; last edit
  wins. Return sorted addresses whose evaluated value changed, including
  cleared cells and downstream formulas, not raw-only changes. Rebuild links
  after replacement and deletion. A syntax error is a storable cell value.
- copy(start,end,destination) snapshots the entire rectangular source (even
  blanks) and writes it with its top left at destination. Translate formulas
  by the displacement, including on overlap. Clear destination cells where
  source is blank. Reject the whole operation if any destination is outside
  the sheet. Return changed addresses as for set.
- undo() and redo() each move one complete set or copy and return changed
  addresses. Record raw changes even if values did not change. No-op raw
  writes make no entry and preserve redo. Real edits clear redo. Initial
  values are not an undo step. Empty history returns [].
