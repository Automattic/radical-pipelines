#!/bin/sh
# Runs after every shell command of a session: starts Node only for a result that holds the mark of `rp council wait`.
event=$(cat)
case "$event" in
  *'[rp-council-wait '*) printf '%s' "$event" | exec node "$(dirname "$0")/council-wait.mjs" ;;
esac
