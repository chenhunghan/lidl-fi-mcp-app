/** The little that this program needs from SQLite. Everything is synchronous, so nothing can come in between two steps. */
export type Value = string | number | null;
export type Row = Record<string, unknown>;

export interface Database {
  all(sql: string, ...values: Value[]): Row[];
  /** How many rows it changed */
  run(sql: string, ...values: Value[]): number;
  /** All of it, or nothing. */
  whole<T>(work: () => T): T;
  /** Which corrections were made (store.ts) */
  version: number;
  /** Removes for good what was deleted, where that isn't done already */
  scrub(): void;
  close(): void;
}

/** Hides what must not be readable in the storage. */
export interface Box {
  seal(text: string): string;
  /** Undefined when it was sealed with another key */
  open(sealed: string): string | undefined;
}
