export const SESSION_USAGE_CSS = `
.composer-plugin-status {
  display: inline-flex;
  align-items: center;
  position: relative;
}

.su-cost-pill {
  height: 26px;
  padding: 0 7px;
  border: 0;
  border-radius: var(--qj-radius-sm, 7px);
  background: transparent;
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.su-cost-pill:hover,
.su-cost-pill.active {
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.055));
}

.su-ring-anchor {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.su-ring-pill {
  height: 26px;
  padding: 0 8px 0 7px;
  border: 0;
  border-radius: 8px;
  background: var(--qj-bg-hover, rgba(15, 23, 42, 0.045));
  color: var(--qj-text-secondary, var(--text-2));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 12px;
  font-weight: 540;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.su-ring-pill:hover,
.su-ring-pill.active {
  background: var(--qj-bg-active, rgba(15, 23, 42, 0.085));
  color: var(--qj-text-primary, var(--text));
}

.su-ring-svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  display: block;
}

.su-popover {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  margin: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  white-space: normal;
  z-index: 160;
  width: 328px;
  padding: 14px 16px;
  border-radius: 15px;
  border: 1px solid var(--qj-border-default, color-mix(in srgb, var(--qj-text-primary, #111112) 9%, transparent));
  background: var(--qj-bg-surface, #ffffff);
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  box-shadow: var(--muse-elevation-popover, 0 14px 40px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.05));
  display: flex;
  flex-direction: column;
  gap: 10px;
  text-align: left;
  user-select: none;
  animation: su-popover-in 120ms cubic-bezier(0.16, 1, 0.3, 1);
}

.su-popover > * { flex: none; }

@keyframes su-popover-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.su-ctx-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.3;
}

.su-ctx-title {
  color: var(--qj-text-secondary, var(--text-2));
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
}

.su-ctx-title strong {
  color: var(--qj-text-primary, var(--text));
  font-size: 13px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.su-ctx-cap {
  color: var(--qj-text-secondary, var(--text-2));
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.su-seg-bar {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--qj-text-primary, #111112) 8%, transparent);
  overflow: hidden;
  display: flex;
  align-items: stretch;
  gap: 1px;
}

.su-seg-piece {
  height: 100%;
  min-width: 2px;
  transition: width 220ms ease;
}

.su-seg-piece.system {
  background: #94a3b8;
}

.su-seg-piece.tools {
  background: #8b5cf6;
}

.su-seg-piece.messages {
  background: var(--qj-brand-primary, #3b82f6);
}

.su-legend, .su-metrics-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px 8px;
}

.su-legend-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  line-height: 1.3;
}

.su-legend-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--qj-text-secondary, var(--text-2));
}

.su-legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  flex-shrink: 0;
}

.su-legend-dot.system {
  background: #94a3b8;
}

.su-legend-dot.tools {
  background: #8b5cf6;
}

.su-legend-dot.messages {
  background: var(--qj-brand-primary, #3b82f6);
}

.su-legend-val {
  color: var(--qj-text-primary, var(--text));
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.su-divider {
  height: 1px;
  width: 100%;
  background: var(--qj-border-default, color-mix(in srgb, var(--qj-text-primary, #111112) 8%, transparent));
}

.su-metric-cell {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.su-metric-label {
  font-size: 11.5px;
  line-height: 1.25;
  color: var(--qj-text-muted, var(--text-3));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.su-metric-value {
  font-size: 14px;
  line-height: 1.3;
  font-weight: 650;
  color: var(--qj-text-primary, var(--text));
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.su-metric-cost-btn {
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 14px;
  line-height: 1.3;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  text-align: left;
  cursor: pointer;
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  border-radius: 5px;
  width: fit-content;
  max-width: 100%;
  overflow-wrap: anywhere;
  transition: color 120ms ease;
}

.su-metric-cost-btn:hover {
  color: var(--qj-brand-primary, #006ee4);
}

.su-metric-cost-btn svg { flex: none; transform: rotate(90deg); }
.su-metric-value { overflow-wrap: anywhere; }

.su-settings {
  align-self: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: var(--qj-bg-hover);
  color: var(--qj-text-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.su-settings:hover { background: var(--qj-bg-active); }
.su-popover button:focus-visible { outline: 2px solid var(--qj-brand-primary); outline-offset: 2px; }

.su-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--qj-status-success, #10b981);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--qj-status-success, #10b981) 20%, transparent);
  flex-shrink: 0;
}
`;
