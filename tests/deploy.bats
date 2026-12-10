# Tests for scripts/deploy.sh (pure functions + smoke).
# Run: bats tests/deploy.bats

SCRIPT_PATH="${BATS_TEST_DIRNAME}/../scripts/deploy.sh"

# Source the script in library mode inside a subshell and run a snippet.
lib() {
  PLUGLMS_DEPLOY_LIB_ONLY=1 bash -c "source '${SCRIPT_PATH}'; $1"
}

@test "line 2 carries the pluglms-deploy-version marker" {
  local marker
  marker="$(sed -n '2s/^# pluglms-deploy-version: //p' "${SCRIPT_PATH}")"
  [ -n "$marker" ]
  [[ "$marker" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

@test "SCRIPT_VERSION matches the line-2 marker" {
  marker="$(sed -n '2s/^# pluglms-deploy-version: //p' "${SCRIPT_PATH}")"
  version="$(lib 'printf "%s" "$SCRIPT_VERSION"')"
  [ "$marker" = "$version" ]
}

@test "strip_v removes a leading v" {
  out="$(lib 'strip_v v0.2.0-alpha.31')"
  [ "$out" = "0.2.0-alpha.31" ]
  out="$(lib 'strip_v 1.2.3')"
  [ "$out" = "1.2.3" ]
}

@test "read_script_version_header reads the marker" {
  out="$(lib "read_script_version_header '${SCRIPT_PATH}'")"
  [[ "$out" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

@test "env_get and env_set round-trip" {
  f="$(mktemp)"
  lib "env_set '${f}' FOO bar"
  out="$(lib "env_get '${f}' FOO")"
  [ "$out" = "bar" ]
  # replace keeps other lines and comments
  printf 'A=1\n# note=keep\nB=2\n' > "$f"
  lib "env_set '${f}' A changed"
  grep -q '^A=changed$' "$f"
  grep -q '^# note=keep$' "$f"
  grep -q '^B=2$' "$f"
  rm -f "$f"
}

@test "env_set appends a missing key and keeps values containing =" {
  f="$(mktemp)"
  printf 'A=1\n' > "$f"
  lib "env_set '${f}' NEW 'payload==abc'"
  grep -q '^NEW=payload==abc$' "$f"
  grep -q '^A=1$' "$f"
  rm -f "$f"
}

@test "mask_text hides registered secrets" {
  out="$(lib 'register_secret hunter2; register_secret s3cret; mask_text "pw=hunter2 and s3cret here"')"
  [ "$out" = "pw=**** and **** here" ]
}

@test "gen_secret produces the requested hex length" {
  out="$(lib 'gen_secret 32')"
  [ "${#out}" -eq 64 ]
  [[ "$out" =~ ^[0-9a-f]+$ ]]
}

@test "version_gt compares versions" {
  run lib 'version_gt 0.2.0-alpha.31 0.2.0-alpha.30'
  [ "$status" -eq 0 ]
  run lib 'version_gt 0.2.0-alpha.30 0.2.0-alpha.31'
  [ "$status" -ne 0 ]
  run lib 'version_gt 0.2.0-alpha.31 0.2.0-alpha.31'
  [ "$status" -ne 0 ]
}

@test "write_env_file creates a complete .env with strong secrets" {
  d="$(mktemp -d)"
  lib "write_env_file '${d}'"
  f="${d}/.env"
  [ -f "$f" ]
  for key in IMAGE_TAG POSTGRES_USER POSTGRES_PASSWORD APP_PORT APP_ORIGIN \
             JWT_ACCESS_SECRET JWT_REFRESH_SECRET SETTINGS_ENCRYPTION_KEY OTP_PEPPER \
             SUPER_ADMIN_USERNAME SMS_PROVIDER ALLOW_CONSOLE_SMS; do
    grep -q "^${key}=" "$f"
  done
  [ "$(grep '^JWT_ACCESS_SECRET=' "$f" | cut -d= -f2- | tr -d '\n' | wc -c)" -eq 64 ]
  [ "$(grep '^SETTINGS_ENCRYPTION_KEY=' "$f" | cut -d= -f2- | tr -d '\n' | wc -c)" -eq 64 ]
  # existing secrets are kept on a second run
  first="$(grep '^POSTGRES_PASSWORD=' "$f")"
  lib "write_env_file '${d}'"
  second="$(grep '^POSTGRES_PASSWORD=' "$f")"
  [ "$first" = "$second" ]
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "write_compose_file pins images and waits for migrate" {
  d="$(mktemp -d)"
  lib "write_compose_file '${d}'"
  f="${d}/docker-compose.yml"
  grep -q 'image: ${DB_IMAGE}' "$f"
  grep -q 'image: ${APP_IMAGE}:${IMAGE_TAG}' "$f"
  grep -q 'service_completed_successfully' "$f"
  grep -q 'service_healthy' "$f"
  grep -q '"${APP_BIND}${APP_PORT}:8080"' "$f"
  grep -q 'pg_isready' "$f"
  chmod -R u+w "$d" && rm -rf "$d"
}

@test "release JSON tag_name extraction matches fetch_latest_tag" {
  json='[
  {
    "url": "https://api.github.com/example",
    "tag_name": "v0.2.0-alpha.31",
    "draft": false
  }
]'
  out="$(printf '%s\n' "$json" | sed -n 's/^[[:space:]]*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  [ "$out" = "v0.2.0-alpha.31" ]
}

@test "no action without a TTY prints usage and fails" {
  run bash -c "'${SCRIPT_PATH}' < /dev/null"
  [ "$status" -eq 1 ]
  [[ "$output" == *"pluglms-deploy"* ]]
}

@test "--version works when piped through bash" {
  run bash -c "echo | bash '${SCRIPT_PATH}' --version"
  [ "$status" -eq 0 ]
  [[ "$output" == *"pluglms-deploy "* ]]
}

@test "unknown action fails with usage" {
  run bash -c "echo | bash '${SCRIPT_PATH}' bogus"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Unknown action"* ]]
}
