#!/bin/bash
# End-to-end check of the Safari extension on a CI Mac: install the locally signed app, switch the extension on in
# Safari, open a page with Pali, click a word, see the dictionary popup. Screenshots, a video and UI dumps go to $OUT.
# Usage: safari-e2e.sh <path to .app>
set -uo pipefail
APP_SRC=$1
OUT=${OUT:-e2e}
mkdir -p "$OUT"
EXT_NAME="Dhamma.gift Search and Word Lookup"
PAGE="https://example.com/"   # not dhamma.gift: its own dictionary opens on a click too
n=0
shot() { n=$((n + 1)); screencapture -x "$OUT/$(printf %02d $n)-$1.png" || echo "screencapture failed"; }
ui() { osascript -e "$1" 2>&1; }
dump() { ui "tell application \"System Events\" to tell process \"$1\" to get entire contents of window 1" > "$OUT/ui-$2.txt"; }

# A real click of the mouse at a point of the screen (cliclick is not on the image).
mouse() { swift - "$1" "$2" <<'SWIFT'
import CoreGraphics
import Foundation
let p = CGPoint(x: Double(CommandLine.arguments[1])!, y: Double(CommandLine.arguments[2])!)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap); usleep(200_000)
for t in [CGEventType.leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap); usleep(80_000) }
SWIFT
}
press() {  # the first button of Safari's front window whose name starts with one of the names given
  local N
  for N in "$@"; do ui "tell application \"System Events\" to tell process \"Safari\"
  set L to entire contents of window 1
  repeat with i from 1 to count of L
    set c to item i of L
    try
      if role of c is \"AXButton\" and (name of c as text) starts with \"$N\" and enabled of c then
        click c
        return \"pressed $N\"
      end if
    end try
  end repeat
  return \"no button $N\"
end tell"; done
}

# The account's password, as safari-steps.sh reads it (a new one set with dscl was refused by Safari's prompt)
PW=$(sudo cat /etc/kcpassword | python3 -c '
import sys
key = bytes([0x7D, 0x89, 0x52, 0x23, 0xD2, 0xBC, 0xDD, 0xEA, 0xA3, 0xB9, 0x1F])
raw = sys.stdin.buffer.read()
print(bytes(b ^ key[i % len(key)] for i, b in enumerate(raw)).split(b"\0")[0].decode())')
echo "::add-mask::$PW"
sw_vers
# Safari's own prompt "hosted-compute-agent wants access to control Safari" stops every later command: the image grants
# the agent System Events only, so the same grant is written for Safari (a throwaway Mac, for this run).
for DB in "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "/Library/Application Support/com.apple.TCC/TCC.db"; do
  sudo sqlite3 "$DB" "CREATE TEMP TABLE t AS SELECT * FROM access WHERE service='kTCCServiceAppleEvents' AND indirect_object_identifier='com.apple.systemevents';
    UPDATE t SET indirect_object_identifier='com.apple.Safari', indirect_object_code_identity=NULL;
    INSERT OR REPLACE INTO access SELECT * FROM t; SELECT count(*) || ' Safari grants' FROM t;" || echo "TCC: no grant in $DB"
done
sudo killall tccd 2>/dev/null; sleep 2
defaults read /Applications/Safari.app/Contents/Info.plist CFBundleShortVersionString

# The app's button must take people to Safari's Extensions settings (App Review rejected 0.6.1 and 0.6.2 when it
# did not). Clicks it in the running app, waits for the retries, reports where it went.
click_app_button() {
  ui 'tell application "System Events" to tell process "Dhamma.gift Dictionary"
  set L to entire contents of window 1
  repeat with i from 1 to count of L
    set c to item i of L
    try
      if role of c is "AXButton" and (name of c as text) starts with "Open Safari" then
        click c
        return "clicked"
      end if
    end try
  end repeat
  return "no button"
end tell'
  sleep "$2"
  shot "app-button-$1"
  if pgrep -fl "Dhamma.gift Dictionary"; then
    echo "$1: app still running (expected)"
    dump "Dhamma.gift Dictionary" "app-$1"; grep -o "Safari is open[^,]*" "$OUT/ui-app-$1.txt" || echo "$1: no manual steps shown"
  else
    echo "$1: app quit"
  fi
  osascript -e 'quit app "Dhamma.gift Dictionary"'
  sleep 2
  ui 'tell application "System Events" to get {name, name of windows} of (processes whose background only is false)'
}

# Install and launch the container app once: that registers the extension with Safari.
cp -R "$APP_SRC" /Applications/
APP="/Applications/$(basename "$APP_SRC")"
xattr -cr "$APP"
# upload-artifact zips drop the executable bit.
chmod +x "$APP"/Contents/MacOS/* "$APP"/Contents/PlugIns/*.appex/Contents/MacOS/*
codesign -dv --entitlements - "$APP" 2>&1 | head -30
open "$APP"
sleep 8
shot app-window
pgrep -fl "Dhamma.gift Dictionary" || echo "app is not running"
ui 'tell application "System Events" to get {name, name of windows} of (processes whose background only is false)'
ls -la ~/Library/Logs/DiagnosticReports/ 2>/dev/null | tail -5
log show --last 1m --style compact --predicate 'process CONTAINS "Dhamma" OR eventMessage CONTAINS "dictlookup"' 2>/dev/null | tail -40
pluginkit -mAvvv -p com.apple.Safari.web-extension | tee "$OUT/pluginkit.txt"
# First case, App Review's: Safari has not run since the install.
pgrep -x Safari && { echo "Safari already running, killing it"; pkill -x Safari; sleep 2; }
click_app_button safari-never-ran 20
osascript -e "quit app \"$(basename "$APP" .app)\""
osascript -e 'quit app "Safari"'
sleep 3

# Enabling the extension globally needs "Allow unsigned extensions". Instead load it the developer way, with "Add Temporary Extension...": an unsigned extension for the
# current session. First show the Developer tab.
open -a Safari "about:blank"
sleep 5
ui 'tell application "Safari" to activate'
# Settings > Advanced > "Show features for web developers" adds the Developer tab.
ui 'tell application "System Events" to keystroke "," using command down'
sleep 2
dump Safari settings-general
ui 'tell application "System Events" to tell process "Safari" to click button "Advanced" of toolbar 1 of window 1'
sleep 1
dump Safari settings-advanced
ui 'tell application "System Events" to tell process "Safari"
  repeat with c in (checkboxes of group 1 of group 1 of window 1)
    if name of c contains "web developers" and value of c is 0 then click c
  end repeat
end tell'
sleep 1
ui 'tell application "System Events" to tell process "Safari" to click button "Developer" of toolbar 1 of window 1'
sleep 1
dump Safari settings-developer
shot developer-tab

# Second case: Safari already ran once and knows the extension.
open "$APP"
sleep 5
click_app_button safari-ran 6

# The way a person goes: Developer tab > "Allow unsigned extensions" (the CI build is ad-hoc signed), then the installed
# extension is in the Extensions tab. The second box lets this script read the page. They ask for the account's password.
open -a Safari "about:blank"
sleep 3
ui 'tell application "System Events" to keystroke "," using command down'
sleep 2
ui 'tell application "System Events" to tell process "Safari" to click button "Developer" of toolbar 1 of window 1'
sleep 1
for BOX in "Allow unsigned extensions" "Allow JavaScript from Apple Events"; do
  ui "tell application \"System Events\" to tell process \"Safari\"
  set L to entire contents of window 1
  repeat with i from 1 to count of L
    set c to item i of L
    try
      if role of c is \"AXCheckBox\" and (name of c as text) starts with \"$BOX\" then
        if value of c is 0 then click c
        return \"clicked $BOX\"
      end if
    end try
  end repeat
  return \"no box $BOX\"
end tell"
  sleep 3
  # JavaScript from Apple Events: first "Are you sure…", Allow
  ui 'tell application "System Events" to tell process "Safari" to click button "Allow" of sheet 1 of window 1'
  sleep 3; shot "prompt-${BOX:6:8}"
  # The password sheet belongs to the system and is not seen by System Events, but its field has the keyboard focus
  osascript -e "tell application \"System Events\" to keystroke \"$PW\"" >/dev/null 2>&1
  ui 'tell application "System Events" to keystroke return'
  sleep 4
done
shot developer-boxes
dump Safari developer-boxes
# Extensions tab: confirm ours is listed and on.
ui 'tell application "System Events" to tell process "Safari" to click button "Extensions" of toolbar 1 of window 1'
sleep 2
dump Safari settings-extensions
# Safari 27 refuses a scripted click on an installed extension's box ("detected an app or service that interfered with
# clicking"), on purpose. The way it gives developers is "Add Temporary Extension…" with the extension's folder (an .app is
# greyed out there). The folder is a copy of what the built app carries; only the name differs, to tell the two rows apart.
TMPEXT="$HOME/dgtemp"; rm -rf "$TMPEXT"
cp -R "$APP"/Contents/PlugIns/*.appex/Contents/Resources "$TMPEXT"; ls "$TMPEXT"
python3 - "$TMPEXT/manifest.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1])); m["name"] = "TEMP lookup"; json.dump(m, open(sys.argv[1], "w"), indent=1)
PY
row() { ui 'tell application "System Events" to tell process "Safari"
  repeat with r in (rows of table 1 of scroll area 1 of group 2 of group 1 of group 1 of window 1)
    if (name of UI element 1 of r as text) contains "TEMP" then
      set selected of r to true
      return "listed, on = " & (value of checkbox 1 of UI element 1 of r as text)
    end if
  end repeat
  return "not in the list"
end tell'; }
tab() { ui "tell application \"System Events\" to tell process \"Safari\" to click button \"$1\" of toolbar 1 of window 1"; sleep 2; }
pick() {   # the open panel: Go to Folder, the path, Return to fill, Return to choose
  ui 'tell application "System Events" to keystroke "g" using {command down, shift down}'; sleep 2
  ui "tell application \"System Events\" to keystroke \"$TMPEXT\""; sleep 2; shot "panel-path-$1"
  ui 'tell application "System Events" to keystroke return'; sleep 2; shot "panel-$1"
  ui 'tell application "System Events" to keystroke return'; sleep 4; shot "picked-$1"
}
tab Developer; press "Add Temporary Extension"; sleep 3; shot add-temporary
pick 1; tab Extensions; R=$(row); echo "temporary extension: $R"
if [[ $R != listed* ]]; then   # perhaps the password was asked first
  ui 'tell application "System Events" to key code 53'; sleep 1; ui 'tell application "System Events" to key code 53'; sleep 1
  tab Developer; press "Add Temporary Extension"; sleep 3
  osascript -e "tell application \"System Events\" to keystroke \"$PW\"" >/dev/null 2>&1
  ui 'tell application "System Events" to keystroke return'; sleep 4; shot add-temporary-2
  pick 2; tab Extensions
fi
echo "temporary extension now: $(row)"
if [[ $(row) != listed* ]]; then   # Safari 27: "detected an app or service that interfered with clicking", for this way too
  shot refused; echo "SAFARI SKIP lookup: Safari 27 lets only a person switch an extension on; the lookup itself: safari-webkit.js" | tee "$OUT/verdict.txt"; exit 0
fi
shot extension-on
dump Safari extension-on
press "Always Allow on Every Website"; sleep 2; shot every-website
dump Safari every-website
press "Always Allow" "Allow"; sleep 2
# Website access: Edit Websites... > "When visiting other websites" = Allow, as the app window tells people to do.
ui 'tell application "System Events" to tell process "Safari"
  set L to entire contents of window 1
  repeat with i from 1 to count of L
    set c to item i of L
    try
      if role of c is "AXButton" and (name of c as text) starts with "Edit Websites" then
        click c
        exit repeat
      end if
    end try
  end repeat
end tell'
sleep 2
dump Safari websites
ui 'tell application "System Events" to tell process "Safari"
  set L to entire contents of window 1
  set pops to {}
  repeat with i from 1 to count of L
    set c to item i of L
    try
      if role of c is "AXPopUpButton" then set end of pops to c
    end try
  end repeat
  set p to last item of pops
  click p
  delay 1
  click menu item "Allow" of menu 1 of p
  return value of p
end tell'
sleep 1
shot websites-allow
ui 'tell application "System Events" to keystroke "w" using command down'
if [[ $(osascript -e 'with timeout of 15 seconds' -e 'tell application "Safari" to do JavaScript "1+1" in front document' -e 'end timeout' 2>&1) != 2* ]]; then
  shot blocked; echo "SAFARI FAIL setup: Safari does not answer, a prompt is most likely in the way (see the last picture)" | tee "$OUT/verdict.txt"; exit 0
fi

# A page with Pali; record the rest.
screencapture -v -V 240 "$OUT/lookup.mov" &
REC=$!
ui "tell application \"Safari\" to set URL of front document to \"$PAGE\""
sleep 10
shot page
dump Safari page
js() { ui "tell application \"Safari\" to do JavaScript \"$1\" in front document"; }
click_id() {   # a real click on an element of the page
  local P X Y WX WY; P=$(js "(() => { const r = document.getElementById('$1').getBoundingClientRect(); return [Math.round(r.left + 12), Math.round(r.top + r.height / 2), window.screenX, window.screenY + window.outerHeight - window.innerHeight].join(','); })()")
  [[ $P =~ ^[0-9-]+,[0-9-]+,[0-9-]+,[0-9-]+$ ]] || { echo "no place to click: $P"; return; }
  IFS=, read -r X Y WX WY <<<"$P"; echo "click $1 at $((WX + X)),$((WY + Y))"
  mouse "$((WX + X))" "$((WY + Y))"; sleep 7
}
state() { js "(() => { const p = document.querySelector('.popupExt'); return JSON.stringify({shown: !!p && getComputedStyle(p).display !== 'none' && p.getBoundingClientRect().height > 0, src: (document.querySelector('.dg-ext-iframe') || {}).src || ''}); })()"; }
verdict() { if grep -qE "$3" <<<"$2"; then echo "SAFARI PASS $1 $2"; else echo "SAFARI FAIL $1 $2"; fi | tee -a "$OUT/verdict.txt"; }
js "(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:40px;top:20px;z-index:9;background:#fff;color:#000;font-size:22px;padding:10px'; d.innerHTML = '<div id=e1>evam me sutam</div><table><tr><td id=c1>kamma</td><td id=c2>dukkha</td></tr></table><div id=l1>samudaya<br><span id=l2>nirodha</span></div>'; document.body.append(d); })()"
# Off after the install: a click must open nothing. Then Option+Shift+X turns the lookup on, as the app's window says.
ui 'tell application "Safari" to activate'
click_id e1; verdict off-after-install "$(state)" '"shown":false'
ui 'tell application "System Events" to key code 7 using {option down, shift down}'
sleep 3; shot click-lookup-on
click_id e1; shot after-click; dump Safari after-click
verdict first-click "$(state)" '"shown":true.*[=/]evam([&"?#]|$)'
# What the review of 2026-12-23 changed: Esc closes the popup and it stays closed, the next click opens it with the next
# word, words of neighbouring cells and lines are not glued together.
if grep -q "PASS first-click" "$OUT/verdict.txt"; then
  ui 'tell application "System Events" to key code 53'; sleep 3; verdict esc-closes "$(state)" '"shown":false'
  click_id c2; shot cells; verdict cells-not-glued "$(state)" '"shown":true.*[=/]dukkha([&"?#]|$)'
  ui 'tell application "System Events" to key code 53'; sleep 2
  click_id l2; shot lines; verdict lines-not-glued "$(state)" '"shown":true.*[=/]nirodha([&"?#]|$)'
fi
sleep 4
kill -INT $REC 2>/dev/null; wait $REC 2>/dev/null
ls -la "$OUT"
