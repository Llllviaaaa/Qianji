import { errorMessage } from "@qianji/protocol";
import { untilUnmount } from "../bot-features.ts";
import { secretId, selectConnectorSecret, type CredentialSource } from "../store-proactive.ts";
import type { ConnectorSecrets, ConnectorDelta, ConnectorRequest, MountedConnector, PublishInbox } from "./connector-provider.ts";

export type CredentialReader = ConnectorSecrets | ((source: CredentialSource) => Promise<ConnectorSecrets>);
export interface DiagnosticResult { ok: boolean; message: string }
type Commit = (delta: ConnectorDelta, publish: PublishInbox) => DiagnosticResult | undefined;

/**
 * Collect independently, then commit in one synchronous pass. A fast provider may have
 * unmounted while another was still fetching. Recheck its original signal at the commit.
 */
export async function readConnector(
  source: CredentialSource, provider: MountedConnector,
  request: Omit<ConnectorRequest, "signal" | "secrets"> & { secrets: CredentialReader }, owner?: AbortSignal,
): Promise<Commit> {
  const signal = owner ? AbortSignal.any([owner, provider.signal]) : provider.signal;
  const { cfg, nowMs } = request;
  const status = provider.status?.(cfg);
  try {
    signal.throwIfAborted();
    const reader = request.secrets;
    const values = typeof reader !== "function" ? reader : secretId(source) ? await untilUnmount(signal, reader(source)) : {};
    signal.throwIfAborted();
    if (provider.status?.(cfg) !== status) return () => undefined;
    const secrets = selectConnectorSecret(source, values);
    const observation = await untilUnmount(signal, Promise.resolve(provider.read({ ...request, secrets, signal })));
    return (delta, publish) => {
      if (!observation || signal.aborted || provider.status?.(cfg) !== status) return;
      if (status) {
        status.lastSyncAt = nowMs;
        status.lastError = undefined;
      }
      if (observation.commit) {
        observation.commit(delta, publish);
        (delta.owners ??= []).push(provider.signal);
      }
      return { ok: true, message: observation.message };
    };
  } catch (err) {
    return () => {
      if (signal.aborted || provider.status?.(cfg) !== status) return;
      const message = errorMessage(err);
      if (status) status.lastError = message;
      return { ok: false, message };
    };
  }
}
