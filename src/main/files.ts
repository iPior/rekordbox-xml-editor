/** Paths that differ only in capitals are the same file, except on Linux. */
export const fold = (s: string) => (process.platform === 'linux' ? s : s.toLowerCase());

/** Where the path of a file starts: "F:/" or "/". Null for streaming tracks, which have no file. */
export const rootOf = (file: string | null) => file?.match(/^([a-z]:)?\//i)?.[0] ?? null;
