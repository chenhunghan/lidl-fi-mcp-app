/**
 * How the sign-in ends by itself. Lidl returns to `com.lidlplus.app://…`, which
 * only a program on this computer can open. On a Mac that's a small app of our
 * own, made here and there only while someone signs in: it writes the address
 * down and ends. The browser is the person's own, and nothing in it is touched.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
/** The browser asks "Open Finish sign-in?", so this is what people see */
export const APP_NAME = "Finish sign-in";

const place = (folder: string) => ({ all: join(folder, "sign-in"), app: join(folder, "sign-in", `${APP_NAME}.app`), out: join(folder, "sign-in", "address") });
const quoted = (text: string): string => `"${text.replace(/[\\"]/g, "\\$&")}"`;

/** Makes the app and tells macOS about it. False where that isn't possible: then the person pastes the address. */
export async function startHelper(folder: string, scheme: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const { all, app, out } = place(folder);
  try {
    await stopHelper(folder);
    mkdirSync(all, { recursive: true });
    // The line end says that the address is complete
    const script = `on open location theAddress
  set f to open for access (POSIX file ${quoted(out)}) with write permission
  set eof f to 0
  write (theAddress & linefeed) to f as «class utf8»
  close access f
end open location
`;
    writeFileSync(join(all, "script.applescript"), script);
    await run("osacompile", ["-o", app, join(all, "script.applescript")]);
    const info = join(app, "Contents", "Info.plist");
    const change = (...args: string[]) => run("plutil", [...args, info]);
    await change("-replace", "LSUIElement", "-bool", "true");
    await change("-replace", "CFBundleIdentifier", "-string", `local.lidl-fi-mcp-app.${scheme.replace(/[^a-z0-9.]/gi, "")}`);
    await change("-insert", "CFBundleURLTypes", "-json", JSON.stringify([{ CFBundleURLName: "sign-in", CFBundleURLSchemes: [scheme] }]));
    // Changing it broke the signature that osacompile gave it
    await run("codesign", ["--force", "--sign", "-", app]);
    await run(LSREGISTER, ["-f", app]);
    return true;
  } catch {
    await stopHelper(folder);
    return false;
  }
}

/** The address, once Lidl's page has led to it. Read once, then gone from the disk. */
export function heardAddress(folder: string): string | undefined {
  const { out } = place(folder);
  if (!existsSync(out)) return undefined;
  const text = readFileSync(out, "utf8");
  if (!text.endsWith("\n")) return undefined;
  rmSync(out, { force: true });
  return text.trim();
}

/** Takes the app away, also one that an earlier process left behind. */
export async function stopHelper(folder: string): Promise<void> {
  const { all, app } = place(folder);
  if (!existsSync(all)) return;
  if (existsSync(app)) await run(LSREGISTER, ["-u", app]).catch(() => undefined);
  rmSync(all, { recursive: true, force: true });
}
