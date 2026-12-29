export const PERMISSION_SCOPED_CSS = `
.qj-perm-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px 24px 16px;
  margin: 0;
  max-height: min(70vh, 560px);
  overflow: hidden;
  position: relative;
  pointer-events: auto;
  border-radius: 20px;
  border: 0;
  background: var(--qj-bg-float);
  background-image: var(--qj-sheen);
  box-shadow: var(--qj-shadow-float);
  color: var(--qj-text-primary);
  font-family: var(--qj-font-sans);
}

.qj-perm-card:focus {
  outline: none;
}

.qj-perm-card:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--qj-brand-primary) 55%, transparent);
  outline-offset: 2px;
}

.qj-perm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 2px;
}

.qj-perm-card.is-high {
  box-shadow: var(--qj-shadow-float), 0 0 0 1px color-mix(in srgb, var(--qj-status-danger) 40%, transparent);
}

.qj-perm-alert {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 -4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--qj-status-danger);
}

.qj-perm-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: -0.01em;
  color: var(--qj-text-primary);
}

.qj-perm-meta-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.qj-perm-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--qj-bg-subtle);
  border: 1px solid var(--qj-border-default);
  color: var(--qj-text-secondary);
  font-family: var(--qj-font-mono);
  font-size: 11.5px;
}

.qj-perm-reason {
  padding: 8px 11px;
  border-radius: var(--qj-radius-sm, 7px);
  background: var(--qj-bg-subtle);
  border: 1px solid var(--qj-border-default);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--qj-text-primary);
}

.qj-perm-codebox {
  margin: 0;
  padding: 14px 16px;
  border-radius: 8px;
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-subtle);
  color: var(--qj-text-primary);
  font-family: var(--qj-font-mono);
  font-size: 13px;
  line-height: 1.55;
  max-height: 200px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.qj-perm-diff {
  border-radius: var(--qj-radius-sm, 7px);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-subtle);
  font-family: var(--qj-font-mono);
  font-size: 11.5px;
  line-height: 1.45;
  max-height: 220px;
  overflow: auto;
  padding: 6px 0;
}

.qj-perm-diff-line {
  padding: 0 10px;
  white-space: pre-wrap;
  word-break: break-all;
}

.qj-perm-diff-line.is-add {
  background: color-mix(in srgb, var(--qj-status-success) 14%, transparent);
  color: var(--qj-status-success);
}

.qj-perm-diff-line.is-del {
  background: color-mix(in srgb, var(--qj-status-danger) 14%, transparent);
  color: var(--qj-status-danger);
}

.qj-perm-diff-line.is-meta {
  color: var(--qj-text-secondary);
}

.qj-perm-scope-hint {
  font-size: 11.5px;
  color: var(--qj-text-secondary);
}

.qj-perm-feedback-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.qj-perm-feedback-input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  border-radius: var(--qj-radius-sm, 7px);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-app, var(--qj-bg-subtle));
  color: var(--qj-text-primary);
  font-family: inherit;
  font-size: 12.5px;
  outline: none;
}

.qj-perm-feedback-input:focus {
  border-color: var(--qj-brand-primary);
}

.qj-perm-footer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.qj-perm-secondary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px;
}

.qj-perm-secondary-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
}

.qj-perm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  color: var(--qj-text-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  cursor: pointer;
  transition:
    scale 240ms var(--qj-ease, ease),
    color 240ms var(--qj-ease, ease),
    background-color 240ms var(--qj-ease, ease),
    opacity 240ms var(--qj-ease, ease);
}

.qj-perm-btn:active:not(:disabled) {
  scale: 0.97;
}

.qj-perm-btn:hover:not(:disabled) {
  background: var(--qj-bg-hover);
  color: var(--qj-text-primary);
}

.qj-perm-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.qj-perm-btn.is-danger:hover:not(:disabled) {
  color: var(--qj-status-danger);
}

.qj-perm-btn.is-primary {
  width: 100%;
  height: 40px;
  background: var(--qj-brand-primary);
  color: var(--qj-brand-contrast);
  font-size: 14px;
  font-weight: 600;
}

.qj-perm-btn.is-primary:hover:not(:disabled) {
  background: var(--qj-brand-primary);
  color: var(--qj-brand-contrast);
  opacity: 0.9;
}

.qj-perm-btn.is-primary:active:not(:disabled) {
  scale: 0.985;
}

/* Inline request_permission tool card */
.qj-perm-tool-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  margin: 4px 0;
  border-radius: var(--qj-radius-md, 9px);
  border: 1px solid var(--qj-border-default);
  background: var(--qj-bg-subtle);
  font-family: var(--qj-font-sans);
  font-size: 12.5px;
}

.qj-perm-tool-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.qj-perm-tool-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--qj-text-primary);
}

.qj-perm-tool-pill {
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
  background: color-mix(in srgb, var(--qj-status-success) 15%, transparent);
  color: var(--qj-status-success);
}

.qj-perm-tool-pill.is-denied {
  background: color-mix(in srgb, var(--qj-status-danger) 15%, transparent);
  color: var(--qj-status-danger);
}

.qj-perm-tool-pill.is-running {
  background: color-mix(in srgb, var(--qj-brand-primary) 15%, transparent);
  color: var(--qj-brand-primary);
}

/* Settings grants manager */
.qj-perm-settings {
  color: var(--qj-text-primary);
  font: inherit;
  border-top: 1px solid var(--qj-border-subtle);
  padding-top: 16px;
}

.qj-perm-settings-head,
.qj-perm-rule-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
}

.qj-perm-settings h2 {
  margin: 0;
  font-size: var(--qj-fs-lg);
  font-weight: 600;
}

.qj-perm-settings p {
  font-size: var(--qj-fs-sm);
  color: var(--qj-text-secondary);
  margin: 6px 0;
  line-height: 1.6;
}

.qj-perm-settings .qj-perm-btn { flex-shrink: 0; gap: 6px; }
.qj-perm-settings [role="alert"] { color: var(--qj-status-danger); }
.qj-perm-rule-row {
  padding: 12px 0;
  border-bottom: 1px solid var(--qj-border-subtle);
  font-size: var(--qj-fs-sm);
}

.qj-perm-rule-row > div:first-child {
  display: grid;
  flex: 1 1 240px;
  min-width: 0;
  gap: 4px;
  overflow-wrap: anywhere;
}
.qj-perm-rule-row > div:last-child { margin-left: auto; }
.qj-perm-rule-row span { color: var(--qj-text-secondary); font-size: var(--qj-fs-xs); }
.qj-perm-rule-row strong { font-weight: 500; }
.qj-perm-rule-row .is-danger { color: var(--qj-status-danger); }
`;
