#!/usr/bin/env bash
# Runs a command. If it fails, the end of its output also appears on the summary page of the run.
log=$(mktemp)
"$@" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
if [ "$code" -ne 0 ]; then
  text=$(tail -n 40 "$log" | tail -c 3500 | sed 's/%/%25/g; s/\r//g' | awk '{printf "%s%%0A", $0}')
  echo "::error title=Failed with $code::$text"
fi
exit "$code"
