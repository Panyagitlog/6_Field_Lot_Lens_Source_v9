#!/usr/bin/env bash
# Starts a Linux package on a virtual screen, and reads the screen to confirm that the interface is drawn.
# Usage: xvfb-run bash scripts/check-linux-window.sh <program> [arguments]
"$@" > app.log 2>&1 &
pid=$!
text=
for _ in $(seq 1 45); do
  sleep 1
  kill -0 "$pid" 2>/dev/null || { echo "The application closed early."; cat app.log; exit 1; }
  import -window root screen.png 2>/dev/null || continue
  text=$(tesseract screen.png - 2>/dev/null | tr -s '\n ' ' ')
  grep -qiE 'sign in|password|email' <<< "$text" && break
done
kill "$pid" 2>/dev/null
if ! grep -qiE 'sign in|password|email' <<< "$text"; then
  echo "The sign-in screen did not appear. Text on the screen: $text"; cat app.log; exit 1
fi
echo "::notice title=$(basename "$1") screen::${text:0:400}"
