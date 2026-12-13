#!/usr/bin/env bash
# Synthetic CI database only, after PostgreSQL TLS setup.
set -euo pipefail
password=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$tmp/ca.key" -out "$tmp/ca.pem" -subj /CN=LearnForge-OIDC-CI-CA -addext basicConstraints=critical,CA:TRUE
openssl req -new -newkey rsa:2048 -nodes -keyout "$tmp/server.key" -out "$tmp/server.csr" -subj /CN=LearnForge-OIDC-CI
printf 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > "$tmp/server.ext"
openssl x509 -req -in "$tmp/server.csr" -CA "$tmp/ca.pem" -CAkey "$tmp/ca.key" -CAcreateserial -days 1 -extfile "$tmp/server.ext" -out "$tmp/server.pem"
sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d learnforge_ci <<SQL
CREATE ROLE learnforge_ci_oidc LOGIN PASSWORD '$password' IN ROLE learnforge_identity_backend;
SQL
trap 'sudo -u postgres psql -X -q -v ON_ERROR_STOP=1 -d learnforge_ci -c "DROP ROLE learnforge_ci_oidc"; rm -rf -- "$tmp"' EXIT
export NODE_EXTRA_CA_CERTS="$tmp/ca.pem" OIDC_TEST_KEY="$tmp/server.key" OIDC_TEST_CERT="$tmp/server.pem"
export LEARNFORGE_TEST_IDENTITY_URL="postgresql://learnforge_ci_oidc:$password@127.0.0.1/learnforge_ci"
node server/oidc-tls-integration.js
