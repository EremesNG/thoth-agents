# Resolve uncertainty

From accepted exploration and user intent, state the intended outcome, non-goals,
observable acceptance, and relevant edge cases in concise working notes. This
step requires no separate document, specialist, or interview. When no material
uncertainty remains, classify directly. A clear request may take one pass.

## Interview only for open decisions

Use the grill-me style in rounds. Ask together all independent material
questions whose prerequisites are settled. Give a recommendation and its
trade-off for each, using the native question tool when available. Investigate
facts yourself. Hold dependent questions until their inputs are known.

Wait for actual answers. After each round, reconcile them with the evidence,
keep unanswered decisions open and revisit [explore](explore.md) for any new
factual gaps or contradictions. Continue with the newly answerable questions.
An unavailable material fact is a gap to report, never an invented assumption.
Exit only when intent, non-goals and acceptance are clear and material
uncertainty is settled. A resolved decision alone grants no implementation
authority.

Prefer repository evidence and safe bounded assumptions that preserve intent.
Ask only for a material human-owned choice that cannot safely be inferred and
would affect scope, behavior, architecture, security, or destructive impact.
Follow the [unanswered-question autonomy rule](../../SKILL.md#ownership-and-decisions):
recommend a safe option; if unanswered, do not repeat mechanically. Log
technical, reversible, in-scope assumptions. Leave human-owned choices pending
and report them while continuing independent work. Do not invent missing facts
or secrets. Unresolved material decisions block dependent classification,
planning, and implementation. Cancellation, denial, and `Stop` prevail.
Root carries the settled outcomes into Specs and Decisions if the work is substantial.
