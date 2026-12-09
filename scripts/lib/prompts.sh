# prompts.sh — user questions with defaults, validation and re-prompt.
# Curl-pipe safe: answers are always read from /dev/tty, never from stdin,
# so a piped installer cannot swallow script content as an answer.
# shellcheck shell=bash disable=SC2034

# Non-interactive mode: every PLUGLMS_* variable exported by the caller is
# taken as the answer; anything still unset falls back to the default. A
# question without an answer in non-interactive mode aborts the flow.
NONINTERACTIVE="${PLUGLMS_NONINTERACTIVE:-0}"
[ -t 0 ] || NONINTERACTIVE=1   # no TTY on stdin (curl | bash) → same rules

tty_in() {
  # Echo an input handle: /dev/tty when present, else stdin.
  if [ -r /dev/tty ]; then printf '/dev/tty'; else printf '/dev/stdin'; fi
}

ask() {
  # ask <env-var> <question> <default> [validator] — validator is a function
  # name from validation (returns 0/1, may set REPLY_HINT).
  local __var="$1" __q="$2" __def="${3:-}" __validator="${4:-}"
  local __env="PLUGLMS_${__var}"
  local __answer="" __tries=0

  if [ "${__env}" != "-" ] && [ -n "${!__env:-}" ]; then
    printf '    %s: %s (from environment)\n' "${__q}" "${!__env}"
    printf -v "${__var}" '%s' "${!__env}"
    return 0
  fi

  while :; do
    if [ "${__def}" != "-" ] && [ -n "${__def}" ]; then
      printf '    %s [%s]: ' "${__q}" "${__def}" > /dev/tty 2>/dev/null || printf '    %s [%s]: ' "${__q}" "${__def}" >&2
    else
      printf '    %s: ' "${__q}" > /dev/tty 2>/dev/null || printf '    %s: ' "${__q}" >&2
    fi
    if [ "${NONINTERACTIVE}" = "1" ]; then
      __answer="${__def}"
      printf '%s\n' "${__answer:-<empty>}" >&2
    else
      IFS= read -r __answer < "$(tty_in)" || __answer=""
    fi
    __answer="${__answer%%$'\r'}"
    if [ "${__def}" = "-" ]; then
      # Sentinel default: the question is optional. Empty stays empty, and a
      # lone "-", "none", "no", "skip" or "n/a" also means "no value".
      case "${__answer}" in
        ""|-|[Nn]one|[Nn]o|[Ss]kip|n/a|N/A) __answer="" ;;
      esac
    else
      [ -n "${__answer}" ] || __answer="${__def}"
    fi
    if [ -n "${__validator}" ] && ! "${__validator}" "${__answer}"; then
      warn "Invalid value${REPLY_HINT:+: ${REPLY_HINT}}. Try again."
      REPLY_HINT=""
      __tries=$((__tries + 1))
      [ "${__tries}" -lt 5 ] || die "Too many invalid answers for: ${__q}"
      continue
    fi
    printf -v "${__var}" '%s' "${__answer}"
    return 0
  done
}

ask_secret() {
  # ask_secret <env-var> <question> — read without echo, empty = keep default.
  local __var="$1" __q="$2"
  local __env="PLUGLMS_${__var}" __answer=""
  if [ -n "${!__env:-}" ]; then
    printf -v "${__var}" '%s' "${!__env}"
    return 0
  fi
  printf '    %s (input hidden, empty = generate): ' "${__q}" > /dev/tty 2>/dev/null || true
  if [ "${NONINTERACTIVE}" = "1" ]; then
    printf -v "${__var}" '%s' ""
    return 0
  fi
  IFS= read -rs __answer < "$(tty_in)" || __answer=""
  printf '\n' > /dev/tty 2>/dev/null || true
  __answer="${__answer%%$'\r'}"
  printf -v "${__var}" '%s' "${__answer}"
}

ask_yes_no() {
  # ask_yes_no <question> <default y|n> [env-var] — returns 0 for yes.
  local __q="$1" __def="${2:-y}" __env="${3:-}" __answer=""
  local __val="${!__env:-}"
  [ -n "${__val}" ] || __val="${PLUGLMS_ASSUME_YES:+$(__def)}"
  if [ -z "${__val}" ] && [ "${NONINTERACTIVE}" = "1" ]; then __val="${__def}"; fi
  if [ -n "${__val}" ]; then
    case "${__val}" in y|Y|yes|YES|1) return 0 ;; *) return 1 ;; esac
  fi
  while :; do
    printf '    %s [%s]: ' "${__q}" "${__def}" > /dev/tty 2>/dev/null || printf '    %s [%s]: ' "${__q}" "${__def}" >&2
    IFS= read -r __answer < "$(tty_in)" || __answer=""
    __answer="${__answer%%$'\r'}"
    [ -n "${__answer}" ] || __answer="${__def}"
    case "${__answer}" in
      y|Y|yes|YES) return 0 ;;
      n|N|no|NO) return 1 ;;
      *) warn "Answer y or n." ;;
    esac
  done
}

confirm_danger() {
  # confirm_danger <question> — a destructive action needs an explicit "yes".
  local __answer=""
  if [ "${NONINTERACTIVE}" = "1" ] && [ -z "${PLUGLMS_CONFIRM_DESTRUCTIVE:-}" ]; then
    die "Refusing to run a destructive action non-interactively without PLUGLMS_CONFIRM_DESTRUCTIVE=yes."
  fi
  [ "${PLUGLMS_CONFIRM_DESTRUCTIVE:-}" = "yes" ] && return 0
  while :; do
    printf '    %s (type "yes" to continue): ' "$1" > /dev/tty 2>/dev/null || printf '    %s (type "yes"): ' "$1" >&2
    IFS= read -r __answer < "$(tty_in)" || __answer=""
    __answer="${__answer%%$'\r'}"
    [ "${__answer}" = "yes" ] && return 0
    [ "${__answer}" = "no" ] && return 1
    warn 'Type "yes" or "no".'
  done
}
