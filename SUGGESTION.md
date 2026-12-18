# Suggestions for tateru, from building Kairan

Kairan was started from tateru v0.5.0 on 2026-12-15 and built with it from an empty folder. By
2026-12-18 it had 39 merged pull requests, 22 epics, 153 tasks (69 done), 27 decision records, and
757 unit and 351 browser tests. It was built on a Windows 11 laptop (Git Bash and PowerShell), with a
private GitHub repository on GitHub Free.

Every suggestion below comes from something that actually happened in that work. Each says what
happened, then what tateru could change. The file names are tateru's own.

## If you only do five things

1. Ship a board refresh that runs after every change, not only in `/setup` (1 to 3).
2. Have the pre-push hook test the commit being pushed, not the working folder (7).
3. Keep each test report per commit, and make `board.db` rebuildable (4).
4. Ask about the CI budget in `/setup`, and skip docs-only pull requests by default (10).
5. Validate vault notes at commit time, not only when Claude's Write or Edit tool touches them (14).

## Keeping `.management/` current

**1. Nothing updates the board between `/setup` runs.**
`/work-on` says finished criteria "are ticked in the epic by the next `/setup`", and
`setup/references/management.md` regenerates `.management/` "on every `setup` run". But `/setup`
builds a whole phase, so in the middle of a phase it never runs. On 2026-12-17 Kairan's board still
said 41 of 115 tasks, 11 merged pull requests behind. Since then every merge has needed a separate
refresh pull request done by hand. The owner has now made "`.management/` always matches the code"
a project rule.
*Suggestion:* a `/sync` command, or a closing step of `/work-on`, that ticks the criteria the change
finished (with its test evidence) and regenerates the board in the same pull request. Then "the
board is behind" stops being a state the project can be in.

**2. Every session wrote its own generator.**
Nothing in `.claude/scripts/` regenerates `state.json`, `BOARD.md`, `PROGRESS.md`, `BLOCKERS.md`, the
CHANGELOG entry or `board.db`. Kairan's sessions kept rewriting that script in temporary folders
that a reboot can clear: one session alone reached `board-generate-7.mjs` and `board-sync-6.mjs`.
*Suggestion:* ship one deterministic, tested `.claude/scripts/board-refresh` that `/setup`, `/sync`
and the project-manager agent all call. `dashboard-conformance.sh` already checks its output.

**3. Three generator bugs that a shipped script would fix once.**
- The INDEX epic table (tasks and points per epic) is checked, not written, so it had to be fixed
  by hand each time an epic gained a task.
- A second refresh on the same day added no CHANGELOG entry, because one already had that date's
  heading.
- When reading JUnit XML, a test-name pattern `/ ?name="/` matched inside `classname=` first. For
  several runs every Vitest row in `board.db` got the wrong name and was linked to no task. The two
  oldest runs could not be repaired, because their reports were gone.

**4. The evidence is thrown away.**
The pre-push `TRAIL` only checks that `reports/*.xml` exist, and the next run overwrites them.
`board.db` is git-ignored and cannot be rebuilt, so Kairan copies the reports by hand into a folder
per commit and backs up `board.db` before every sync.
*Suggestion:* have pre-push archive the reports under the pushed commit's SHA (for example
`.git/tateru-reports/<sha>/`). Make `board.db` rebuildable from `commits.jsonl`, that archive and
`gh pr list`.

**5. Published pages drift silently.**
The owner keeps pages outside the repository (a public spec page and an explainer on claude.ai) that
describe what `.idea/` says. Nothing in tateru knows they exist, so only memory keeps them in step.
*Suggestion:* a small registry, such as `.idea/PAGES.md`, listing each published document and the
notes it mirrors. The `UserPromptSubmit` hook could name it whenever those notes change.

**6. A follow-up board commit races the merge.**
On 2026-12-18 the owner merged a feature pull request while its board commit was still being pushed.
The commit had to be rebuilt on a new branch. Carrying the board update inside the feature pull
request (1) removes the race.

## Checks at push and on GitHub

**7. The pre-push hook tests the working folder, not the commit being pushed.**
It runs `cd app && sh -c "$TEST"` on whatever is on disk. Uncommitted edits can make a red commit
pass, or a green commit fail. Kairan pushes from a separate clean worktree to avoid this.
*Suggestion:* run the checks in a temporary worktree checked out at the pushed SHA, or at least
refuse when the tree has uncommitted changes under `app/`.

**8. The full suite at every push is slow and noisy on Windows.**
Kairan's pre-push takes about 11 minutes (lint, types, build, 757 unit tests, 351 browser tests
including WebKit). WebKit on Windows times out under load. Six unrelated iPhone tests failed once
while another job was running alongside, and passed when retried alone.
*Suggestion:* a lock that warns when another check run is going, a documented one-retry policy for
a failure on a push that didn't touch the app, and a `checks.env` option to keep browser tests
for CI once CI exists.

**9. A changed lockfile is not checked at push.**
Pre-push never runs `install --frozen-lockfile`, so a manifest and lockfile that disagree pass until
someone installs. Kairan's security reviewer raised this.
*Suggestion:* run the install check whenever the manifest or lockfile is in the pushed commits.

**10. `/setup` assumed GitHub Actions costs nothing.**
The workflow `/setup` generated ran on every push and every pull request. On a private repository
under GitHub Free, the account's billing hold stopped every job, so every pull request showed a red
mark that meant nothing (2026-12-17). Kairan removed its workflows (ADR-0025). It then brought them
back for pull requests that change the app only, with docs skipped, which about halves the minutes
(ADR-0027).
*Suggestion:* ask about the CI budget in `/setup`. Default to `pull_request` only, with path
filters that skip `.idea/`, `.management/`, `.claude/` and root Markdown. Explain the billing hold.
On the board, record a job GitHub never started as "no checks", not as "failing".

**11. The self-test needs `python3`, which Windows fakes.**
`selftest.sh` checks JSON with `python3` in five places. On Windows, `python3` is the Microsoft Store
shortcut, so seven checks fail for no reason. Pointing at a real Python by `PATH` also breaks if the
folder is written `C:/...`, because the drive colon splits `PATH`.
*Suggestion:* check JSON with `node`, which tateru's projects already need, or detect the Store
shortcut and say so plainly.

## Windows and line endings

**12. CRLF notes are easy to break.**
On Windows, git checks `.idea/` and `.management/` notes out with CRLF line endings.
`.gitattributes` pins only shell scripts, hooks, `checks.env` and `TATERU_BASE`. A Git Bash `sed -i` stripped every
CR from two notes while other notes kept theirs, and nothing flagged it.
*Suggestion:* pin the vault to one ending (`.idea/** text eol=lf`, and the same for
`.management/`), and have the validator report mixed line endings.

## The vault

**13. The filename limit is vague, and only checked after writing.**
The contract says filenames should be "under ~60 chars". The validator refuses anything over 60
characters, but only after the file is written. ADR-0027's first name was refused that way.
*Suggestion:* state the exact limit in `vault-contract.md`, and have `/decide` and `/epic` check
the name before they write.

**14. Notes written by scripts skip the validator.**
`validate-vault-note.sh` runs on `PostToolUse` for Write and Edit. A note written by a script, such
as the board generator through `node`, is never checked. Kairan runs `--check` by hand after every
refresh.
*Suggestion:* run the validator on every staged note in `.idea/` and `.management/` in the
`pre-commit` hook. Today that hook only runs the secret scan.

## Security

**15. Kairan built a security gate; tateru could offer one.**
Kairan added a `PreToolUse` and `SubagentStop` gate, `security-gate.mjs`, plus a `security-reviewer`
agent on Claude Opus. The gate refuses a commit or push until the reviewer has passed exactly the
staged changes. It caught real problems before they were committed, including a lock-order
deadlock in account deletion, and a deleted person's text kept after a clash.
Lessons for anyone building one:
- The gate could not parse `git push ... 2>&1` and refused it.
- The verdict recorder did not record a passing report whose verdict line contained the word
  "blocks". Read the verdict from a fixed final line, and let a refusal anywhere in the report
  outweigh a pass.
- It must refuse `GIT_*` environment overrides, so the commit identity is passed with `git -c`.

*Suggestion:* offer the gate as an optional module in `/setup`.

**16. `/upgrade` cannot tell the project's own `.claude/` files from tateru's.**
Kairan's CLAUDE.md has to warn that `/upgrade` "counts these files as tateru's: keep them when it
asks". Kairan also removed `selftest.yml` on purpose (ADR-0025), and has to remember to decline it if
`/upgrade` offers it back.
*Suggestion:* a manifest of project-owned paths under `.claude/` and `.github/` that `/upgrade`
leaves alone, and a record of files the project deliberately removed.

## Working with the person

**17. Standing preferences that could be defaults.**
Kairan's owner gave the same instructions more than once. Each could be a tateru default:
- **Pull request titles** in Conventional Commits form (`feat:`, `fix:`, `docs:`, `ci:`).
- **Dependent pull requests** linked as a GitHub stack, so they merge in order. The gate-safe way
  is a plain `git push`, so the security review and git's own checks run, then
  `gh stack link --base develop <PR numbers>`. Never `gh stack push` or `gh stack submit`: Kairan's
  gate does not recognise them as pushes.
- **Timing:** a "you can try it at …" estimate first, then quiet until it can be tried or something
  is stuck.
- **Documents:** every document that describes the project is updated in the same piece of work.

**18. The hard-won lessons live outside the repository.**
How to push safely, the WebKit timing faults, the CRLF trap and the board method are all in Claude's
memory on one laptop. Another computer, or another person, starts without them.
*Suggestion:* a committed `.claude/team/lessons.md`, or a "Pitfalls" section in `stack.md`, that
skills add to when something bites and that the context hook points at.

**19. The `commit-msg` hint nags commits that have no task.**
Every `ci:` and `docs:` commit gets "no task reference in this commit message".
*Suggestion:* stay quiet for those prefixes, or accept a `Task: none` trailer.

## What worked well

- **The `.idea/` vault and decision records** gave every later session the reason behind a choice.
  When the owner reversed a decision, the old record was amended with a link, not lost.
- **The plain-language contract** kept questions answerable by someone who isn't a developer.
- **The holdout rule** for the clash checker's test set, and the secret scan in both git hooks.
- **`dashboard-conformance.sh`** (296 checks) made regenerating the board safe to repeat.
