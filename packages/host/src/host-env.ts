/** Host process environment variables, each read in exactly one place. */

/** Desktop-provided path of the native computer-use helper executable, if any. */
export function computerHelperPathFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.QIANJI_COMPUTER_HELPER || undefined;
}

/** The JSON-RPC bearer token the desktop hands the Host, if any. */
export function harnessTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.QIANJI_HARNESS_TOKEN || undefined;
}
