# Qianji 0.7.0

## First task

Open a new project or start a quick chat. Choose the sample to-do list, edit a name and send it when ready. With no provider configured, sending opens model settings and keeps the draft. Saving a provider records the configuration. Testing the connection checks the model list. A reply to a task is the way to verify chat.

To summarize a file, select a non-sensitive document, check the attachment and edit the prompt before sending. A remote model can receive the prompt and file contents. Use read-only mode for work that should leave files untouched.

After setting up your first model from the home screen, choose Return to chat to continue typing in your draft. You still decide when to send it.

## Getting back to work

- On a project's empty new-chat screen, open its last task to return to the original conversation. This does not run it again.
- Use Ctrl+K, type a project name and a word from a title, then use the arrow keys and Enter. Search archived conversations from the results view.
- Switch projects while drafting and return to the original project to continue. A reload can recover text in the same window. Add attachments again after a reload. Save important text elsewhere before closing the window.
- In a long conversation, open the turn navigator and search your questions. Use the button below the results to search earlier turns with the same words.

## Working across a month

- Open **设置 → 插件 → 本地长期记忆 → 配置** to inspect global or project preferences. Search for a phrase, edit a line or confirm its removal. Review a changed file again before saving. Keep credentials and private information out of memory. Project memory lives in `.qianji/memory.md` and can be shared with the project.
- The global and project switches control the assistant's access independently. Project memory requires workspace trust. Grant trust only after reviewing the project, as its configuration and plugins can load and run code. You can still view memory manually with the assistant's access off.
- In an existing main conversation, use **常用写法** to save reusable instructions for that project. These are local plain text until you delete them. Choosing an entry appends it for review before you send. Reattach any files and check the new context.
- Copy a scheduled task to reuse its prompt, model and directory. Check the source project and edit the schedule before saving. The new copy starts disabled and read-only. Enable it separately when ready.

## Working across a quarter

- The project home screen surfaces tasks waiting for your approval, failed tasks and unfinished work. Opening one takes you to the conversation. Review it before deciding what to do.
- After three uses of the same short request in the last 120 messages of a main conversation, open **常用写法** to review a suggestion. Save it explicitly or mute suggestions for this conversation in this window. A saved phrase stays local to the project. Inserting it leaves the draft editable.
- Choose **设为定时任务** on a plain text request, then review the project, model, prompt and schedule. A new task starts disabled and read-only. Attachments, quoted context and connector details need to be removed first.
- On a completed assistant reply, choose **保存为项目成果**, review the text and save a local copy. Open **项目成果** on the project home screen to search titles or contents, copy text or reopen an available source. Copies are plain text in local app storage. Deleting a chat leaves its copies in place. Remove copies separately and keep a backup of important work. Avoid storing private information or credentials.
- In a group with several assistants, search replies by author and keyword, then check the original message. Previous replies from departed assistants are marked.

## Bot tasks and groups

Check the time and frequency in the preview before creating a task. For example, “每天早上9点帮我整理今天的待办” schedules a daily briefing at 09:00. Use separate tasks for two different times.

While choosing a group mention, press Esc to close the suggestions or Shift+Enter to start a new line. Enter or Tab completes the highlighted name.

## Recovery

The model error card explains the next step. An authentication error links to the provider settings and leaves any partial reply visible. When changing the service address to another server, enter the key for that service or explicitly select keyless access. Cancel to keep the saved configuration.

If a provider was saved but its list did not refresh, retry loading the list. There is no need to save it again. Changing servers clears a key you typed for the previous server.

For file changes, open the undo preview and review the lines marked for removal or restoration before selecting a change. If the conversation cannot isolate the current turn, it stops. Retry the preview, or use the workbench to review all unstaged changes. If a write lost its receipt, check the current file before trying another undo.

When you submit review comments, edits made while waiting stay in the original project. If delivery is uncertain, check the original conversation before trying again.

You can fold a file or move to another line while drafting a review comment. Save with Ctrl+Enter before leaving the review panel. If a commented line has changed, check the original text shown beside the comment before sending it.

## Working across tasks

- After a background turn, the sidebar distinguishes a new reply from a failure or a stop. Open the conversation to inspect it. Desktop notifications omit the prompt and the project name.
- Stopping a turn, a failure or an unconfirmed result pauses its waiting follow-ups. You can switch tasks and come back to send or remove them individually. Starting a new turn does not release them. The queue resets on reload or exit.
- Look for the draft label in the sidebar or resume an unfinished reply from the project home. The draft text stays out of the label.
- A Bot or group chat can recover text after a reload in the same window. Reattach files, images, quoted messages and connectors before sending. Recognized credentials stay out of this recovery storage.
- When retrying a scheduled task from the attention filter, follow its progress in the run history. Selecting another run or changing the filter takes priority over the automatic view.
- Use the standalone HTML export to share just the last complete reply from selected turns. Check the preview for sensitive information in the reply itself before handing it over.

## Picking up tomorrow

- In an existing conversation, select **留到下次** to keep this draft's text on this device for up to seven days. The copy follows edits without extending the deadline. Sending, clearing or cancelling removes the saved copy. Ordinary drafts still belong to the open window. Attachments are never saved with the text. Avoid keeping secrets in drafts.
- Open the project home to expand all unfinished conversations. Reuse the wording of an earlier request from its message actions. The text remains editable before sending. Check attachments and quoted context again.
- Filter notifications to items needing attention. Open a scheduled task's own run history to find older failures, even after a rename or when two tasks have the same name.
- Pending follow-ups and Bot drafts show their lifetime and offer manual text copying for handoff. Clipboard access is only requested on click.

## Windows x64

A local unsigned candidate is for manual testing. Back up application data before changing builds. This candidate does not enable automatic installation or publish a release.
