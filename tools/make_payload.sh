#!/usr/bin/env bash
# Build a JSON payload from local files for a GitHub commit (base64-encoded)
# Usage: bash tools/make_payload.sh <group>
set -euo pipefail
cd "$(dirname "$0")/.."

GROUP="$1"
OUT="/tmp/payload_${GROUP}.json"

case "$GROUP" in
  health)
    FILES=(
      "apps/server/src/health/health.controller.ts"
      "apps/server/src/health/health.module.ts"
      "apps/server/src/audit/audit.module.ts"
      "apps/server/src/audit/audit.service.ts"
    )
    MSG="Phase 1: health and audit log modules"
    ;;
  sms)
    FILES=(
      "apps/server/src/sms/sms-provider.interface.ts"
      "apps/server/src/sms/console.provider.ts"
      "apps/server/src/sms/kavenegar.provider.ts"
      "apps/server/src/sms/sms.service.ts"
      "apps/server/src/sms/sms.module.ts"
      "apps/server/src/sms/sms.service.spec.ts"
    )
    MSG="Phase 1: SMS module - Kavenegar and console drivers + unit test"
    ;;
  plugnmeet)
    FILES=(
      "apps/server/src/plugnmeet/plugnmeet.client.ts"
      "apps/server/src/plugnmeet/plugnmeet.service.ts"
      "apps/server/src/plugnmeet/plugnmeet.module.ts"
      "apps/server/src/plugnmeet/plugnmeet.client.spec.ts"
    )
    MSG="Phase 1: PlugNmeet module - HMAC-SHA256 client, room service, connection test"
    ;;
  rbac)
    FILES=(
      "apps/server/src/rbac/permissions.decorator.ts"
      "apps/server/src/rbac/current-user.decorator.ts"
      "apps/server/src/rbac/roles.guard.ts"
      "apps/server/src/rbac/rbac.module.ts"
      "apps/server/src/auth/jwt.strategy.ts"
      "apps/server/src/auth/jwt-auth.guard.ts"
    )
    MSG="Phase 1: RBAC from the root - permission guard, decorators and JWT strategy"
    ;;
  auth)
    FILES=(
      "apps/server/src/auth/dto/auth.dto.ts"
      "apps/server/src/auth/auth.service.ts"
      "apps/server/src/auth/auth.controller.ts"
      "apps/server/src/auth/auth.module.ts"
    )
    MSG="Phase 1: auth - SMS OTP login, username/password login and JWT with refresh"
    ;;
  users)
    FILES=(
      "apps/server/src/users/dto/users.dto.ts"
      "apps/server/src/users/users.service.ts"
      "apps/server/src/users/users.controller.ts"
      "apps/server/src/users/users.module.ts"
    )
    MSG="Phase 1: users module - CRUD with permission guard and audit log"
    ;;
  settings)
    FILES=(
      "apps/server/src/settings/dto/settings.dto.ts"
      "apps/server/src/settings/settings.service.ts"
      "apps/server/src/settings/settings.controller.ts"
      "apps/server/src/settings/settings.module.ts"
    )
    MSG="Phase 1: settings module - encrypted storage and PlugNmeet connection test"
    ;;
  web)
    FILES=(
      "apps/web/package.json"
      "apps/web/tsconfig.json"
      "apps/web/vite.config.ts"
      "apps/web/index.html"
      "apps/web/public/favicon.svg"
    )
    MSG="Phase 1: front-end configuration - React + Vite + AntD (Persian/RTL)"
    ;;
  websrc)
    FILES=(
      "apps/web/src/main.tsx"
      "apps/web/src/App.tsx"
      "apps/web/src/AuthContext.tsx"
      "apps/web/src/index.css"
      "apps/web/src/api/client.ts"
    )
    MSG="Phase 1: front-end core - axios with refresh, AuthContext and RTL entry point"
    ;;
  weblogin)
    FILES=(
      "apps/web/src/pages/LoginPage.tsx"
      "apps/web/src/pages/ParticipantHome.tsx"
      "apps/web/src/pages/RolesPage.tsx"
    )
    MSG="Phase 1: two-step (OTP) login, participant dashboard and roles pages"
    ;;
  webadmin)
    FILES=(
      "apps/web/src/layouts/AdminLayout.tsx"
      "apps/web/src/layouts/ParticipantLayout.tsx"
      "apps/web/src/pages/UsersPage.tsx"
      "apps/web/src/pages/SettingsPage.tsx"
    )
    MSG="Phase 1: management panels - operator/participant layouts, user management, super admin settings"
    ;;
  *)
    echo "Unknown group: $GROUP" >&2
    exit 1
    ;;
esac

# Build the JSON with python for base64 safety
python3 - "$OUT" "$MSG" "${FILES[@]}" <<'PY'
import base64, json, sys, pathlib
out, msg, *files = sys.argv[1:]
upserts = []
for f in files:
    p = pathlib.Path(f)
    data = p.read_bytes()
    upserts.append({
        "path": f.replace("\\", "/"),
        "content": base64.b64encode(data).decode(),
        "encoding": "base64",
    })
payload = {
    "owner": "MASolutionExpert",
    "repo": "PlugLMS",
    "branch": "main",
    "message": msg,
    "upserts": upserts,
}
pathlib.Path(out).write_text(json.dumps(payload, ensure_ascii=False))
print(f"Written: {out} ({len(upserts)} files)")
PY
