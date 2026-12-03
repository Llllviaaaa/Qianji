export const GOAL_TRACKER_CSS = `
.gt-bar {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  min-height: 36px;
  box-sizing: border-box;
  border-radius: var(--qj-radius-md, 10px);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
  color: var(--qj-text-primary);
  font-family: var(--qj-font-sans);
  font-size: 12px;
  box-shadow: var(--qj-shadow-sm, 0 1px 2px rgba(0, 0, 0, 0.04));
}

.gt-bar.is-active {
  border-color: color-mix(in srgb, var(--qj-brand-primary) 26%, var(--qj-border-default));
  background: color-mix(in srgb, var(--qj-brand-primary) 4%, var(--qj-bg-surface));
}

.gt-bar.is-paused,
.gt-bar.is-disarmed {
  border-color: var(--qj-border-default);
  background: var(--qj-bg-subtle);
}

.gt-bar.is-blocked {
  border-color: color-mix(in srgb, var(--qj-status-warning) 44%, var(--qj-border-default));
  background: color-mix(in srgb, var(--qj-status-warning) 6%, var(--qj-bg-surface));
}

.gt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 22px;
  min-width: 0;
}

.gt-main {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}

.gt-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--qj-brand-primary) 12%, transparent);
  color: var(--qj-brand-primary);
}

.gt-bar.is-paused .gt-badge,
.gt-bar.is-disarmed .gt-badge {
  background: color-mix(in srgb, var(--qj-text-secondary) 12%, transparent);
  color: var(--qj-text-secondary);
}

.gt-bar.is-blocked .gt-badge {
  background: color-mix(in srgb, var(--qj-status-warning) 16%, transparent);
  color: var(--qj-status-warning);
}

.gt-pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: var(--qj-brand-primary);
  box-shadow: 0 0 0 0 color-mix(in srgb, var(--qj-brand-primary) 55%, transparent);
  animation: gtPulse 1.6s infinite;
}

@keyframes gtPulse {
  0% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--qj-brand-primary) 55%, transparent);
  }
  70% {
    box-shadow: 0 0 0 5px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

.gt-objective {
  font-weight: 550;
  color: var(--qj-text-primary);
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.gt-edit-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1 1 auto;
  min-width: 0;
}

.gt-edit-input {
  flex: 1 1 auto;
  min-width: 100px;
  height: 22px;
  padding: 0 7px;
  border-radius: var(--qj-radius-sm, 6px);
  border: 1px solid var(--qj-brand-primary);
  background: var(--qj-bg-app, var(--qj-bg-surface));
  color: var(--qj-text-primary);
  font-family: inherit;
  font-size: 12px;
  outline: none;
}

.gt-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.gt-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 9999px;
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-subtle);
  color: var(--qj-text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.gt-pill.is-over {
  border-color: color-mix(in srgb, var(--qj-status-danger) 42%, var(--qj-border-default));
  color: var(--qj-status-danger);
}

.gt-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border-radius: var(--qj-radius-sm, 6px);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-surface);
  color: var(--qj-text-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.gt-btn:hover:not(:disabled) {
  background: var(--qj-bg-hover);
  color: var(--qj-text-primary);
}

.gt-btn.is-resume {
  border-color: color-mix(in srgb, var(--qj-brand-primary) 34%, var(--qj-border-default));
  color: var(--qj-brand-primary);
}

.gt-btn.is-save {
  border-color: color-mix(in srgb, var(--qj-status-success) 38%, var(--qj-border-default));
  color: var(--qj-status-success);
}

.gt-btn.is-icon {
  width: 22px;
  padding: 0;
}

.gt-btn.is-muted {
  border-color: transparent;
  background: transparent;
}

.gt-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.gt-blocker-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--qj-radius-sm, 6px);
  background: color-mix(in srgb, var(--qj-status-warning) 10%, var(--qj-bg-surface));
  color: var(--qj-status-warning);
  font-size: 11.5px;
  line-height: 1.4;
}

.gt-blocker-icon {
  flex-shrink: 0;
}

.gt-blocker-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
`;
