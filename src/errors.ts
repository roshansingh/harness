// Turns any error into one line that says what went wrong.
export function describeError(error: unknown): string {
  const parts: string[] = [];
  // fetch only says "fetch failed", and puts the real reason in `cause`. Three levels is plenty.
  for (let e = error; e !== undefined && e !== null && parts.length < 3; e = (e as Error).cause) {
    parts.push(ownMessage(e));
  }
  return parts.join(": ");
}

function ownMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message) return error.message;
  // Some connection errors have no message of their own, only a code or a list of other errors.
  if (error instanceof AggregateError && error.errors.length > 0) return error.errors.map(ownMessage).join("; ");
  return (error as NodeJS.ErrnoException).code ?? error.name;
}
