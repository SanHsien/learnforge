#!/usr/bin/env bash
# Recover Vault Transit on a different host. Synthetic data only.
# backup OUT  : host A writes OUT/snapshot and OUT/custodian-{1,2,3}.
# restore IN  : host B reads IN/snapshot plus custodians 1 and 3 only.
set -euo pipefail
umask 077
mode="${1:-}"
dir="${2:-}"
if [[ ! "$mode" =~ ^(backup|restore)$ || -z "$dir" ]]; then
    echo 'Usage: test-vault-cross-host.sh backup|restore DIRECTORY' >&2
    exit 2
fi
work=$(mktemp -d)
node="lf-cross-$(openssl rand -hex 10)"
trap 'docker rm -fv "$node" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
boot_id=$(cat /proc/sys/kernel/random/boot_id)

vault_cmd() {
    docker exec -i "$node" sh -c 'if test -f /tmp/token; then export VAULT_TOKEN="$(cat /tmp/token)"; fi; exec vault "$@"' sh "$@"
}
use_token() { docker exec -i "$node" sh -c 'cat > /tmp/token'; }
start_empty_vault() {
    local config='{"storage":{"raft":{"path":"/tmp/raft","node_id":"node"}},"listener":{"tcp":{"address":"127.0.0.1:8200","tls_disable":true}},"api_addr":"http://127.0.0.1:8200","cluster_addr":"https://127.0.0.1:8201","disable_mlock":true}'
    docker run -d --name "$node" --network none --cap-drop ALL --user vault \
        --env VAULT_ADDR=http://127.0.0.1:8200 --entrypoint sh hashicorp/vault:1.19.5 -ec \
        'mkdir -p /tmp/raft; echo "$1" > /tmp/server.json; exec vault server -config=/tmp/server.json' sh "$config" >/dev/null
    for ((attempt=0; attempt<30; attempt++)); do
        vault_cmd status -format=json > "$work/status" 2>/dev/null || true
        if jq -e '.initialized == false' "$work/status" >/dev/null 2>&1; then break; fi
        sleep 1
    done
    vault_cmd operator init -key-shares=3 -key-threshold=2 -format=json > "$work/init.json"
}
submit_share() { vault_cmd write sys/unseal key=- >/dev/null; }
wait_active() {
    for ((attempt=0; attempt<30; attempt++)); do
        if vault_cmd read -field=is_self sys/leader 2>/dev/null | grep -qx true; then return 0; fi
        sleep 1
    done
    echo 'Vault did not become active' >&2
    return 1
}

start_empty_vault
if [[ "$mode" == backup ]]; then
    for index in 0 1; do jq -jr ".unseal_keys_b64[$index]" "$work/init.json" | submit_share; done
    wait_active
    jq -r .root_token "$work/init.json" | use_token
    mkdir -p "$dir/snapshot" "$dir/custodian-1" "$dir/custodian-2" "$dir/custodian-3"
    vault_cmd secrets enable transit >/dev/null
    vault_cmd write -f transit/keys/demo >/dev/null
    for version in 1 2; do
        if [[ "$version" == 2 ]]; then vault_cmd write -f transit/keys/demo/rotate >/dev/null; fi
        plain=$(openssl rand -base64 32)
        vault_cmd write -field=ciphertext transit/encrypt/demo "plaintext=$plain" > "$dir/snapshot/cipher$version"
        grep -q "^vault:v$version:" "$dir/snapshot/cipher$version"
        # Host B can check the result without receiving the plaintext.
        printf '%s' "$plain" | sha256sum | cut -d ' ' -f 1 > "$dir/snapshot/plain$version.sha256"
    done
    vault_cmd operator raft snapshot save /tmp/backup.snap >/dev/null
    docker cp "$node:/tmp/backup.snap" "$dir/snapshot/backup.snap" >/dev/null
    for custodian in 1 2 3; do
        jq -jr ".unseal_keys_b64[$((custodian - 1))]" "$work/init.json" > "$dir/custodian-$custodian/share"
    done
    printf '%s\n' "$boot_id" > "$dir/snapshot/source-boot-id"
    echo 'Host A saved a snapshot and three separate key shares; no root token was exported'
    exit 0
fi

[[ ! -e "$dir/custodian-2" ]]
source_boot_id=$(cat "$dir/snapshot/source-boot-id")
if [[ -z "$source_boot_id" || "$source_boot_id" == "$boot_id" ]]; then
    echo 'Restore must run on a different host' >&2
    exit 1
fi
for index in 0 1; do jq -jr ".unseal_keys_b64[$index]" "$work/init.json" | submit_share; done
wait_active
jq -r .root_token "$work/init.json" | use_token
docker exec -i "$node" sh -c 'cat > /tmp/backup.snap' < "$dir/snapshot/backup.snap"
vault_cmd operator raft snapshot restore -force /tmp/backup.snap >/dev/null
for ((attempt=0; attempt<30; attempt++)); do
    vault_cmd status -format=json > "$work/status" 2>/dev/null || true
    if jq -e .sealed "$work/status" >/dev/null 2>&1; then break; fi
    sleep 1
done
jq -e '.sealed == true and .progress == 0' "$work/status" >/dev/null
submit_share < "$dir/custodian-1/share"
vault_cmd status -format=json > "$work/status" || true
jq -e '.sealed == true and .t == 2 and .progress == 1' "$work/status" >/dev/null
echo 'One custodian cannot unseal the restored Vault'
submit_share < "$dir/custodian-3/share"
wait_active
# The empty Vault's own credential must stop working after the restore.
if vault_cmd token lookup >/dev/null 2>&1; then
    echo 'Pre-restore token was still accepted' >&2
    exit 1
fi
docker exec "$node" rm /tmp/token
# No root token crossed hosts. The same two custodians issue a new one.
vault_cmd operator generate-root -init -format=json > "$work/root.json"
nonce=$(jq -er .nonce "$work/root.json")
otp=$(jq -er .otp "$work/root.json")
for custodian in 1 3; do
    vault_cmd operator generate-root -nonce="$nonce" -format=json - \
        < "$dir/custodian-$custodian/share" > "$work/progress.json"
    if [[ "$custodian" == 1 ]]; then jq -e '.complete == false' "$work/progress.json" >/dev/null; fi
done
jq -e '.complete == true' "$work/progress.json" >/dev/null
encoded=$(jq -er '.encoded_root_token // .encoded_token' "$work/progress.json")
vault_cmd operator generate-root -decode="$encoded" -otp="$otp" -format=json | jq -er .token | use_token
for version in 1 2; do
    recovered=$(vault_cmd write -field=plaintext transit/decrypt/demo "ciphertext=$(cat "$dir/snapshot/cipher$version")")
    [[ "$(printf '%s' "$recovered" | sha256sum | cut -d ' ' -f 1)" == "$(cat "$dir/snapshot/plain$version.sha256")" ]]
done
vault_cmd write -f transit/keys/demo/rotate >/dev/null
[[ "$(vault_cmd read -field=latest_version transit/keys/demo)" == 3 ]]
vault_cmd token revoke -self >/dev/null
if vault_cmd token lookup >/dev/null 2>&1; then
    echo 'Recovery token was not revoked' >&2
    exit 1
fi
echo 'Host B decrypted v1 and v2 with custodians 1 and 3, rotated to v3, and revoked its recovery token'
