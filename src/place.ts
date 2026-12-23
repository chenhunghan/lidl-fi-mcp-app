/** Where it runs: on a person's own computer (files.ts), or in their own Cloudflare account (worker/). Everything else is the same. */
import type { Send } from "./lidl/send.js";

export interface Place {
  /** What the answers call it */
  here: string;
  /** Under what condition receipts are fetched in the background; "" when there's none */
  condition: string;
  send: Send;
  /** Waits until nothing else asks Lidl for anything, runs, and lets go. */
  alone<T>(run: () => Promise<T>): Promise<T>;
  /** Held while receipts are fetched in the background. Undefined while another process does that. */
  download(): { release(): void } | undefined;
}
