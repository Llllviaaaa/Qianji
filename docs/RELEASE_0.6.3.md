# Qianji 0.6.3

## What changed

- **Return work to a Bot.** Enter a summary of what you actually checked, or go back without sending. If the Host loses the receipt, retry the same summary. A side chat gets its own reply. Reloading the same window keeps the pending draft. Closing the application can clear that draft.
- **Check outgoing messages.** If delivery started and no receipt arrived, check the destination before sending again. Close the uncertain request and create a new one only if needed. An expired local approval cannot grant access.
- **Resume work.** An interrupted read-only check keeps the original goal and any file operations whose results are still unknown. An overdue one-time task run manually will not also fire automatically. Moving an appointment during a run keeps the new time.
- **Keep local notes.** Spaces identify their local Markdown files. Appending a note preserves earlier edits. Give the full, unique space title. Old Markdown files are left intact.
- **Start a first task.** On an empty home screen, use the model setup shortcut. When returning to the plugin market, the previous tab's notice no longer moves the controls.

## Windows x64 testing

Back up application data before changing builds. An unsigned local test installer is for manual testing only. The official updater requires signed artifacts.

### Optional model check for maintainers

Build the Host with `npm run prepare:harness-host`. To test an OpenAI-compatible model that supports tool calls, set `QIANJI_VERIFY_BASE_URL` (including the API path), `QIANJI_VERIFY_MODEL` and `QIANJI_VERIFY_API_KEY` in the launching process. Do not commit credentials. Run `node scripts/verify-live-task.mjs --live` only when model charges are acceptable.

For a separate Chinese-language task, use `node scripts/verify-live-task.mjs --live --receipts`. It asks the model to identify one generated delivery lacking a receipt. It cannot send messages.

The check uses a temporary profile and a generated task list. It requires a successful file read and the correct pending task ID. A result of `SKIPPED` (exit 77) means the model was not tested. A pass covers one controlled read, and does not establish the reliability of longer tasks.
