'use client'
import type { BudgetInfo } from './api'
export function restingText(budget: BudgetInfo) {
  return budget.budget_scope === 'network'
    ? 'Jev has been very busy on your network today. Come back tomorrow.'
    : budget.budget_scope === 'provider'
      ? 'Jev is taking a break. Please try again later.'
      : "Jev has used up today's doodle budget. Play Beat Jev, it's free, or come back tomorrow."
}
export function Resting({ budget }: { budget: BudgetInfo }) {
  const date = budget.resets_at ? new Date(budget.resets_at) : undefined
  return (
    <div className="flex flex-col gap-3" role="status">
      <p className="typ-small text-pretty">{restingText(budget)}</p>
      {date && Number.isFinite(date.getTime()) && (
        <p className="typ-tiny">
          Back at{' '}
          {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
        </p>
      )}
    </div>
  )
}
