/**
 * Host process environment variables, each read in exactly one place.
 *
 * `PID_*` names are the pre-rename fallbacks promised to existing desktop
 * installs and scripts (docs/architecture/PENDING_DECISIONS.md PD-03); retiring
 * them is a change to this file only.
 */

/** Desktop-provided path of the native computer-use helper executable, if any. */
export function computerHelperPathFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.QIANJI_COMPUTER_HELPER || env.PID_COMPUTER_HELPER || undefined;
}

/** The JSON-RPC bearer token the desktop hands the Host, if any. */
export function harnessTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.QIANJI_HARNESS_TOKEN || env.PID_HARNESS_TOKEN || undefined;
}
