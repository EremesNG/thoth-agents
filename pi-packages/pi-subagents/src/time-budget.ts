import type { SubagentRunner } from './types.js';

export function budgetTimestamp(ms: number): string | undefined {
  if (!Number.isFinite(ms)) return;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function budgetMinutes(ms: number): string {
  return `~${Math.max(0, Math.round(ms / 60_000))} min`;
}

export function budgetPrompt(
  budget: Parameters<SubagentRunner>[0]['timeBudget'],
): string | undefined {
  if (!budget) return;
  const start = budgetTimestamp(budget.startedAt);
  const deadline = budgetTimestamp(budget.deadlineAt);
  const ceiling = budgetTimestamp(budget.ceilingAt);
  if (!start || !deadline || !ceiling) return;
  return `Time budget: started ${start}; deadline ${deadline}; hard ceiling ${ceiling}; ${budgetMinutes(budget.deadlineAt - Date.now())} remaining. Pace your work; report a checkpoint before the deadline.`;
}
