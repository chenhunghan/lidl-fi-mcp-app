/**
 * `/mac`: what a Mac needs once, so that the sign-in ends by itself. Lidl
 * returns to an address that only an app can open, so this makes one, with what
 * every Mac has. It opens the same answer at the person's own server, and is
 * taken away again. The person needs no code, no Node.js and no download.
 */
import { RETURN_SCHEME } from "../lidl/auth.js";

export const macLine = (origin: string): string => `curl -fsS ${origin}/mac | sh`;

/** `scheme` and `opener` are other ones in the tests, which must not claim Lidl's addresses or open a browser. */
export function macScript(origin: string, scheme = RETURN_SCHEME, opener = "/usr/bin/open"): string {
  return `#!/bin/sh
# Ends one sign-in to Lidl Plus for your own server, ${origin}
#
# Lidl's sign-in ends at an address that only an app can open (${scheme}://...).
# This makes a small app, "Finish sign-in", that opens the same answer at your
# server instead. The app is removed when you press Enter or close this window.
# Nothing else on this Mac is changed, and nothing is kept.

main() {
  set -eu
  if [ "$(uname)" != Darwin ]; then
    echo "This works only on a Mac. Finish by hand instead, on your server's page."
    exit 1
  fi
  # macOS finds no such app under /tmp
  all="$HOME/.lidl-fi-sign-in"
  app="$all/Finish sign-in.app"
  info="$app/Contents/Info.plist"
  lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

  clean() {
    if [ -d "$app" ]; then "$lsregister" -u "$app" >/dev/null 2>&1 || true; fi
    rm -rf "$all"
  }
  ready=
  stop() {
    # A closed window says so more than once, and that would end this halfway
    trap '' HUP INT TERM
    clean
    if [ -z "$ready" ]; then echo "That didn't work. Finish by hand instead, on your server's page."; fi
  }
  trap stop EXIT
  trap 'exit 1' HUP INT TERM
  clean
  mkdir -p "$all"

  cat > "$all/app.applescript" <<'END'
on open location theAddress
  set text item delimiters to "?"
  if (count of text items of theAddress) < 2 then return
  set theAnswer to (text items 2 thru -1 of theAddress) as text
  do shell script "${opener} " & quoted form of ("${origin}/lidl/back?" & theAnswer)
end open location
END
  osacompile -o "$app" "$all/app.applescript"
  plutil -replace LSUIElement -bool true "$info"
  plutil -replace CFBundleIdentifier -string "local.lidl-fi-sign-in.${scheme}" "$info"
  plutil -insert CFBundleURLTypes -json '[{"CFBundleURLName":"sign-in","CFBundleURLSchemes":["${scheme}"]}]' "$info"
  # The changes broke the signature that osacompile gave it
  codesign --force --sign - "$app" 2>/dev/null
  "$lsregister" -f "$app"
  ready=1

  echo
  echo "Ready. Go back to your browser and sign in at Lidl."
  echo "When the page says that you're signed in, press Enter here."
  read -r _ < /dev/tty || true
  echo "The app is removed. You can close this window."
}
main
`;
}
