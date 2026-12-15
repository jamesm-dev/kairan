#!/usr/bin/env node
// Kairan's security gate: Claude does not commit or push anything that has not
// passed a security review by the security-reviewer agent, on Claude Opus 5.5.
//
// Claude Code runs this file for two hook events (see .claude/settings.json), and
// the reviewer runs it once by hand:
//
//   PreToolUse    before every shell command and file write Claude makes. A git
//                 commit is refused until the staged changes have passed review; a
//                 git push until every commit it would send has. Commands that skip
//                 git's own hooks, or touch the review records, are refused outright.
//   SubagentStop  when the security-reviewer agent finishes. Its pass is recorded
//                 only if its verdict is PASS, every reply came from Claude Opus 5.5,
//                 and its own tool calls show it read what it names.
//   fingerprint   `node .claude/hooks/security-gate.mjs fingerprint` prints what a
//                 review has to cover. The reviewer quotes it in its verdict.
//
// A change is known by a hash of its diff. A commit made from reviewed staged
// changes therefore needs no second review to be pushed, and any edit after a
// review needs a new one. Passes live in .git/kairan-security/, never in history.
//
// Everything that is not a commit or a push of this repository passes straight
// through. A commit or push the gate cannot judge is refused, with the reason.
// Against someone with their own terminal it is no wall; git's pre-commit and
// pre-push hooks (.claude/scripts/secret-scan.sh) are the floor for everyone.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REVIEWER = 'security-reviewer';
const MODEL = 'claude-opus-5-5';
const RECORDS = 'kairan-security';
// One spelling of a diff, so the same change always hashes the same, staged or committed.
const DIFF = ['--binary', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/'];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function git(cwd, args, { buffer = false, input } = {}) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: buffer ? 'buffer' : 'utf8',
    maxBuffer: 1024 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
}

// ---- What a change is ------------------------------------------------------

function stagedFingerprint(cwd) {
  const diff = git(cwd, ['diff', '--cached', ...DIFF], { buffer: true });
  return diff.length ? sha256(diff) : null;
}

function commitFingerprint(cwd, sha) {
  const parents = git(cwd, ['rev-list', '--parents', '-n', '1', sha]).trim().split(/\s+/).slice(1);
  const base = parents[0] ?? git(cwd, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }).trim();
  const diff = git(cwd, ['diff', ...DIFF, base, sha], { buffer: true });
  return diff.length ? sha256(diff) : null;
}

function unpushed(cwd, revs) {
  const out = git(cwd, ['rev-list', '--reverse', ...revs, '--not', '--remotes']).trim();
  return out ? out.split(/\s+/) : [];
}

const commonDir = (cwd) => path.resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']).trim());
const recordsDir = (cwd) => path.join(commonDir(cwd), RECORDS);
const passed = (cwd, fp) => fp === null || fs.existsSync(path.join(recordsDir(cwd), fp));

function recordPass(cwd, fp, what) {
  const dir = recordsDir(cwd);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fp), JSON.stringify({ what, model: MODEL, at: new Date().toISOString() }) + '\n');
}

const sameDir = (a, b) => {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};
const remoteUrls = (cwd) =>
  new Set(git(cwd, ['remote', '-v']).split('\n').map((l) => l.split(/\s+/)[1]).filter(Boolean));

// The gate guards this repository: its own checkout and worktrees, and any other
// clone that pushes to the same remote.
function guarded(project, dir) {
  try {
    if (sameDir(commonDir(project), commonDir(dir))) return true;
    const ours = remoteUrls(project);
    return [...remoteUrls(dir)].some((u) => ours.has(u));
  } catch {
    return false; // not a git repository: git itself will refuse the command
  }
}

// ---- Reading a shell command -------------------------------------------------
// Not a shell. Where it is unsure it guesses toward "this is a commit or a push":
// a wrong guess costs one extra review, never a skipped one.

function splitTop(src, ps) {
  const parts = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
      else if (c === (ps ? '`' : '\\') && quote === '"') cur += src[++i] ?? '';
      continue;
    }
    if (c === "'" || c === '"') { quote = c; cur += c; continue; }
    if (c === (ps ? '`' : '\\')) { cur += c + (src[++i] ?? ''); continue; }
    if (c === '$' && src[i + 1] === '(') { parts.push(cur); cur = ''; i++; continue; }
    if (';&|\n\r(){}'.includes(c) || (!ps && c === '`')) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

// Top-level commands, plus whatever runs inside $( ) and backticks, even in quotes.
function splitCommands(src, ps) {
  const parts = splitTop(src, ps);
  for (const m of src.matchAll(/\$\(/g)) parts.push(...splitTop(src.slice(m.index + 2), ps));
  if (!ps) for (const m of src.matchAll(/`([^`]*)`/g)) parts.push(...splitTop(m[1], ps));
  return parts.map((s) => s.trim()).filter(Boolean);
}

function tokenize(seg, ps) {
  const out = [];
  let cur = '';
  let started = false;
  let quote = null;
  const esc = ps ? '`' : '\\';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === esc && quote === '"' && i + 1 < seg.length) cur += seg[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; started = true; continue; }
    if (c === esc && i + 1 < seg.length) { cur += seg[++i]; started = true; continue; }
    if (/\s/.test(c)) { if (started) out.push(cur); cur = ''; started = false; continue; }
    cur += c;
    started = true;
  }
  if (started) out.push(cur);
  return out;
}

function resolveDir(cwd, target) {
  if (!target || target === '-' || target.includes('$')) return cwd;
  let t = target.replace(/^~(?=$|[\\/])/, os.homedir());
  if (process.platform === 'win32') t = t.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  return path.resolve(cwd, t);
}

const CD = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);
const HARMLESS = new Set(['echo', 'printf', 'true', ':', 'pwd', 'write-output', 'write-host']);
const LAUNCHERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'eval', 'exec', 'xargs', 'env', 'command', 'builtin', 'nohup', 'nice', 'time', 'timeout', 'sudo', 'doas', 'wsl', 'invoke-expression', 'iex', 'start-process']);
// git commands that change neither the index nor the commits on any branch.
const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'cat-file', 'describe', 'shortlog', 'blame', 'grep', 'help', 'version', 'var', 'for-each-ref', 'symbolic-ref', 'check-ignore', 'check-attr', 'name-rev', 'merge-base', 'fetch', 'remote', 'config', 'branch', 'tag', 'reflog', 'whatchanged', 'count-objects', 'fsck']);

function parseGit(args, cwd) {
  let i = 0;
  let dir = cwd;
  let hooksOff = false;
  let otherRepo = false;
  while (i < args.length && args[i].startsWith('-')) {
    const [name, value] = args[i].split(/=(.*)/s);
    if (name === '-C') { dir = resolveDir(dir, args[i + 1]); i += 2; continue; }
    if (name === '-c') { if (/^core\.hookspath=/i.test(args[i + 1] ?? '')) hooksOff = true; i += 2; continue; }
    if (name === '--config-env') { if (/^core\.hookspath=/i.test(value ?? args[i + 1] ?? '')) hooksOff = true; i += value === undefined ? 2 : 1; continue; }
    if (name === '--git-dir' || name === '--work-tree') { otherRepo = true; i += value === undefined ? 2 : 1; continue; }
    if (['--namespace', '--super-prefix', '--exec-path', '--attr-source'].includes(name) && value === undefined) { i += 2; continue; }
    i++;
  }
  let sub = args[i];
  let rest = args.slice(i + 1);
  // An alias such as `git ci` is the command it stands for.
  if (sub && !['commit', 'push'].includes(sub) && !READ_ONLY_GIT.has(sub)) {
    let alias = '';
    try { alias = git(dir, ['config', '--get', `alias.${sub}`]).trim(); } catch { /* no alias */ }
    if (alias.startsWith('!')) return { shell: alias.slice(1), dir };
    if (alias) { const words = tokenize(alias, false); sub = words[0]; rest = [...words.slice(1), ...rest]; }
  }
  return { sub, rest, dir, hooksOff, otherRepo };
}

// Every git commit and git push in a command, with what runs before it.
function findOps(command, ps, cwd, depth = 0) {
  const ops = [];
  let dir = cwd;
  let before = 'clean'; // 'clean' | 'commit' (only gated commits so far) | 'other'
  for (const seg of splitCommands(command, ps)) {
    let words = tokenize(seg, ps);
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || words[0] === '&' || words[0] === '.')) words = words.slice(1);
    if (!words.length) continue;
    const head = path.basename(words[0]).toLowerCase().replace(/\.exe$/, '');
    if (CD.has(head)) { dir = resolveDir(dir, words.find((w, k) => k > 0 && !w.startsWith('-'))); continue; }
    if (HARMLESS.has(head)) continue;
    if (head === 'git') {
      const g = parseGit(words.slice(1), dir);
      if (g.shell !== undefined) {
        const inner = depth < 3 ? findOps(g.shell, false, g.dir, depth + 1) : [];
        ops.push(...inner.map((op) => ({ ...op, before: before === 'clean' ? op.before : 'other' })));
        before = 'other';
        continue;
      }
      if (g.sub === 'commit' || g.sub === 'push') {
        ops.push({ kind: g.sub, args: g.rest, dir: g.dir, hooksOff: g.hooksOff, otherRepo: g.otherRepo, before });
        if (g.sub === 'commit' && before === 'clean') before = 'commit';
        else if (g.sub !== 'push') before = 'other';
        continue;
      }
      if (!READ_ONLY_GIT.has(g.sub)) before = 'other';
      continue;
    }
    if (LAUNCHERS.has(head) && depth < 3) {
      // `bash -c "git push"`, `xargs git commit`, `timeout 60 git push`, ...
      const rest = words.slice(1);
      const inner = [];
      for (const w of rest) if (/\s/.test(w)) inner.push(...findOps(w, ps, dir, depth + 1));
      const tail = rest.slice(rest.findIndex((w) => !w.startsWith('-') && !/^\d+[smhd]?$/.test(w) && !/^[A-Za-z_]\w*=/.test(w)));
      if (tail.length) inner.push(...findOps(tail.join(' '), ps, dir, depth + 1));
      ops.push(...inner.map((op) => ({ ...op, before: 'other' })));
    }
    before = 'other';
  }
  return ops;
}

// ---- Judging a commit and a push --------------------------------------------

const COMMIT_ARG = new Set(['-m', '-F', '-c', '-C', '-t', '--message', '--file', '--template', '--reuse-message', '--reedit-message', '--author', '--date', '--cleanup', '--fixup', '--squash', '--trailer']);
const COMMIT_STAGES = new Set(['--all', '--include', '--only', '--interactive', '--patch', '--pathspec-from-file']);

function readCommit(args) {
  const r = { noVerify: false, stages: false };
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t === '--') { if (i + 1 < args.length) r.stages = true; break; }
    if (t.startsWith('--')) {
      const name = t.split('=')[0];
      if (name === '--no-verify') r.noVerify = true;
      if (COMMIT_STAGES.has(name)) r.stages = true;
      if (COMMIT_ARG.has(name) && !t.includes('=')) i++;
      continue;
    }
    if (t.startsWith('-') && t.length > 1) {
      for (let j = 1; j < t.length; j++) {
        const c = t[j];
        if (c === 'n') r.noVerify = true;
        if ('aiop'.includes(c)) r.stages = true;
        if ('mFcCt'.includes(c)) { if (j === t.length - 1) i++; break; }
        if ('uS'.includes(c)) break;
      }
      continue;
    }
    r.stages = true; // a file name: commits files the review never saw staged
  }
  return r;
}

const PUSH_ARG = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

function readPush(args) {
  const r = { noVerify: false, dryRun: false, deletes: false, all: false, tags: false, refs: [] };
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t === '--') { words.push(...args.slice(i + 1)); break; }
    if (t.startsWith('--')) {
      const name = t.split('=')[0];
      if (name === '--no-verify') r.noVerify = true;
      if (name === '--dry-run') r.dryRun = true;
      if (name === '--delete') r.deletes = true;
      if (['--all', '--mirror', '--branches'].includes(name)) r.all = true;
      if (name === '--tags') r.tags = true;
      if (PUSH_ARG.has(name) && !t.includes('=')) i++;
      continue;
    }
    if (t.startsWith('-') && t.length > 1) {
      if (t.includes('n')) r.dryRun = true;
      if (t.includes('d')) r.deletes = true;
      if (/[o]$/.test(t)) i++;
      continue;
    }
    words.push(t);
  }
  for (const spec of words.slice(1)) {
    const src = spec.replace(/^\+/, '').split(':')[0];
    if (!src) continue; // ":branch" deletes a remote branch and sends nothing
    if (src.includes('*')) r.all = true;
    else r.refs.push(src);
  }
  return r;
}

function judge(op, project) {
  const what = `git ${op.kind}`;
  if (op.hooksOff || (op.kind === 'commit' ? readCommit(op.args).noVerify : readPush(op.args).noVerify)) {
    return `this ${what} skips git's own hooks (--no-verify, -n or core.hooksPath), and those hooks scan for secrets. Run it without that.`;
  }
  if (op.otherRepo) return `${what} with --git-dir or --work-tree is not something the gate can check. Run it from inside the repository instead.`;
  if (!guarded(project, op.dir)) return null;

  if (op.kind === 'commit') {
    if (op.before !== 'clean') {
      return 'a git commit has to run on its own, after nothing but cd or read-only git commands, so that the review covers exactly what it records. Stage in one command, get the review, then commit in the next.';
    }
    if (readCommit(op.args).stages) {
      return 'this git commit stages files itself (-a, --include, --only, --patch, --interactive, --pathspec-from-file or file names), so no review could have covered them. Stage with git add, get the security review, then run git commit without those.';
    }
    if (passed(op.dir, stagedFingerprint(op.dir))) return null;
    return 'the staged changes have not passed a security review. Ask the security-reviewer agent to review the staged changes (it runs on Claude Opus 5.5), fix anything it finds, then run this git commit again on its own. Changing what is staged after the review needs a new review.';
  }

  const p = readPush(op.args);
  if (p.dryRun || p.deletes) return null; // sends nothing
  if (op.before === 'other') {
    return 'a git push has to run on its own, after nothing but cd, read-only git commands or a reviewed git commit, so that the review covers exactly what it sends. Split this command.';
  }
  const revs = p.all ? ['--branches'] : p.refs.length ? p.refs : ['HEAD'];
  if (p.tags) revs.push('--tags');
  const waiting = unpushed(op.dir, revs).filter((sha) => !passed(op.dir, commitFingerprint(op.dir, sha)));
  if (!waiting.length) return null;
  const list = waiting.slice(0, 10).map((sha) => '  ' + git(op.dir, ['log', '-1', '--format=%h %s', sha]).trim()).join('\n');
  const more = waiting.length > 10 ? `\n  ... and ${waiting.length - 10} more` : '';
  return `${waiting.length} commit(s) this push would send have not passed a security review:\n${list}${more}\nAsk the security-reviewer agent to review the unpushed commits (it runs on Claude Opus 5.5), fix anything it finds, then push again.`;
}

// ---- The three jobs ----------------------------------------------------------

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Kairan security gate: ${reason}` }
  }));
}

function beforeTool(input, project) {
  const tool = input.tool_name;
  const ti = input.tool_input ?? {};
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const file = String(ti.file_path ?? ti.notebook_path ?? '');
    if (file.toLowerCase().includes(RECORDS)) deny('review records are written by the gate itself, never by a file edit.');
    return;
  }
  if (tool !== 'Bash' && tool !== 'PowerShell') return;
  const command = String(ti.command ?? '');
  if (!/git|kairan-security|subagentstop/i.test(command)) return;
  if (command.toLowerCase().includes(RECORDS) || (/security-gate/i.test(command) && /subagentstop/i.test(command))) {
    deny('review records are written by the gate itself, never by a command.');
    return;
  }
  let ops;
  try {
    ops = findOps(command, tool === 'PowerShell', input.cwd || project);
  } catch (e) {
    if (/\bgit\b[\s\S]*\b(commit|push)\b/.test(command)) deny(`could not read this command (${e.message}), so it cannot let a commit or push through. Run the git commit or git push on its own.`);
    return;
  }
  for (const op of ops) {
    let reason;
    try {
      reason = judge(op, project);
    } catch (e) {
      reason = `could not check this git ${op.kind}: ${String(e.message).split('\n')[0]}`;
    }
    if (reason) { deny(reason); return; }
  }
}

function afterReviewer(input, project) {
  if (input.agent_type !== REVIEWER) return;
  const say = (text) => process.stdout.write(JSON.stringify({ systemMessage: `Security review: ${text}` }));
  const msg = String(input.last_assistant_message ?? '');
  const field = (name) => msg.match(new RegExp(`^[*_\`\\s]*${name}[*_\`\\s]*:[*_\`\\s]*(.*)$`, 'im'))?.[1] ?? null;
  const verdict = field('VERDICT');
  if (!verdict || !/^PASS\b/i.test(verdict) || /VERDICT[^\n]*BLOCK/i.test(msg)) { say('not passed, so nothing was recorded.'); return; }

  const transcript = String(input.agent_transcript_path ?? '');
  const home = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  const inside = path.relative(home, path.resolve(transcript || '.'));
  if (!transcript || inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(transcript)) {
    say('passed, but its transcript could not be found, so the pass was not recorded.');
    return;
  }
  const entries = fs.readFileSync(transcript, 'utf8').split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
  const models = new Set(entries.filter((e) => e.type === 'assistant').map((e) => e.message?.model).filter((m) => m && !m.startsWith('<')));
  if (!models.size || [...models].some((m) => !m.startsWith(MODEL))) {
    say(`ran on ${[...models].join(', ') || 'an unknown model'}, not ${MODEL}, so the pass was not recorded.`);
    return;
  }
  const uses = [];
  const results = [];
  for (const e of entries) {
    for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
      if (c.type === 'tool_use') uses.push(JSON.stringify(c.input ?? {}));
      if (c.type === 'tool_result') results.push(typeof c.content === 'string' ? c.content : JSON.stringify(c.content ?? ''));
    }
  }
  const ran = (re) => uses.some((s) => re.test(s));
  const saw = (text) => results.some((s) => s.toLowerCase().includes(text));

  const recorded = [];
  const missed = [];
  const staged = field('REVIEWED-STAGED')?.match(/\b[0-9a-f]{64}\b/i)?.[0].toLowerCase();
  if (staged) {
    if (saw(staged) && ran(/git[^"]*diff[^"]*--(cached|staged)/)) { recordPass(project, staged, 'staged changes'); recorded.push('the staged changes'); }
    else missed.push('the staged changes (it must run the fingerprint and git diff --cached itself)');
  }
  const commits = [...(field('REVIEWED-COMMITS') ?? '').matchAll(/\b[0-9a-f]{40}(?:[0-9a-f]{24})?\b/gi)].map((m) => m[0].toLowerCase());
  const looked = ran(/git[^"]*\b(show|log|diff)\b/);
  for (const sha of commits) {
    try {
      if (!saw(sha) || !looked) throw new Error('it must list the commits with the fingerprint and read them with git itself');
      git(project, ['cat-file', '-e', `${sha}^{commit}`]);
      const fp = commitFingerprint(project, sha);
      if (fp) recordPass(project, fp, `commit ${sha}`);
      recorded.push(sha.slice(0, 7));
    } catch (e) {
      missed.push(`${sha.slice(0, 7)} (${String(e.message).split('\n')[0]})`);
    }
  }
  if (!staged && !commits.length) { say('passed, but named nothing it reviewed (REVIEWED-STAGED or REVIEWED-COMMITS), so nothing was recorded.'); return; }
  say(`passed on ${MODEL}. Recorded: ${recorded.join(', ') || 'nothing'}.${missed.length ? ` Not recorded: ${missed.join('; ')}.` : ''}`);
}

function fingerprint(refs, project) {
  const out = ['Kairan security gate: what this review has to cover'];
  const staged = stagedFingerprint(project);
  out.push(staged ? `staged ${staged}` : 'staged none (nothing is staged)');
  const shas = unpushed(project, refs.length ? refs : ['HEAD']);
  if (!shas.length) out.push('commits none (nothing unpushed)');
  for (const sha of shas) {
    const done = passed(project, commitFingerprint(project, sha)) ? ' [already passed]' : '';
    out.push(`commit ${sha} ${git(project, ['log', '-1', '--format=%s', sha]).trim()}${done}`);
  }
  console.log(out.join('\n'));
}

const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
if (process.argv[2] === 'fingerprint') {
  fingerprint(process.argv.slice(3), project);
} else {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input = null;
  try { input = JSON.parse(raw); } catch { /* not hook input: nothing to judge */ }
  if (input?.hook_event_name === 'PreToolUse') beforeTool(input, input.cwd && !process.env.CLAUDE_PROJECT_DIR ? input.cwd : project);
  else if (input?.hook_event_name === 'SubagentStop') {
    try { afterReviewer(input, project); } catch (e) {
      process.stdout.write(JSON.stringify({ systemMessage: `Security review: the pass could not be recorded (${String(e.message).split('\n')[0]}).` }));
    }
  }
}
process.exit(0);
