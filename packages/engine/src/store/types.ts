import type { ZodType } from "zod";

/**
 * The only I/O boundary to storage. SINGLE WRITER: the scheduled engine is the
 * only writer to these keys, so there are no concurrent-write races (SPEC §2).
 * readJson returns the fallback for a missing key (first run) or invalid data,
 * so corrupt state never breaks a run — safe ONLY for keys the engine rebuilds
 * each run. readJsonStrict is for irreplaceable state (subscriber registry):
 * null means the key genuinely doesn't exist; any other failure throws, so a
 * transient read error can never be mistaken for an empty file and written back.
 */
export interface Store {
  readJson<T>(key: string, schema: ZodType<T>, fallback: T): Promise<T>;
  readJsonStrict<T>(key: string, schema: ZodType<T>): Promise<T | null>;
  writeJson(key: string, value: unknown, cacheControl: string): Promise<void>;
  writeText(key: string, value: string, contentType: string, cacheControl: string): Promise<void>;
}
