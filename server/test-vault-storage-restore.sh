#!/usr/bin/env bash
# Only synthetic data. Disposable nodes on an internal bridge, no published ports.
set -euo pipefail
umask 077
work=$(mktemp -d)
prefix="lf-raft-$(openssl rand -hex 10)"
cleanup() {
  docker rm -fv "$prefix-source" "$prefix-target" "$prefix-b" "$prefix-c" >/dev/null 2>&1 || true
  docker network rm "$prefix" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
docker network create --internal "$prefix" >/dev/null
config='{"storage":{"raft":{"path":"/tmp/raft","node_id":"HOST"}},"listener":{"tcp":{"address":"0.0.0.0:8200","tls_disable":true}},"api_addr":"http://HOST:8200","cluster_addr":"https://HOST:8201","disable_mlock":true}'

vault_cmd() {
  docker exec -i "$node" sh -c 'if test -f /tmp/token; then export VAULT_TOKEN="$(cat /tmp/token)"; fi; exec vault "$@"' sh "$@"
}
start_node() {
  node="$prefix-$1"
  docker run -d --name "$node" --network "$prefix" --cap-drop ALL \
    --user vault --env VAULT_ADDR=http://127.0.0.1:8200 \
    --entrypoint sh hashicorp/vault:1.19.5 -ec \
    'mkdir -p /tmp/raft; echo "$1" > /tmp/server.json; exec vault server -config=/tmp/server.json' sh "${config//HOST/$node}" >/dev/null
  for attempt in $(seq 1 30); do
    if vault_cmd status -format=json > "$work/status" 2>/dev/null; then break; fi
    if jq -e '.initialized == false' "$work/status" >/dev/null; then break; fi
    sleep 1
  done
  if [[ "$1" == b || "$1" == c ]]; then
    vault_cmd operator raft join "http://$prefix-target:8200" >/dev/null
    unlock source 2 follower
    return
  fi
  vault_cmd operator init -key-shares=3 -key-threshold=2 -format=json > "$work/$1.json"
  unlock "$1" 1
}
unlock() {
  # The restored node uses a different pair, simulating one unavailable custodian.
  for share in 0 "$2"; do
    jq -ejr --argjson index "$share" '.unseal_keys_b64[$index]' "$work/$1.json" |
      vault_cmd write sys/unseal key=- >/dev/null
    if [[ "$share" == 0 && ${3:-leader} == leader ]]; then
      rc=0
      vault_cmd status -format=json > "$work/status" || rc=$?
      [[ "$rc" == 2 ]]
      jq -e '.sealed == true and .t == 2 and .n == 3 and .progress == 1' "$work/status" >/dev/null
    fi
  done
  if [[ ${3:-leader} == follower ]]; then
    jq -r .root_token "$work/$1.json" | docker exec -i "$node" sh -c 'cat > /tmp/token'
    return
  fi
  for attempt in $(seq 1 30); do
    if vault_cmd read -field=is_self sys/leader | grep -qx true >/dev/null; then
      jq -r .root_token "$work/$1.json" | docker exec -i "$node" sh -c 'cat > /tmp/token' >/dev/null
      return
    fi
    sleep 1
  done
  return 1
}
start_node source
vault_cmd secrets enable transit
vault_cmd write -f transit/keys/demo >/dev/null
for version in 1 2; do
  if [[ "$version" == 2 ]]; then vault_cmd write -f transit/keys/demo/rotate >/dev/null; fi
  plain=$(openssl rand -base64 32)
  echo "$plain" > "$work/plain$version"
  cipher=$(vault_cmd write -field=ciphertext transit/encrypt/demo "plaintext=$plain")
  [[ "$cipher" == "vault:v$version:"* ]]
  echo "$cipher" > "$work/cipher$version"
done
vault_cmd operator raft snapshot save /tmp/backup.snap
docker cp "$node:/tmp/backup.snap" "$work/backup.snap"
docker rm -fv "$node" >/dev/null

start_node target
vault_cmd secrets list -format=json | jq -e 'has("transit/") | not' >/dev/null
docker exec -i "$node" sh -c 'cat > /tmp/backup.snap' < "$work/backup.snap"
vault_cmd operator raft snapshot restore -force /tmp/backup.snap
for attempt in $(seq 1 30); do
  vault_cmd status -format=json > "$work/status" 2>/dev/null || true
  if jq -e '.sealed == true' "$work/status" >/dev/null; then break; fi
  sleep 1
done
jq -e '.sealed == true' "$work/status" >/dev/null
unlock source 2
verify_keys() {
for version in 1 2; do
  recovered=$(vault_cmd write -field=plaintext transit/decrypt/demo "ciphertext=$(cat "$work/cipher$version")")
  [[ "$recovered" == "$(cat "$work/plain$version")" ]]
done
}
verify_keys
for peer in b c; do
  start_node "$peer"
  node="$prefix-target"
  # Wait for Autopilot promotion before adding another voter.
  for attempt in $(seq 1 45); do
    if vault_cmd operator raft list-peers -format=json |
      jq -e --arg id "$prefix-$peer" 'any(.data.config.servers[]; .node_id == $id and .voter)' >/dev/null; then
      break
    fi
    sleep 1
  done
  vault_cmd operator raft list-peers -format=json |
    jq -e --arg id "$prefix-$peer" 'any(.data.config.servers[]; .node_id == $id and .voter)' >/dev/null
done
vault_cmd operator raft list-peers -format=json |
  jq -e --arg id "$node" '.data.config.servers | length == 3 and all(.[]; .voter) and any(.[]; .node_id == $id and .leader)' >/dev/null
echo 'Restored Raft cluster has three voters'
docker kill "$node" >/dev/null
wait_for_leader() {
  local attempt peer
  for attempt in $(seq 1 30); do
    for peer in "$@"; do
      node="$peer"
      if vault_cmd read -field=is_self sys/leader 2>/dev/null | grep -qx true; then return 0; fi
    done
    sleep 1
  done
  echo 'Raft election timed out' >&2
  return 1
}
wait_for_leader "$prefix-b" "$prefix-c"
verify_keys
# A committed rotation demonstrates that the surviving majority can write.
vault_cmd write -f transit/keys/demo/rotate >/dev/null
cipher=$(vault_cmd write -field=ciphertext transit/encrypt/demo "plaintext=$(cat "$work/plain1")")
[[ "$cipher" == vault:v3:* ]]
[[ "$(vault_cmd write -field=plaintext transit/decrypt/demo "ciphertext=$cipher")" == "$(cat "$work/plain1")" ]]
echo 'New leader decrypted v1/v2 and committed v3 after abrupt leader loss'
echo 'Vault 2-of-3 quorum enforced with alternate recovery pair'
echo 'Vault Raft restore decrypted Transit v1 and v2 after source removal'

# Keep the failed node's original disk. Forwarded reads alone cannot prove catch-up.
second_leader=$node
survivor="$prefix-b"
if [[ "$second_leader" == "$survivor" ]]; then survivor="$prefix-c"; fi
rotation_index=$(vault_cmd status -format=json | jq -er '.raft_committed_index | select(. > 0)')
node="$prefix-target"
docker start "$node" >/dev/null
for attempt in $(seq 1 30); do
  vault_cmd status -format=json > "$work/status" 2>/dev/null || true
  if jq -e '.initialized and .sealed' "$work/status" >/dev/null; then break; fi
  sleep 1
done
jq -e '.initialized and .sealed' "$work/status" >/dev/null
unlock source 2 follower
caught_up() {
  vault_cmd status -format=json > "$work/rejoin" || return 1
  jq -e --argjson index "$rotation_index" '
    .sealed == false and (.raft_applied_index | type == "number") and .raft_applied_index >= $index
  ' "$work/rejoin" >/dev/null || return 1
  vault_cmd read -field=is_self sys/leader | grep -qx false
}
for attempt in $(seq 1 45); do
  if caught_up; then break; fi
  sleep 1
done
if ! caught_up; then
  echo "Rejoin failed: expected standby at index >= $rotation_index" >&2
  jq '{sealed, raft_applied_index, raft_committed_index}' "$work/rejoin" >&2
  vault_cmd read -field=is_self sys/leader >&2
  exit 1
fi
echo 'Original leader rejoined as standby and applied the v3 rotation'
docker kill "$second_leader" >/dev/null
wait_for_leader "$prefix-target" "$survivor"
verify_keys
[[ "$(vault_cmd write -field=plaintext transit/decrypt/demo "ciphertext=$cipher")" == "$(cat "$work/plain1")" ]]
vault_cmd write -f transit/keys/demo/rotate >/dev/null
[[ "$(vault_cmd read -field=latest_version transit/keys/demo)" == 4 ]]
echo 'Second failover decrypted v1/v2/v3 and committed v4'
