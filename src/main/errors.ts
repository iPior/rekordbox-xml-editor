export function fail(message: string): never {
  throw new Error(message);
}

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
