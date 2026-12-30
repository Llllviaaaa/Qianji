export const SMART_REWIND_DIALOG_CSS = `
.sr-backdrop {
  position: fixed;
  top: 34px;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 210;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  padding: 20px;
  pointer-events: auto;
  background: var(--muse-dialog-scrim, rgba(17, 17, 18, 0.28));
  backdrop-filter: saturate(140%) blur(6px);
  -webkit-backdrop-filter: saturate(140%) blur(6px);
}

.sr-dialog {
  width: min(520px, 100%);
  max-height: min(640px, 100%);
  min-height: 0;
  outline: none;
  display: flex;
  flex-direction: column;
  border-radius: 18px;
  background: var(--qj-bg-surface, #ffffff);
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  box-shadow: var(--muse-elevation-dialog, 0 24px 64px rgba(0, 0, 0, 0.22));
  overflow: hidden;
}

.sr-head, .sr-foot, .sr-body > *, .sr-dialog svg {
  flex: none;
}

.sr-dialog button:focus-visible {
  outline: 2px solid var(--qj-brand-primary);
  outline-offset: 2px;
}

.sr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 12px;
}

.sr-head-title {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sr-head-badge {
  width: 34px;
  height: 34px;
  border-radius: var(--qj-radius-md, 10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--qj-brand-soft, color-mix(in srgb, var(--qj-brand-primary, #006ee4) 12%, transparent));
  color: var(--qj-brand-primary, #006ee4);
}

.sr-head-title h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.sr-head-title p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--qj-text-muted, var(--text-3));
}

.sr-close-btn {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.05));
  color: var(--qj-text-secondary, var(--text-2));
  cursor: pointer;
}

.sr-close-btn:hover {
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.09));
  color: var(--qj-text-primary, var(--text));
}

.sr-body {
  min-height: 0;
  padding: 4px 20px 10px;
  overscroll-behavior: contain;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sr-turns-strip {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sr-section-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--qj-text-muted, var(--text-3));
}

.sr-turn-pills {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 4px;
}

.sr-turn-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: min(210px, 100%);
  height: 30px;
  padding: 0 11px;
  border: 0;
  border-radius: 999px;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.045));
  color: var(--qj-text-secondary, var(--text-2));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 120ms ease, color 120ms ease;
}

.sr-turn-pill span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sr-turn-pill.active {
  background: var(--qj-brand-soft, color-mix(in srgb, var(--qj-brand-primary, #006ee4) 14%, transparent));
  color: var(--qj-brand-primary, #006ee4);
  font-weight: 600;
}

.sr-target-card {
  padding: 12px 14px;
  border-radius: 15px;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.045));
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.sr-target-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11.5px;
  color: var(--qj-text-muted, var(--text-3));
}

.sr-target-tags {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.sr-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.065));
  color: var(--qj-text-secondary, var(--text-2));
}

.sr-target-preview {
  margin: 0;
  font-size: 13px;
  line-height: 1.48;
  color: var(--qj-text-primary, var(--text));
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.sr-diff-box {
  padding: 10px 13px;
  border-radius: 13px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.04));
  color: var(--qj-text-secondary, var(--text-2));
}

.sr-diff-box.changed {
  background: color-mix(in srgb, var(--qj-status-warning, #d97706) 10%, var(--qj-bg-hover, rgba(0, 0, 0, 0.04)));
}

.sr-diff-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 500;
  color: var(--qj-text-primary, var(--text));
}

.sr-diff-files {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 64px;
  overflow-y: auto;
}

.sr-file-chip {
  min-width: 0;
  overflow-wrap: anywhere;
  font-family: var(--qj-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  padding: 2px 7px;
  border-radius: var(--qj-radius-sm, 6px);
  background: var(--qj-bg-surface, #ffffff);
  color: var(--qj-text-secondary, var(--text-2));
}

.sr-mode-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sr-mode-option {
  width: 100%;
  text-align: left;
  padding: 11px 13px;
  border-radius: var(--qj-radius-lg, 14px);
  border: 1.5px solid transparent;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.045));
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, opacity 120ms ease;
}

.sr-mode-option:hover:not(:disabled) {
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.075));
}

.sr-mode-option.selected {
  border-color: var(--qj-brand-primary, #006ee4);
  background: color-mix(in srgb, var(--qj-brand-primary, #006ee4) 8%, var(--qj-bg-hover, rgba(0, 0, 0, 0.04)));
}

.sr-mode-option:disabled {
  opacity: 0.44;
  cursor: not-allowed;
}

.sr-mode-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.sr-mode-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 600;
}

.sr-mode-desc {
  font-size: 12px;
  line-height: 1.4;
  color: var(--qj-text-secondary, var(--text-2));
}

.sr-mode-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
  padding-top: 1px;
}

.sr-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: var(--qj-radius-sm, 6px);
  font-size: 11px;
  font-weight: 600;
  background: var(--qj-bg-surface, #ffffff);
  color: var(--qj-text-muted, var(--text-3));
}

.sr-draft-guard-note {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 11px;
  border-radius: 11px;
  font-size: 12px;
  color: var(--qj-text-secondary, var(--text-2));
  background: color-mix(in srgb, var(--qj-brand-primary, #006ee4) 7%, transparent);
}

.sr-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 12px 20px 16px;
}

.sr-settings {
  min-height: 28px;
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  margin-inline: -6px;
  border: 0;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--qj-text-secondary, var(--text-2));
  background: transparent;
  cursor: pointer;
}

.sr-settings:hover {
  background: var(--qj-bg-hover);
  color: var(--qj-text-primary);
}

.sr-foot-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.sr-btn-ghost {
  height: 34px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: var(--qj-bg-hover, rgba(0, 0, 0, 0.05));
  color: var(--qj-text-primary, var(--text));
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.sr-btn-ghost:hover:not(:disabled) {
  background: var(--qj-bg-active, rgba(0, 0, 0, 0.09));
}

.sr-btn-primary {
  height: 34px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: var(--qj-brand-primary, #006ee4);
  color: var(--qj-brand-contrast, #ffffff);
  font-family: var(--qj-font-sans, var(--font-ui));
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: filter 120ms ease, opacity 120ms ease;
}

.sr-btn-primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.sr-btn-primary:disabled {
  opacity: 0.55;
  cursor: default;
}
`;
