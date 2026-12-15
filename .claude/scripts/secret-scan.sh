#!/usr/bin/env bash
# Secret scan: keeps keys, passwords and connection strings out of git history.
#
#   bash .claude/scripts/secret-scan.sh            the staged changes (the pre-commit hook)
#   bash .claude/scripts/secret-scan.sh <rev>...   those commits, messages included (pre-push)
#
# It blocks when the changes would add:
#   - a secret file: an .env file other than .env.example and .env.test, a private
#     key or key store, a cloud credentials file;
#   - a line that looks like a known kind of secret: a private key, an Anthropic,
#     Supabase, GitHub, AWS, Google, Slack, Stripe, Netlify or npm key, a JSON web
#     token, a hard-coded password, or a connection string with a real password;
#   - a value copied from one of this checkout's git-ignored .env files.
#
# It names the file, the line and the kind of secret, never the secret itself. A
# line that only looks like a secret (a made-up value in a test) can carry the
# comment "secret-scan: allow", which the security review then sees.
#
# This is the deterministic floor under Kairan's security review: it needs no
# network and no AI, and it runs for every commit, whoever makes it.
#
# Exit 0 clean, 1 found something, 2 could not run.
set -u

root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "secret-scan: not in a git repository" >&2; exit 2; }
cd "$root" || exit 2
tmp=$(mktemp -d 2>/dev/null) || { echo "secret-scan: cannot make a temporary folder" >&2; exit 2; }
trap 'rm -rf "$tmp"' EXIT

added="$tmp/added"    # one line per added line: "path:line<TAB>text"
files="$tmp/files"    # one path per line: files added or changed
found="$tmp/found"    # one line per finding: "where<TAB>what"
: > "$added"; : > "$files"; : > "$found"

# Turn a unified diff into "path:line<TAB>text" for every added line. The header
# of each file ends at its first hunk, so an added line that starts with "++"
# is never mistaken for a file name.
to_added() {
  awk '
    /^diff --(git|cc) / { hdr = 1; f = ""; next }
    hdr && /^\+\+\+ / { f = substr($0, 5); sub(/^b\//, "", f); next }
    /^@@/ { hdr = 0; split($0, a, " "); s = a[3]; sub(/^\+/, "", s); split(s, b, ","); n = b[1] + 0; next }
    hdr { next }
    /^\+/ { if (f != "" && f != "/dev/null") printf "%s:%d\t%s\n", f, n, substr($0, 2); n++ }
  '
}

DIFF_OPTS="--no-color --no-ext-diff --no-textconv -U0 --diff-filter=ACMR"
if [ "$#" -eq 0 ]; then
  # shellcheck disable=SC2086
  git -c core.quotePath=false diff --cached $DIFF_OPTS | to_added >> "$added"
  git -c core.quotePath=false diff --cached --name-only --diff-filter=ACMR >> "$files"
else
  empty=$(git hash-object -t tree /dev/null)
  for rev in "$@"; do
    sha=$(git rev-parse -q --verify "$rev^{commit}" 2>/dev/null) || { echo "secret-scan: unknown commit '$rev'" >&2; exit 2; }
    parent=$(git rev-parse -q --verify "$sha^1" 2>/dev/null) || parent=$empty
    # shellcheck disable=SC2086
    git -c core.quotePath=false diff $DIFF_OPTS "$parent" "$sha" | to_added >> "$added"
    git -c core.quotePath=false diff --name-only --diff-filter=ACMR "$parent" "$sha" >> "$files"
    git log -1 --format=%B "$sha" | awk -v c="commit ${sha%"${sha#???????}"} message" '{ printf "%s:%d\t%s\n", c, NR, $0 }' >> "$added"
  done
fi

# A reviewer-visible way out for a line that only looks like a secret.
grep -v 'secret-scan: allow' "$added" > "$tmp/scan" || true

flag() { printf '%s\t%s\n' "$1" "$2" >> "$found"; }

# 1. Files that hold secrets by their nature.
sort -u "$files" | while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "${f##*/}" in
    .env.example|.env.test) ;;
    .env|.env.*) flag "$f" "an .env file (these hold secrets and stay out of git; document keys in .env.example)" ;;
    *.pem|*.key|*.p12|*.pfx|*.jks|*.keystore|*.ppk) flag "$f" "a private key or key store" ;;
    id_rsa|id_dsa|id_ecdsa|id_ed25519) flag "$f" "an SSH private key" ;;
    credentials.json|service-account*.json|*.tfstate|.netrc|.pgpass|.pypirc) flag "$f" "a credentials file" ;;
  esac
done

# 2. Lines that look like a known kind of secret. Each pattern is narrow on
# purpose: a scanner that cries wolf teaches people to skip it.
scan() {  # scan <what> <extended regex> [extra grep flag, such as -i]
  grep -E ${3:+"$3"} -- "$2" "$tmp/scan" | cut -f1 | while IFS= read -r where; do flag "$where" "$1"; done
}
scan "a private key" '-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY( BLOCK)?-----'
scan "an Anthropic API key" 'sk-ant-[A-Za-z0-9_-]{20,}'
scan "a Supabase access token" 'sbp_[A-Za-z0-9]{40}'
scan "a Supabase secret key" 'sb_secret_[A-Za-z0-9_-]{20,}'
scan "a GitHub token" '(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,}'
scan "an AWS access key" '(AKIA|ASIA)[0-9A-Z]{16}'
scan "a Google API key" 'AIza[0-9A-Za-z_-]{35}'
scan "a Slack token" 'xox[abposr]-[A-Za-z0-9-]{10,}'
scan "a Stripe secret key" '(sk|rk)_live_[A-Za-z0-9]{20,}'
scan "a Netlify token" 'nfp_[A-Za-z0-9]{30,}'
scan "an npm token" 'npm_[A-Za-z0-9]{36}'
scan "a JSON web token" 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'
scan "a hard-coded password or key" "(password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret)[A-Za-z0-9_]*[\"']?[[:space:]]*[:=][[:space:]]*[\"'][^\"'[:space:]\$]{16,}[\"']" -i

# A connection string with a password, unless the password is a well-known
# placeholder or the host is this computer or an example domain (tests use both).
grep -iE "[a-z][a-z0-9+.-]*://[^:/@[:space:]\"'\`]+:[^@/[:space:]\"'\`]{3,}@" "$tmp/scan" \
  | grep -viE "://[^:/@[:space:]]+:(hunter2|password|passw0rd|secret|changeme|postgres|pass|example|x+|\*+|\\\$\{?[A-Za-z_]+\}?|<[^>]*>|\[[^]]*\])@" \
  | grep -viE "@(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host|[^/:@[:space:]]*\.example|example\.(com|org|net)|[^/:@[:space:]]*\.(test|invalid|local))([:/?#[:space:]\"'\`]|$)" \
  | cut -f1 | while IFS= read -r where; do flag "$where" "a connection string with a password"; done

# 3. Values from this checkout's git-ignored .env files: the real secrets. The
# value travels to grep on stdin, never as an argument, and is never printed.
find . -maxdepth 3 \( -name node_modules -o -name .git -o -name .svelte-kit -o -name build \) -prune \
  -o -type f -name '.env*' -print 2>/dev/null | while IFS= read -r envfile; do
  case "${envfile##*/}" in .env.example|.env.test) continue ;; esac
  git check-ignore -q "$envfile" 2>/dev/null || continue
  tr -d '\r' < "$envfile" | while IFS= read -r line; do
    case "$line" in ''|'#'*) continue ;; esac
    line=${line#export }
    key=${line%%=*}
    [ "$key" != "$line" ] || continue
    value=${line#*=}
    value=${value#\"}; value=${value%\"}; value=${value#\'}; value=${value%\'}
    case "$key" in PUBLIC_*) continue ;; esac
    secret=0
    case "$key" in
      *PASSWORD*|*PASSWD*|*SECRET*|*TOKEN*|*KEY*|*PRIVATE*|*CREDENTIAL*) secret=1 ;;
      *URL*|*DSN*|*URI*) case "$value" in *://*:*@*) secret=1 ;; esac ;;
    esac
    [ "$secret" = 1 ] && [ "${#value}" -ge 12 ] || continue
    grep -F -f - "$added" <<< "$value" | cut -f1 | while IFS= read -r where; do
      flag "$where" "the value of $key from ${envfile#./}"
    done
  done
done

if [ -s "$found" ]; then
  echo "secret-scan: blocked. These changes would put a secret into git history:" >&2
  sort -u "$found" | awk -F'\t' '{ printf "  %-44s %s\n", $1, $2 }' >&2
  echo "" >&2
  echo "secret-scan: take it out and read it from a git-ignored .env file instead." >&2
  echo "secret-scan: if a line only looks like a secret, end it with the comment: secret-scan: allow" >&2
  exit 1
fi
exit 0
