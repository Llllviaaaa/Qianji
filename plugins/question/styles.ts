export const QUESTION_SCOPED_CSS = `
/* Outer padding 24px > inner gap 16px; card radius 20px = row hover radius 8px + 12px bleed. */
.qj-question-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
  margin: 0;
  max-height: min(64vh, 540px);
  overflow: hidden;
  position: relative;
  pointer-events: auto;
  border-radius: 20px;
  border: 0;
  background: var(--qj-bg-float);
  background-image: var(--qj-sheen);
  color: var(--qj-text-primary);
  font-family: var(--qj-font-sans);
  box-shadow: var(--qj-shadow-float);
  animation: qj-q-enter 220ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.qj-question-card:focus {
  outline: none;
}

.qj-question-card:focus-visible {
  box-shadow: var(--qj-shadow-float), 0 0 0 3px color-mix(in srgb, var(--qj-brand-primary) 30%, transparent);
}

@keyframes qj-q-enter {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes qj-q-rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.qj-question-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0 -12px;
  padding: 0 12px;
}

.qj-question-progress {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}

.qj-question-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
}

.qj-question-tab {
  position: relative;
  width: 28px;
  height: 16px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.qj-question-tab::after {
  content: "";
  position: absolute;
  inset: 6px 0;
  border-radius: 2px;
  background: var(--qj-border-strong);
  transition: background-color var(--qj-dur-control, 240ms) var(--qj-ease, ease);
}

.qj-question-tab.is-done::after {
  background: var(--qj-text-secondary);
}

.qj-question-tab.is-active::after {
  background: var(--qj-brand-primary);
}

.qj-question-tab:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.qj-question-step {
  font-size: 12px;
  color: var(--qj-text-secondary);
  font-variant-numeric: tabular-nums;
}

.qj-question-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.qj-question-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: -0.01em;
  color: var(--qj-text-primary);
}

.qj-question-mode-pill {
  font-size: 12px;
  color: var(--qj-text-secondary);
  white-space: nowrap;
}

.qj-question-options {
  display: flex;
  flex-direction: column;
  margin: 0 -12px;
}

.qj-question-option {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  padding: 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--qj-text-primary);
  font-family: inherit;
  font-size: 14px;
  font-weight: 400;
  line-height: 1.45;
  text-align: left;
  cursor: pointer;
  animation: qj-q-rise 260ms var(--qj-ease, ease) both;
  transition: background-color var(--qj-dur-control, 240ms) var(--qj-ease, ease), scale var(--qj-dur-release, 180ms) var(--qj-ease-spring, ease);
}

.qj-question-option:nth-child(2) { animation-delay: 40ms; }
.qj-question-option:nth-child(3) { animation-delay: 80ms; }
.qj-question-option:nth-child(4) { animation-delay: 120ms; }
.qj-question-option:nth-child(5) { animation-delay: 160ms; }
.qj-question-option:nth-child(n + 6) { animation-delay: 200ms; }

/* A hairline between rows, inset to the text, so rows never become boxes. */
.qj-question-option + .qj-question-option::before {
  content: "";
  position: absolute;
  top: 0;
  left: 42px;
  right: 12px;
  height: 1px;
  background: var(--qj-border-subtle);
}

.qj-question-option:hover {
  background: var(--qj-bg-hover);
}

.qj-question-option:active {
  scale: 0.985;
  transition-duration: var(--qj-dur-press, 80ms);
}

.qj-question-option.is-active {
  background: var(--qj-bg-hover);
}

.qj-question-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 2px;
  border-radius: 9999px;
  border: 1.5px solid var(--qj-border-strong);
  background: transparent;
  color: #fff;
  flex-shrink: 0;
  transition: background-color var(--qj-dur-control, 240ms) var(--qj-ease, ease), border-color var(--qj-dur-control, 240ms) var(--qj-ease, ease);
}

.qj-question-indicator.is-multi {
  border-radius: 5px;
}

.qj-question-option.is-active .qj-question-indicator {
  border-color: var(--qj-brand-primary);
  background: var(--qj-brand-primary);
}

.qj-question-opt-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}

.qj-question-opt-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.qj-question-opt-label {
  font-weight: 400;
}

.qj-question-rec-pill {
  font-size: 12px;
  color: var(--qj-text-secondary);
}

.qj-question-opt-desc {
  overflow-wrap: anywhere;
  font-size: 12.5px;
  color: var(--qj-text-secondary);
  line-height: 1.5;
}

.qj-question-kbd {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--qj-text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.qj-question-field {
  width: 100%;
  box-sizing: border-box;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--qj-border-default);
  background: transparent;
  color: var(--qj-text-primary);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  outline: none;
  transition: box-shadow var(--qj-dur-control, 240ms) var(--qj-ease, ease), border-color var(--qj-dur-control, 240ms) var(--qj-ease, ease);
}

.qj-question-field:focus {
  border-color: var(--qj-brand-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--qj-brand-primary) 24%, transparent);
}

.qj-question-other-bar {
  padding-bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.qj-question-review-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.qj-question-review-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  font-size: 14px;
  cursor: pointer;
}

.qj-question-review-item + .qj-question-review-item {
  border-top: 1px solid var(--qj-border-subtle);
}

.qj-question-review-q {
  color: var(--qj-text-secondary);
  flex: 1 1 55%;
}

.qj-question-review-a {
  font-weight: 600;
  color: var(--qj-text-primary);
  text-align: right;
  flex: 1 1 40%;
}

.qj-question-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.qj-question-footer-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* Pills stay concentric with anything at any padding. */
.qj-q-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  border-radius: 9999px;
  border: 0;
  background: transparent;
  color: var(--qj-text-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  cursor: pointer;
  transition:
    scale var(--qj-dur-release, 180ms) var(--qj-ease-spring, ease),
    background-color var(--qj-dur-control, 240ms) var(--qj-ease, ease),
    color var(--qj-dur-control, 240ms) var(--qj-ease, ease),
    opacity var(--qj-dur-control, 240ms) var(--qj-ease, ease);
}

.qj-q-btn:hover:not(:disabled) {
  background: var(--qj-bg-hover);
  color: var(--qj-text-primary);
}

.qj-q-btn:active:not(:disabled) {
  scale: 0.97;
  transition-duration: var(--qj-dur-press, 80ms), var(--qj-dur-control, 240ms), var(--qj-dur-control, 240ms), var(--qj-dur-control, 240ms);
  transition-timing-function: ease-out;
}

.qj-q-btn.is-primary {
  background: var(--qj-brand-primary);
  color: var(--qj-brand-contrast, #fff);
  font-weight: 600;
}

.qj-q-btn.is-primary:hover:not(:disabled) {
  background: var(--qj-brand-primary);
  color: var(--qj-brand-contrast, #fff);
  opacity: 0.9;
}

.qj-q-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .qj-question-card,
  .qj-question-option {
    animation: none;
  }
  .qj-q-btn:active:not(:disabled),
  .qj-question-option:active {
    scale: 1;
  }
}

/* Inline conversation.toolCall summary card: same family as the changed-files card. */
.qj-question-tool-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px;
  margin: 4px 0;
  border-radius: 12px;
  border: 0;
  background: var(--qj-bg-float);
  box-shadow: var(--qj-shadow-raised);
  font-family: var(--qj-font-sans);
  font-size: 13px;
}

.qj-question-tool-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  background: transparent;
  border: none;
  padding: 0;
  width: 100%;
  text-align: left;
  color: var(--qj-text-primary);
  font-family: inherit;
  font-size: 13px;
}

.qj-question-tool-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}

.qj-question-tool-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 400;
  color: var(--qj-text-secondary);
}

.qj-question-tool-status::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--qj-status-success);
}

.qj-question-tool-status.is-running::before {
  background: var(--qj-brand-primary);
}

.qj-question-tool-status.is-muted::before {
  background: var(--qj-text-secondary);
  opacity: 0.6;
}

.qj-question-tool-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--qj-border-subtle);
}

.qj-question-tool-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  line-height: 1.45;
}

.qj-question-tool-q {
  color: var(--qj-text-secondary);
  min-width: 0;
  flex: 1 1 auto;
}

.qj-question-tool-a {
  font-weight: 600;
  color: var(--qj-text-primary);
  flex-shrink: 0;
  max-width: 55%;
  text-align: right;
  word-break: break-word;
}
`;
