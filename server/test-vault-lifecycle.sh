#!/usr/bin/env bash
set -euo pipefail
umask 077
fixture=$(mktemp -d)
container="learnforge-vault-ci-$(openssl rand -hex 8)"
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf "$fixture"
}
trap cleanup EXIT
export LEARNFORGE_TEST_VAULT_OPERATOR_TOKEN="$(openssl rand -hex 32)"
export LEARNFORGE_TEST_VAULT_URL="https://127.0.0.1:18200"
docker run --detach --name "$container" --cap-drop ALL \
  -p 127.0.0.1:18200:8200 \
  --env "VAULT_DEV_ROOT_TOKEN_ID=$LEARNFORGE_TEST_VAULT_OPERATOR_TOKEN" \
  --entrypoint vault hashicorp/vault:1.19.5 server -dev -dev-tls \
  -dev-listen-address=0.0.0.0:8200 -dev-tls-cert-dir=/tmp >/dev/null
export NODE_EXTRA_CA_CERTS="$fixture/dev-ca.pem"
for attempt in $(seq 1 30); do
  if docker cp "$container:/tmp/vault-ca.pem" "$NODE_EXTRA_CA_CERTS" 2>/dev/null &&
    curl --silent --fail --cacert "$NODE_EXTRA_CA_CERTS" "$LEARNFORGE_TEST_VAULT_URL/v1/sys/health" >/dev/null; then
    break
  fi
  sleep 1
done
curl --silent --fail --cacert "$NODE_EXTRA_CA_CERTS" "$LEARNFORGE_TEST_VAULT_URL/v1/sys/health" >/dev/null
curl --silent --fail --cacert "$NODE_EXTRA_CA_CERTS" -H "X-Vault-Token: $LEARNFORGE_TEST_VAULT_OPERATOR_TOKEN" -H 'Content-Type: application/json' -X POST --data '{"type":"transit"}' "$LEARNFORGE_TEST_VAULT_URL/v1/sys/mounts/transit" >/dev/null
: "${LEARNFORGE_TEST_BROWSER_PYTHON:?Playwright Python is required}"
export LEARNFORGE_TEST_BROWSER_CERT="$fixture/browser.pem"
export LEARNFORGE_TEST_BROWSER_KEY="$fixture/browser.key"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -keyout "$LEARNFORGE_TEST_BROWSER_KEY" -out "$LEARNFORGE_TEST_BROWSER_CERT" \
  -subj /CN=learnforge-browser-ci -addext subjectAltName=IP:127.0.0.1
node server/vault-lifecycle-check.mjs
