/** The argument following `flag` at `argv[index]`, for the Host's command-line parsers. */
export function requireFlagValue(argv: readonly string[], index: number, flag: string | undefined): string {
  const next = argv[index + 1];
  if (next === undefined) throw new Error(`${flag} needs a value`);
  return next;
}
