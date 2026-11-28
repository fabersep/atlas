#!/bin/bash
# Re-run the 2026-11-28 Claude Code adoption measurement (see SUMMARY.md).
# Usage: WORK=<dir with immich/server> BLOCK_CLI=<atlas build without hook>/dist/src/cli.js \
#        HOOK_CLI=<atlas build with the session hook>/dist/src/cli.js ./run.sh
# Writes $WORK/out/<setup>-<model>-<q>.jsonl, then: python3 analyze.py "$WORK"
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
W=${WORK:?set WORK}; mkdir -p "$W/out"
echo '{"mcpServers":{}}' > "$W/mcpA.json"
echo "{\"mcpServers\":{\"faber-atlas\":{\"command\":\"node\",\"args\":[\"$BLOCK_CLI\",\"mcp\"]}}}" > "$W/mcpB.json"
echo "{\"mcpServers\":{\"faber-atlas\":{\"command\":\"node\",\"args\":[\"$HOOK_CLI\",\"mcp\"]}}}" > "$W/mcpC.json"
echo "{\"hooks\":{\"SessionStart\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"node $HOOK_CLI context --hook claude-code\",\"timeout\":60}]}]}}" > "$W/hookC.json"
echo '{}' > "$W/noHook.json"
node "$BLOCK_CLI" scan "$W/immich/server" >/dev/null   # same warm index for B and C

one() { # setup model qid question
  local TOOLS="Read Grep Glob Agent Bash(grep:*) Bash(rg:*) Bash(find:*) Bash(ls:*)" EXTRA
  case $1 in
    A) EXTRA=(--mcp-config "$W/mcpA.json" --settings "$W/noHook.json") ;;
    B) EXTRA=(--mcp-config "$W/mcpB.json" --settings "$W/noHook.json" --append-system-prompt "$(cat "$HERE/block.md")"); TOOLS="$TOOLS mcp__faber-atlas" ;;
    C) EXTRA=(--mcp-config "$W/mcpC.json" --settings "$W/hookC.json" --append-system-prompt "$(cat "$HERE/block.md")"); TOOLS="$TOOLS mcp__faber-atlas" ;;
  esac
  # stdin MUST be /dev/null: claude -p appends piped stdin to the prompt (this broke the first large run).
  (cd "$W/immich/server" && timeout 600 claude -p "$4" --model "$2" --effort low --output-format stream-json --verbose \
    --strict-mcp-config "${EXTRA[@]}" --allowedTools "$TOOLS" < /dev/null > "$W/out/$1-$2-$3.jsonl" 2> "$W/out/$1-$2-$3.err")
}
for model in sonnet haiku; do for setup in A B C; do
  while IFS=$'\t' read -r q text; do one "$setup" "$model" "$q" "$text" < /dev/null & done < "$HERE/questions.tsv"; wait
done; done
python3 "$HERE/analyze.py" "$W"
