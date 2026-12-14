#!/bin/sh
# Genera /tmp/config.js con la configuración pública recibida por entorno.
# nginx sirve ese archivo en /config.js (ver nginx/default.conf.template).
# Aquí NO van secretos: solo claves públicas y ajustes de UI.
set -eu

json_string() {
  printf '%s' "${1:-}" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\r//g'
}

: "${PUBLIC_API_URL:=http://localhost:8000/api/v1}"
: "${PUBLIC_APP_NAME:=NervyAI}"
: "${PUBLIC_PASSWORD_MIN_LENGTH:=12}"
: "${PUBLIC_SIGNING_PUBLIC_KEY:=}"
: "${PUBLIC_SEAL_PUBLIC_KEY:=}"
: "${PUBLIC_TOKEN_AUDIENCE:=nervyai-password-recovery}"
: "${PUBLIC_CHALLENGE_PATH:=/auth/recovery/challenge}"
: "${PUBLIC_COMPLETE_PATH:=/auth/recovery/complete}"
: "${PUBLIC_LEGACY_RESET:=true}"
: "${PUBLIC_LOGIN_URL:=}"

case "$PUBLIC_PASSWORD_MIN_LENGTH" in
  ''|*[!0-9]*) PUBLIC_PASSWORD_MIN_LENGTH=12 ;;
esac
case "$PUBLIC_LEGACY_RESET" in
  true|false|1|0|yes|no|on|off) ;;
  *) PUBLIC_LEGACY_RESET=true ;;
esac

cat > /tmp/config.js <<EOF
window.__NERVYAI_CONFIG__ = {
  apiUrl: "$(json_string "$PUBLIC_API_URL")",
  appName: "$(json_string "$PUBLIC_APP_NAME")",
  passwordMinLength: ${PUBLIC_PASSWORD_MIN_LENGTH},
  signingPublicKey: "$(json_string "$PUBLIC_SIGNING_PUBLIC_KEY")",
  sealPublicKey: "$(json_string "$PUBLIC_SEAL_PUBLIC_KEY")",
  tokenAudience: "$(json_string "$PUBLIC_TOKEN_AUDIENCE")",
  challengePath: "$(json_string "$PUBLIC_CHALLENGE_PATH")",
  completePath: "$(json_string "$PUBLIC_COMPLETE_PATH")",
  legacyReset: "${PUBLIC_LEGACY_RESET}",
  loginUrl: "$(json_string "$PUBLIC_LOGIN_URL")"
};
EOF
chmod 0644 /tmp/config.js
