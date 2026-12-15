#!/usr/bin/env bash
# Self-test for tateru's own machinery: the git hooks, the Claude hooks, and the
# scripts. CI runs it on every push; run it locally before changing any of them:
#
#   bash .claude/scripts/selftest.sh
#
# A rule that only exists in prose is not a rule — this is where the hooks'
# promises become checks. It needs bash, git, grep, sed and mktemp; shellcheck
# and sqlite3 are used when installed and skipped (and said so) when not.
#
# Exit 0 when everything passes, 1 when anything fails.
set -u

root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "selftest: not in a git repository" >&2; exit 1; }
cd "$root" || exit 1

pass=0 fail=0
ok()   { pass=$((pass + 1)); printf '  ok    %s\n' "$1"; }
bad()  { fail=$((fail + 1)); printf '  FAIL  %s\n' "$1"; }
skip() { printf '  skip  %s\n' "$1"; }
# Each check runs in a subshell, so a check that changes folder cannot move the
# ones after it.
check() { if ( eval "$2" ) >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }

# One line, space-separated: check() evals its command, and eval reads a newline
# as the end of a command.
scripts=$(git ls-files .githooks .claude/hooks .claude/scripts | grep -v '\.md$' | tr '\n' ' ')

echo "Scripts"
for f in $scripts; do
  case "$f" in
    # Kairan's security gate is a Node module: Claude Code's hook input is JSON.
    *.mjs) if command -v node >/dev/null 2>&1; then check "$f parses" "node --check '$f'"; else skip "node not installed, $f not parsed"; fi ;;
    *) check "$f parses" "bash -n '$f'" ;;
  esac
  check "$f is executable in git" "git ls-files -s '$f' | grep -q '^100755'"
  check "$f has LF line endings" "! grep -q \$'\\r' '$f'"
done
shells=$(printf '%s\n' $scripts | grep -v '\.mjs$' | tr '\n' ' ')
if command -v shellcheck >/dev/null 2>&1; then
  # shellcheck disable=SC2086
  check "shellcheck finds no warnings" "shellcheck -S warning $shells"
else
  skip "shellcheck not installed"
fi

echo "Docs"
# The sync rule in CLAUDE.md, made checkable: every command is listed where a
# reader would look for it. Not README.md: in a cloned project that is the
# project's own file.
for c in .claude/commands/*.md; do
  name=$(basename "$c" .md)
  check "/$name is in CLAUDE.md" "grep -q '\[/$name\]' CLAUDE.md"
  [ -f ".claude/skills/$name/SKILL.md" ] && check "/$name is in AGENTS.md" "grep -q '\`/$name\`' AGENTS.md"
done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Test the working tree, not the last commit: /upgrade leaves its changes
# uncommitted and runs this to verify them. Copy every tracked and untracked
# (not ignored) file, keeping executable bits, into a fresh repository.
mkdir -p "$tmp/repo"
git ls-files -z --cached --others --exclude-standard \
  | while IFS= read -r -d '' f; do
      [ -e "$f" ] || continue
      mkdir -p "$tmp/repo/$(dirname "$f")"
      cp -p "$f" "$tmp/repo/$f"
    done
cd "$tmp/repo" || exit 1
# Someone may have committed their board.db against the advice. The hook tests
# build their own, so a copied one must not leak in.
rm -f .management/board.db .management/commits.jsonl .management/state.json
git init -q
git -c core.hooksPath=/dev/null -c user.name=selftest -c user.email=selftest@example.com \
  -c core.fileMode=true add -A >/dev/null 2>&1
git -c core.hooksPath=/dev/null -c user.name=selftest -c user.email=selftest@example.com \
  commit -q -m "selftest snapshot" >/dev/null 2>&1
git config core.hooksPath .githooks
git config user.name selftest
git config user.email selftest@example.com
git config advice.ignoredHook true

# The scratch copy may be a project /setup has already set up, with a real
# app/ and .claude/team/. Tests that need them borrow them: create what is
# missing, set aside what exists, and put everything back afterwards.
borrow_app()  { made_app=0; [ -d app ] || { mkdir app; made_app=1; }; }
return_app()  { [ "$made_app" = 1 ] && rmdir app; return 0; }
borrow_team() { [ -d .claude/team ] && mv .claude/team .claude/team.selftest-real; mkdir -p .claude/team; }
return_team() { rm -rf .claude/team; [ -d .claude/team.selftest-real ] && mv .claude/team.selftest-real .claude/team; return 0; }

echo "Git hooks"
check "a commit with no task id succeeds" "git commit -q --allow-empty -m 'plain change'"
check "post-commit appends to commits.jsonl" "[ \"\$(wc -l < .management/commits.jsonl)\" -eq 1 ]"
git commit -q --allow-empty -m "$(printf 'tab\there TSK-ABC123 ADH-3c81 "quoted"')" >/dev/null 2>&1
line=$(tail -1 .management/commits.jsonl 2>/dev/null)
check "task ids are recorded lowercase" "printf '%s' '$line' | grep -q '\"tasks\":\\[\"adh-3c81\",\"tsk-abc123\"\\]'"
check "control characters never reach commits.jsonl" "! printf '%s' \"\$(tail -1 .management/commits.jsonl)\" | grep -q \$'\\t'"
if command -v python3 >/dev/null 2>&1; then
  check "every commits.jsonl line is valid JSON" "python3 -c 'import json,sys; [json.loads(l) for l in open(sys.argv[1])]' .management/commits.jsonl"
else
  skip "python3 not installed, JSON validity not checked"
fi
printf '{"tasks":[{"ref":"tsk-111111"}]}\n' > .management/state.json
check "a known TSK id is accepted" "git commit -q --allow-empty -m 'TSK-111111 known'"
check "an unknown TSK id is rejected" "! git commit -q --allow-empty -m 'TSK-999999 unknown'"
mkdir -p .idea/epics
printf -- '- [ ] Added by /epic after the last /setup (2 pts) ^tsk-222222\n' > ".idea/epics/New Epic.md"
check "a TSK id that only exists in an epic is accepted" "git commit -q --allow-empty -m 'TSK-222222 from epic'"
rm -rf .idea/epics
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 .management/board.db "CREATE TABLE task_authored(task_id TEXT); INSERT INTO task_authored VALUES('ADH-3C81');"
  check "a known ADH id is accepted" "git commit -q --allow-empty -m 'ADH-3c81 known'"
  check "an unknown ADH id is rejected" "! git commit -q --allow-empty -m 'ADH-ffff unknown'"
else
  skip "sqlite3 not installed, ADH lookups not checked"
fi
borrow_app; borrow_team
printf 'LINT="true"\nTEST="true"\n' > .claude/team/checks.env
check "pre-push passes when the checks pass" "sh .githooks/pre-push </dev/null"
printf 'LINT="false"\n' > .claude/team/checks.env
check "pre-push blocks when a check fails" "! sh .githooks/pre-push </dev/null"
printf 'LINT="true"\nTEST="true"\nBUILD="false"\n' > .claude/team/checks.env
check "pre-push blocks when the build fails" "! sh .githooks/pre-push </dev/null"
printf 'LINT="true"\r\nTEST="true"\r\n' > .claude/team/checks.env
check "pre-push survives a checks.env with Windows line endings" "sh .githooks/pre-push </dev/null"
check ".gitattributes pins checks.env to LF" "git check-attr eol .claude/team/checks.env | grep -q 'eol: lf'"

echo "Secret scan"
scan=.claude/scripts/secret-scan.sh
# The fake secrets are assembled at run time, so this file never holds one.
fake_key="sk-""ant-api03-$(printf 'Zq9%.0s' 1 2 3 4 5 6 7 8 9 10 11 12)"
fake_pw="Rt$(printf '7kQ%.0s' 1 2 3 4 5 6)xY"
printf 'LINT="true"\n' > .claude/team/checks.env
printf 'export const ok = 1;\n' > clean.ts && git add clean.ts
check "pre-commit lets a clean change through" "git commit -q -m 'clean change'"
printf 'const k = "%s";\n' "$fake_key" > leak.ts && git add leak.ts
check "pre-commit blocks a staged API key" "! git commit -q -m 'leak'"
out=$(bash $scan 2>&1)
case "$out" in *"leak.ts:1"*) named=1 ;; *) named=0 ;; esac
case "$out" in *"$fake_key"*) shown=1 ;; *) shown=0 ;; esac
check "the scan names where a secret is, never the secret" "[ $named = 1 ] && [ $shown = 0 ]"
printf 'const k = "%s"; // secret-scan: allow\n' "$fake_key" > leak.ts && git add leak.ts
check "a line marked secret-scan: allow passes" "bash $scan"
git rm -q --cached leak.ts && rm leak.ts
printf 'X=1\n' > .env.local && git add -f .env.local
check "pre-commit blocks an .env file" "! git commit -q -m 'env file'"
git rm -q --cached .env.local && rm .env.local
mkdir -p scan-dir && printf 'ANTHROPIC_API_KEY=\n' > scan-dir/.env.example && git add scan-dir/.env.example
check "pre-commit lets .env.example through" "git commit -q -m 'document a key'"
printf '/.env.selftest\n' >> .gitignore
printf 'SELFTEST_DB_PASSWORD=%s\n' "$fake_pw" > .env.selftest
printf '// %s\n' "$fake_pw" > copied.ts && git add copied.ts
check "pre-commit blocks a value copied from a git-ignored .env file" "! git commit -q -m 'copied'"
out=$(bash $scan 2>&1)
case "$out" in *"$fake_pw"*) shown=1 ;; *) shown=0 ;; esac
check "...naming the key, never the value" "[ $shown = 0 ] && printf '%s' \"\$(bash $scan 2>&1)\" | grep -q SELFTEST_DB_PASSWORD"
git rm -q --cached copied.ts && rm copied.ts .env.selftest
git checkout -q -- .gitignore
printf 'const k = "%s";\n' "$fake_key" > leak.ts && git add leak.ts
git -c core.hooksPath=/dev/null commit -q -m 'slipped past pre-commit'
refs="refs/heads/x $(git rev-parse HEAD) refs/heads/x $(git rev-parse HEAD~1)"
check "pre-push blocks a commit that carries a secret" "printf '%s\n' '$refs' | sh .githooks/pre-push 2>&1 | grep -q 'blocked by the secret scan'"
git reset -q --soft HEAD~1 && git rm -q --cached leak.ts && rm leak.ts
refs="refs/heads/x $(git rev-parse HEAD) refs/heads/x $(git rev-parse HEAD~1)"
check "pre-push lets a clean commit through" "printf '%s\n' '$refs' | sh .githooks/pre-push"
return_team; return_app

echo "Security gate"
# Kairan's PreToolUse and SubagentStop hook: no commit or push from Claude
# without a passing review by the security-reviewer agent on Claude Opus 5.5.
if command -v node >/dev/null 2>&1; then
  gate=.claude/hooks/security-gate.mjs
  here=$(pwd -W 2>/dev/null || pwd)
  mkdir -p "$tmp/claude-config/projects/p/s/subagents"
  config=$(cd "$tmp/claude-config" && { pwd -W 2>/dev/null || pwd; })
  ask() { # ask <tool> <command>: the gate's decision, deny or allow
    node -e 'process.stdout.write(JSON.stringify({hook_event_name:"PreToolUse",tool_name:process.argv[1],tool_input:{command:process.argv[2],file_path:process.argv[2]},cwd:process.argv[3]}))' "$1" "$2" "$here" \
      | CLAUDE_PROJECT_DIR="$here" node "$gate" | grep -q '"deny"' && echo deny || echo allow
  }
  denies() { [ "$(ask "$@")" = deny ]; }
  allows() { [ "$(ask "$@")" = allow ]; }
  review() { # review <model> <final message> <tool result> <tool command>...: the reviewer finishing
    local model=$1 message=$2 result=$3 log="$tmp/claude-config/projects/p/s/subagents/agent-selftest.jsonl"
    shift 3
    : > "$log"
    for c in "$@"; do node -e 'console.log(JSON.stringify({type:"assistant",message:{model:process.argv[1],content:[{type:"tool_use",name:"Bash",input:{command:process.argv[2]}}]}}))' "$model" "$c" >> "$log"; done
    node -e 'console.log(JSON.stringify({type:"user",message:{content:[{type:"tool_result",content:process.argv[1]}]}}))' "$result" >> "$log"
    node -e 'process.stdout.write(JSON.stringify({hook_event_name:"SubagentStop",agent_type:"security-reviewer",agent_transcript_path:process.argv[1],last_assistant_message:process.argv[2]}))' "$config/projects/p/s/subagents/agent-selftest.jsonl" "$message" \
      | CLAUDE_PROJECT_DIR="$here" CLAUDE_CONFIG_DIR="$config" node "$gate" >/dev/null
  }
  handback() { # handback <report> [final message]: the same reviewer finishing through the hand-back tool, as a background agent does
    node -e 'console.log(JSON.stringify({type:"assistant",message:{model:"claude-opus-5-5",content:[{type:"tool_use",name:"SubagentHandback",input:{message:process.argv[1]}}]}}))' "$1" \
      >> "$tmp/claude-config/projects/p/s/subagents/agent-selftest.jsonl"
    node -e 'process.stdout.write(JSON.stringify({hook_event_name:"SubagentStop",agent_type:"security-reviewer",agent_transcript_path:process.argv[1],last_assistant_message:process.argv[2]}))' "$config/projects/p/s/subagents/agent-selftest.jsonl" "${2:-}" \
      | CLAUDE_PROJECT_DIR="$here" CLAUDE_CONFIG_DIR="$config" node "$gate" >/dev/null
  }
  # Everything so far counts as pushed, so only the commits below are judged.
  git update-ref refs/remotes/origin/main HEAD
  check "ordinary commands pass" "allows Bash 'git status && ls'"
  printf 'reviewed\n' > gate.txt && git add gate.txt
  check "a commit of unreviewed staged changes is refused" "denies Bash 'git commit -m change'"
  check "...also after cd" "denies Bash \"cd '$here' && git commit -m change\""
  check "...also with git -C" "denies Bash 'git -C . commit -m change'"
  check "...also from PowerShell" "denies PowerShell 'git commit -m change'"
  check "a commit that skips the hooks is refused" "denies Bash 'git commit --no-verify -m change'"
  check "a commit that stages files itself is refused" "denies Bash 'git commit -am change'"
  check "staging and committing in one command is refused" "denies Bash 'git add gate.txt && git commit -m change'"
  check "a command that touches the review records is refused" "denies Bash 'ls .git/kairan-security'"
  check "a file edit of the review records is refused" "denies Write .git/kairan-security/x"
  check "git config that moves core.hooksPath is refused" "denies Bash 'git config core.hooksPath /tmp'"
  check "an alias defined and used in one command is refused" "denies Bash \"git config alias.x 'commit --no-verify' && git x\""
  check "an alias given inline with -c is refused" "denies Bash \"git -c alias.ci='commit --no-verify' ci -m change\""
  check "GIT_ variables in front of a commit are refused" "denies Bash 'GIT_INDEX_FILE=other git commit -m change'"
  check "a file edit inside .git is refused" "denies Edit .git/config"
  check "a command that writes .git/config is refused" "denies Bash 'echo x >> .git/config'"
  check "an ordinary git config read still passes" "allows Bash 'git config --get user.name'"
  check "GIT_PAGER in front of git log still passes" "allows Bash 'GIT_PAGER=cat git log -1'"
  check "an alias set through GIT_CONFIG_ variables is refused" "denies Bash \"GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.x GIT_CONFIG_VALUE_0='commit --no-verify' git x\""
  check "git config with the setting name in a variable is refused" "denies Bash 'k=core.hooksPath; git config \$k /dev/null'"
  check "pointing core.hooksPath at .githooks, as /setup does, still passes" "allows Bash 'git config core.hooksPath .githooks'"
  check "reading core.hooksPath still passes" "allows Bash 'git config --get core.hooksPath'"
  check "a file edit of a session transcript is refused" "denies Write 'C:/Users/x/.claude/projects/p/s/subagents/agent-x.jsonl'"
  check "a command that writes a session transcript is refused" "denies Bash 'echo x >> ~/.claude/projects/p/s.jsonl'"
  check "memory notes beside the transcripts can still be written" "allows Write 'C:/Users/x/.claude/projects/p/memory/note.md'"
  fp=$(CLAUDE_PROJECT_DIR="$here" node "$gate" fingerprint | sed -n 's/^staged \([0-9a-f]\{64\}\)$/\1/p')
  pass_msg=$(printf 'VERDICT: PASS\nREVIEWED-STAGED: %s' "$fp")
  review claude-sonnet-5-5 "$pass_msg" "staged $fp" "node $gate fingerprint" "git diff --cached"
  check "a pass from a model other than Opus 5.5 is not recorded" "denies Bash 'git commit -m change'"
  review claude-opus-5-5 "$pass_msg" "staged $fp" "node $gate fingerprint"
  check "a pass that never read the staged diff is not recorded" "denies Bash 'git commit -m change'"
  review claude-opus-5-5 "$pass_msg" "staged $fp" "node $gate fingerprint" "git diff --cached"
  check "after a real pass the commit goes through" "allows Bash 'git commit -m change'"
  git config core.hooksPath /dev/null
  check "a reviewed commit is refused while core.hooksPath points away from .githooks" "denies Bash 'git commit -m change'"
  git config core.hooksPath .githooks
  git commit -q -m "reviewed change"
  check "a commit made from reviewed changes pushes with no second review" "allows Bash 'git push -u origin HEAD'"
  printf 'unreviewed\n' > gate.txt && git add gate.txt && git commit -q -m "unreviewed change"
  check "a push of an unreviewed commit is refused" "denies Bash 'git push'"
  check "a push that skips the hooks is refused" "denies Bash 'git push --no-verify'"
  printf 'handed back\n' > gate.txt && git add gate.txt
  fp=$(CLAUDE_PROJECT_DIR="$here" node "$gate" fingerprint | sed -n 's/^staged \([0-9a-f]\{64\}\)$/\1/p')
  review claude-opus-5-5 "" "staged $fp" "node $gate fingerprint" "git diff --cached"
  handback "$(printf 'VERDICT: BLOCK\nREVIEWED-STAGED: %s' "$fp")"
  check "a BLOCK handed back through the hand-back tool records nothing" "denies Bash 'git commit -m change'"
  review claude-opus-5-5 "" "staged $fp" "node $gate fingerprint"
  handback "$(printf 'Read in full with git diff --cached.\nVERDICT: PASS\nREVIEWED-STAGED: %s' "$fp")"
  check "a hand-back that only says it ran git diff --cached is not recorded" "denies Bash 'git commit -m change'"
  review claude-opus-5-5 "" "staged $fp" "node $gate fingerprint" "git diff --cached"
  handback "$(printf 'VERDICT: PASS\nREVIEWED-STAGED: %s' "$fp")" 'VERDICT: BLOCK'
  check "a BLOCK in the final message outweighs a PASS handed back" "denies Bash 'git commit -m change'"
  review claude-opus-5-5 "" "staged $fp" "node $gate fingerprint" "git diff --cached"
  handback "$(printf 'VERDICT: PASS\nREVIEWED-STAGED: %s' "$fp")"
  check "a pass handed back through the hand-back tool is recorded" "allows Bash 'git commit -m change'"
  git commit -q -m "handed-back change"
  git update-ref -d refs/remotes/origin/main
else
  skip "node not installed, the security gate not checked"
fi

# A set-up project tracks TATERU_BASE (its first /setup commits it), holding a
# SHA from its own history - stale in this scratch copy. Track a stale value
# here too, so the test runs the way a set-up project's does.
printf '%s\n' 0000000000000000000000000000000000000000 > .claude/TATERU_BASE
git add -f .claude/TATERU_BASE >/dev/null 2>&1
git commit -q -m "chore: record where the project began" >/dev/null 2>&1
git rev-parse HEAD > .claude/TATERU_BASE
# Stand-ins for tateru history that arrives later: a fetched release tag, and a
# branch on a remote whose URL names tateru (as an older project's "origin" does).
# Each on its own commit, so each exclusion is tested on its own.
git commit -q --allow-empty -m "tateru release" >/dev/null 2>&1
git tag tateru/v9.9.9 HEAD
# --soft, not --hard: TATERU_BASE is tracked, and a hard reset would put the
# committed (stale) value back over the one just written. The commits are
# empty, so --soft drops them without touching the working tree.
git reset -q --soft HEAD~1
git commit -q --allow-empty -m "tateru unreleased" >/dev/null 2>&1
git update-ref refs/remotes/upstream/main HEAD
git reset -q --soft HEAD~1
git remote add upstream https://github.com/jamesm-dev/tateru.dev.git
git commit -q --allow-empty -m "project work after the base" >/dev/null 2>&1
log=$(bash .claude/scripts/project-log.sh --format=%s 2>&1)
check "project-log.sh sees only the project's commits" "[ '$log' = 'project work after the base' ]"
printf '%s\r\n' "$(tr -d '\r\n' < .claude/TATERU_BASE)" > .claude/TATERU_BASE
check "project-log.sh survives a TATERU_BASE with Windows line endings" "[ \"\$(bash .claude/scripts/project-log.sh --format=%s)\" = 'project work after the base' ]"
borrow_app
check "project-log.sh works from app/" "[ \"\$(cd app && bash ../.claude/scripts/project-log.sh --format=%s)\" = 'project work after the base' ]"
return_app
check ".gitattributes pins TATERU_BASE to LF" "git check-attr eol .claude/TATERU_BASE | grep -q 'eol: lf'"
git tag -d tateru/v9.9.9 >/dev/null; git update-ref -d refs/remotes/upstream/main; git remote remove upstream
rm -f .claude/TATERU_BASE

echo "Claude hooks"
validator=.claude/hooks/validate-vault-note.sh
good=$(find .management/design -name '*.md' | head -1)
check "the validator passes a shipped note" "bash $validator --check '$good'"
mkdir -p .idea/notes
printf '# One\n\n# Two\n' > ".idea/notes/Broken Note.md"
check "the validator rejects a note with no frontmatter" "! bash $validator --check '.idea/notes/Broken Note.md'"
check "the session audit names the broken note" "bash .claude/hooks/vault-preflight.sh | grep -q 'Broken Note'"
rm ".idea/notes/Broken Note.md"
note() { # note <path> <body...>: a note with valid frontmatter, so only the body is under test
  t=$(basename "$1" .md)
  { printf -- '---\ntitle: %s\ncreated: 2026-01-01\nupdated: 2026-01-01\ntags: [test]\nstatus: %s\n---\n\n# %s\n\n' "$t" "$2" "$t"; shift 2; printf '%s\n' "$@"; } > "$1"
}
note ".idea/notes/Code Sample.md" seed '```bash' '# install' '#include <x>' '```'
check "a comment inside a code block is not a heading" "bash $validator --check '.idea/notes/Code Sample.md'"
note ".idea/notes/Two Headings.md" seed '# Another'
check "a real second H1 is still rejected" "! bash $validator --check '.idea/notes/Two Headings.md'"
note ".idea/notes/Wrong Heading.md" seed
sed -i.bak 's/^# Wrong Heading$/# Something Else/' ".idea/notes/Wrong Heading.md"
check "an H1 that differs from the title is rejected" "bash $validator --check '.idea/notes/Wrong Heading.md' | grep -q 'does not match the frontmatter title'"
mkdir -p .idea/epics
note ".idea/epics/Pointed.md" planned '- [ ] The document reopens after a restart (3 pts) ^tsk-4b91c2'
check "the /epic example criterion passes" "bash $validator --check '.idea/epics/Pointed.md'"
note ".idea/epics/Unpointed.md" planned '- [ ] The document reopens after a restart ^tsk-4b91c2'
note ".idea/epics/Ticked.md" planned '- [x] Saves a doc — verified by save.test.ts, a1b2c3d (3 pts) ^tsk-7f3a21'
check "a ticked criterion with evidence before the points passes" "bash $validator --check '.idea/epics/Ticked.md'"
note ".idea/epics/Trailing.md" planned '- [x] Saves a doc (3 pts) ^tsk-7f3a21 — verified by save.test.ts'
check "evidence after the block ref is rejected with a clear message" "bash $validator --check '.idea/epics/Trailing.md' | grep -q 'must end the line'"
check "a criterion with no points is rejected" "bash $validator --check '.idea/epics/Unpointed.md' | grep -q 'no points'"
rm -rf .idea/epics .idea/notes/*.md .idea/notes/*.bak
# A clean vault built here, so the project's own notes - which the session
# audit reports on separately - never decide this check.
clean="$tmp/clean"
mkdir -p "$clean/.idea" "$clean/.management"
cp -R .claude "$clean/"
cp -R .management/design "$clean/.management/"
for f in .management/README.md .management/DESIGN.md .idea/README.md; do [ -f "$f" ] && cp "$f" "$clean/$f"; done
check "the session audit passes a clean vault" "CLAUDE_PROJECT_DIR='$clean' bash .claude/hooks/vault-preflight.sh | grep -q 'satisfy the vault contract'"
borrow_app
git config --unset core.hooksPath
check "the session audit warns about unwired hooks" "bash .claude/hooks/vault-preflight.sh | grep -q 'not wired'"
git config core.hooksPath .githooks
return_app
check "the prompt hook reports the vault" "bash .claude/hooks/idea-context.sh </dev/null | grep -q 'SPECS.md'"

echo "Fresh start"
fs=.claude/scripts/fresh-start.sh
check "a fresh project passes the fresh-start check" "bash $fs --check"
check "project-log.sh needs no TATERU_BASE after a fresh start" "bash .claude/scripts/project-log.sh --format=%s | grep -q 'selftest snapshot'"
# A copy that is still tateru's: named tateru.dev, linked to tateru, and (by
# pointing TATERU_ROOT at its own first commit) carrying tateru's history.
copy="$tmp/fresh/tateru.dev"
mkdir -p "$tmp/fresh" && cp -R "$tmp/repo" "$copy"
root_sha=$(git rev-list --max-parents=0 HEAD | tail -1)
( cd "$copy" && git remote add origin https://github.com/jamesm-dev/tateru.dev.git )
check "the check names all three reasons in tateru's own copy" "cd '$copy' && [ \"\$(TATERU_ROOT=$root_sha bash $fs --check | wc -l)\" -eq 3 ]"
check "the prompt hook asks for the fresh start first" "cd '$copy' && CLAUDE_PROJECT_DIR='$copy' bash .claude/hooks/idea-context.sh </dev/null | grep -q 'fresh start needed'"
check "the session hook asks for the fresh start first" "cd '$copy' && CLAUDE_PROJECT_DIR='$copy' bash .claude/hooks/vault-preflight.sh | grep -q 'fresh start needed'"
check "fresh-start refuses to wipe the project's own commits without a yes" "cd '$copy' && ! TATERU_ROOT=$root_sha bash $fs >/dev/null 2>&1 && [ -n \"\$(git remote)\" ]"
# --keep-own-commits-lost gets past the other guard, so only the maintainer one can stop it.
check "the maintainer copy is never flagged or wiped" "cd '$copy' && git config tateru.maintainer true && bash $fs --check && ! TATERU_ROOT=$root_sha bash $fs --keep-own-commits-lost >/dev/null 2>&1 && [ -n \"\$(git remote)\" ] && git config --unset tateru.maintainer"
check "fresh-start gives the copy a new history of its own" "cd '$copy' && TATERU_ROOT=$root_sha bash $fs --keep-own-commits-lost >/dev/null && [ \"\$(git rev-list --count HEAD)\" = 1 ] && [ -z \"\$(git remote)\" ] && [ -f CLAUDE.md ]"
check "fresh-start marks every script executable in git" "cd '$copy' && ! git ls-files -s .githooks .claude/hooks .claude/scripts | grep -qv '^100755'"
check "only the folder name is left to change" "cd '$copy' && [ \"\$(bash $fs --check)\" = 'the folder is still named tateru.dev' ]"
# Run from outside the folder, as Claude Code is not inside it here: Windows will
# not rename a folder that a process is working in.
# Called by a relative path, as Claude does: the script must still find itself.
renamed=$(cd "$tmp/fresh" && bash "tateru.dev/$fs" --rename my-recipe-app 2>&1); rc=$?
[ "$rc" = 0 ] || printf '  info  the rename said: %s\n' "$(printf '%s' "$renamed" | tr '\n' ' ')"
check "renaming the folder clears the check" "[ '$rc' = 0 ] && cd '$tmp/fresh/my-recipe-app' && bash $fs --check"
check "the hooks are quiet once the start is fresh" "cd '$tmp/fresh/my-recipe-app' && ! CLAUDE_PROJECT_DIR='$tmp/fresh/my-recipe-app' bash .claude/hooks/idea-context.sh </dev/null | grep -q 'fresh start needed'"
check "CLAUDE.md makes the fresh start come first" "grep -q '^## Start with your own copy' CLAUDE.md"

echo "Workflow contracts"
check "phase status vocabulary includes verified in /shape, /setup and /ship" "grep -q 'verified' .claude/skills/shape/references/templates.md && grep -q 'only \`/ship\` sets \`done\`' .claude/skills/setup/SKILL.md && grep -q 'only \`/ship\` does this' .claude/skills/ship/SKILL.md"
check "verified is a phase status in the vault contract and state.json schema" "grep -q 'verified' .claude/skills/shared/vault-contract.md && grep -q 'in-progress | verified | done' .claude/skills/setup/references/management.md"
check "/upgrade reads tateru's tags from their own namespace" "grep -q 'refs/tags/tateru/v' .claude/skills/upgrade/SKILL.md && ! grep -qE 'checkout v<|HEAD v<' .claude/skills/upgrade/SKILL.md"
check "/upgrade installs release tags, never main" "grep -q 'never \`<up>/main\`' .claude/skills/upgrade/SKILL.md && ! grep -q 'checkout <up>/main' .claude/skills/upgrade/SKILL.md"
check "/setup moves inherited tateru tags out of the project's way" "grep -q 'git tag \"tateru/\$t\"' .claude/skills/setup/references/execution.md"
check "every Copy Deck status label is in the machine contract" "grep -q 'done · unconfirmed' .management/contract/strings.txt && grep -q 'verified · not shipped' .management/contract/strings.txt"
if command -v python3 >/dev/null 2>&1; then
  for f in .management/contract/fixtures/*.json .management/contract/fixtures/*/*.json; do
    check "$f is valid JSON" "python3 -c 'import json,sys; json.load(open(sys.argv[1]))' '$f'"
  done
fi
check "/setup never asks again about a rejected agent completion" "grep -q 'rejected_at IS NULL' .claude/skills/setup/SKILL.md"
check "board.db stays local: ignored with its WAL files" "git check-ignore -q .management/board.db && git check-ignore -q .management/board.db-wal"
for f in .claude/skills/*/SKILL.md .claude/commands/decide.md .claude/commands/explain.md .claude/agents/project-manager.md; do
  check "$f follows the plain-language contract" "grep -q 'plain-language.md' '$f'"
done
check "CLAUDE.md treats a clone as the person's own project" "grep -q 'build their own app with it' CLAUDE.md && grep -q 'tateru.maintainer' CLAUDE.md"
check "/setup builds in the clone, after the fresh start" "grep -q '^\*\*Build here — after the fresh start.\*\*' .claude/skills/setup/SKILL.md"
check "/setup's first run checks scripts are executable in git" "grep -q '100755' .claude/skills/setup/references/execution.md"
check "no skill tells Claude to delete a vault note" "! grep -rniE 'delete(s)? the note' .claude/skills .claude/commands .claude/agents"
if [ -d "$root/app" ]; then
  # /setup has run: it replaces the block, so the markers must be gone.
  check "CLAUDE.md has /setup's Stack and commands, not the before-setup block" "! grep -q 'tateru:before-setup' CLAUDE.md && grep -q '^## Stack and commands' CLAUDE.md"
else
  check "CLAUDE.md marks the before-setup block for /setup to replace" "grep -q '<!-- tateru:before-setup -->' CLAUDE.md && grep -q '<!-- /tateru:before-setup -->' CLAUDE.md"
fi
git remote add origin https://github.com/jamesm-dev/tateru.dev.git 2>/dev/null
up=$(git remote -v | awk '/jamesm-dev\/tateru\.dev/ { print $1; exit }')
check "/upgrade finds the tateru remote when it is called origin" "[ '$up' = origin ]"
git remote remove origin 2>/dev/null

ver=$(tr -d '[:space:]' < .claude/TATERU_VERSION 2>/dev/null)
top=$(sed -n 's/^## \([0-9][0-9.]*\) .*/\1/p' .claude/CHANGELOG.md 2>/dev/null | head -1)
check "TATERU_VERSION matches the newest changelog release ($ver)" "[ -n '$ver' ] && [ '$ver' = '$top' ]"
check "release-notes.sh builds the description for $ver" "bash .claude/scripts/release-notes.sh '$ver' | grep -q 'compare/v'"
check "release-notes.sh builds a v$ver title" "bash .claude/scripts/release-notes.sh '$ver' --title | grep -q '^v$ver'"
check "release-notes.sh refuses a version with no changelog entry" "! bash .claude/scripts/release-notes.sh 99.99.99 >/dev/null 2>&1"
check "the release workflow only runs in tateru's own repository" "grep -q \"github.repository == 'jamesm-dev/tateru.dev'\" .github/workflows/release.yml"

echo "Scripts that need a built app"
if grep -qv '^[[:space:]]*\(#\|$\)' .management/contract/sources.txt 2>/dev/null; then
  skip "a dashboard is built here; /setup runs dashboard-conformance against it"
else
  bash .claude/scripts/dashboard-conformance.sh >/dev/null 2>&1
  check "dashboard-conformance exits 2 with nothing built" "[ $? -eq 2 ]"
fi

echo
echo "selftest: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
