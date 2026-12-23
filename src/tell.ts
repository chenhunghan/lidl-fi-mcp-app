/** Something the person should hear; the message is written for their assistant. Any other error's text could hold personal data. */
export class Tell extends Error {}

/** Lidl's answer wasn't what this program knows. `got` holds only kinds of things, never what they say. */
export class Unexpected extends Tell {
  constructor(readonly got: string) {
    super(`Lidl answered in a way this program doesn't understand (${got}). Its interface may have changed, or differ in Finland. Nothing was guessed. Don't try again right away.`);
  }
}
