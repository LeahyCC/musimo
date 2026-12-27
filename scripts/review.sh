#!/usr/bin/env sh
# Asks Grok to review HEAD against a base commit and writes the answer as Markdown.
#   scripts/review.sh <base> <output.md>
# The review workflow runs it on pull requests. By hand it needs grok, jq and XAI_API_KEY.
# PR_TITLE, PR_BODY and HEAD_SHA are optional.
set -eu

base="$1"
output="$2"
cd "$(dirname "$0")/.."

# About 60,000 tokens. xAI doubles its price for requests over 200,000, and the review also has to
# read files around the change.
max_diff_bytes=250000

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Lock files are long, generated and already audited by CI.
git diff "$base...HEAD" -- . ':!*.lock' ':!*package-lock.json' > "$work/full.diff"
if [ ! -s "$work/full.diff" ]; then
  echo 'Nothing to review: only lock files changed.' > "$output"
  exit 0
fi

note=''
if [ "$(wc -c < "$work/full.diff")" -gt "$max_diff_bytes" ]; then
  # sed drops the last line, which the byte limit may have cut in half.
  head -c "$max_diff_bytes" "$work/full.diff" | sed '$d' > "$work/change.diff"
  note='This change is too long to review whole. Only the first part was read.'
else
  mv "$work/full.diff" "$work/change.diff"
fi

{
  cat .github/review-prompt.md
  printf '\n## Title\n\n%s\n\n## Description\n\n%s\n\n## Diff\n\n' "${PR_TITLE:-}" "${PR_BODY:-}"
  if [ -n "$note" ]; then printf '%s\n\n' "$note"; fi
  cat "$work/change.diff"
} > "$work/prompt.md"

# The diff is untrusted text, so Grok gets no tool that can write, run a command or open a URL.
# /proc is off limits because a process's environment, with the API key in it, can be read there.
# Medium effort: at the default, a 160-line change took 11 minutes and cost $0.61.
status=0
grok --prompt-file "$work/prompt.md" --model "${REVIEW_MODEL:-grok-4.6}" --output-format json \
  --effort medium --tools read_file,grep,list_dir --disable-web-search --no-subagents --no-memory --no-plan \
  --deny 'Read(//proc/**)' --deny 'Grep(//proc/**)' --max-turns 40 --no-auto-update < /dev/null > "$work/result.json" || status=$?

if [ "$status" -ne 0 ] ||
  ! jq -e '.is_error == false and .stopReason == "end_turn" and (.text | length > 0)' "$work/result.json" > /dev/null; then
  echo "Grok did not finish the review (exit $status):" >&2
  jq -r '.message // .error // .stopReason // "no reason given"' "$work/result.json" >&2 || true
  exit 1
fi

# The text also holds what Grok said between file reads. The review starts at the verdict line that
# .github/review-prompt.md asks for. Without one, keep everything.
jq -r '.text' "$work/result.json" > "$work/text.md"
sed -nE '/^\*\*(No problems found|[0-9]+ to fix)\*\*/,$p' "$work/text.md" > "$work/answer.md"
if [ ! -s "$work/answer.md" ]; then mv "$work/text.md" "$work/answer.md"; fi

{
  printf '### Grok review of %s\n\n' "${HEAD_SHA:-$(git rev-parse HEAD)}"
  if [ -n "$note" ]; then printf '%s\n\n' "$note"; fi
  cat "$work/answer.md"
} > "$output"

# GitHub hides secrets in logs but not in comments.
if [ -n "${XAI_API_KEY:-}" ] && grep -qF "$XAI_API_KEY" "$output"; then
  rm -f "$output"
  echo 'The review contained the API key, so it was not kept.' >&2
  exit 1
fi

jq -r '"Cost: \(.total_cost_usd // "not reported") USD, \(.num_turns // "?") turns"' "$work/result.json"
