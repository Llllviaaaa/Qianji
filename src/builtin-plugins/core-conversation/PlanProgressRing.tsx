import type { ReactNode } from "react";

/** Donut showing how much of a plan is done. */
export function PlanProgressRing({ completed, total }: { readonly completed: number; readonly total: number }): ReactNode {
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const done = total > 0 ? Math.min(1, completed / total) : 0;
  return (
    <svg className="plan-progress-ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r={radius} fill="none" strokeWidth="2" className="plan-progress-track" />
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${circumference * done} ${circumference}`}
        transform="rotate(-90 7 7)"
        className="plan-progress-value"
      />
    </svg>
  );
}
