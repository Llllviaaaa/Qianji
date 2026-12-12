// sessionStorage survives a WebView reload but does not keep prompts in app
// settings. Do not serialize attachments, queued messages or tool output.
function storageKey(key: string) {
  return "qianji:composer:v1:" + key;
}

export function loadDraft(key: string): string {
  if (key.startsWith("side-chat:")) return "";
  try {
    return window.sessionStorage.getItem(storageKey(key)) ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(key: string, text: string): boolean {
  // Temporary branches have no recoverable session after a WebView reload.
  if (key.startsWith("side-chat:")) return true;
  try {
    if (text === "") window.sessionStorage.removeItem(storageKey(key));
    else window.sessionStorage.setItem(storageKey(key), text);
    return true;
  } catch {
    // A full store must not revive an older version on the next reload.
    try { window.sessionStorage.removeItem(storageKey(key)); } catch { /* disabled */ }
    return false;
  }
}
