/** A person's browser on this program's pages, and whether everyone can use what it shows. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { LaunchOptions, Page } from "playwright";

/** It finds no other computer than this one, whatever a page or a test does: Playwright lets redirects past its routes */
export const OFFLINE: LaunchOptions = { args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] };

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

/** What WCAG 2.2 AA has against a page. */
export async function wcagProblems(page: Page): Promise<string[]> {
  // Evaluated by the test, so the page's CSP doesn't hold it back
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const { axe, document } = globalThis as unknown as { document: unknown; axe: { run(d: unknown, o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
    return (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" ")}`);
  });
}

/** Whether a press was ignored, what its button shows, and what a screen reader is told */
export interface Pressed {
  ignored: boolean;
  shows: string;
  says: string;
}
/** Every press from now on. Nothing can be asked of a page whose answer is on its way, so the page tells by itself. */
export async function presses(page: Page): Promise<Pressed[]> {
  const all: Pressed[] = [];
  page.on("console", (m) => m.text().startsWith('{"ignored"') && all.push(JSON.parse(m.text()) as Pressed));
  await page.addInitScript({
    content: `addEventListener("submit", (event) => setTimeout(() => console.log(JSON.stringify({
      ignored: event.defaultPrevented, shows: document.querySelector(".busy")?.textContent, says: [...document.querySelectorAll("[role=status]")].map((s) => s.textContent).join("") }))))`,
  });
  return all;
}
