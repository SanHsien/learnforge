#!/usr/bin/env bash
# Run only on a disposable systemd-enabled CI runner.
set -euo pipefail
unit=learnforge-epoch-cleanup.service
alert=learnforge-epoch-cleanup-failure.service
timer=learnforge-epoch-cleanup.timer
for name in "$unit" "$alert" "$timer"; do
    if systemctl cat "$name" >/dev/null 2>&1; then
        echo "Refusing to replace existing unit: $name" >&2
        exit 1
    fi
done
if getent passwd learnforge-maintenance >/dev/null || getent group learnforge-maintenance >/dev/null || [[ -e /opt/learnforge || -e /etc/learnforge ]]; then
    echo 'Refusing to replace existing maintenance deployment' >&2
    exit 1
fi
db="lf_timer_$(openssl rand -hex 8)"
db_created=false
role_created=false
receiver=
receiver_dir=$(mktemp -d)
query() { sudo -u postgres psql -X -qAt -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }
cleanup() {
    if [[ -n "$receiver" ]]; then kill "$receiver" || true; fi
    rm -rf "$receiver_dir"
    sudo systemctl stop "$timer" "$unit" "$alert" || true
    sudo systemctl reset-failed "$unit" "$alert" || true
    sudo rm -f "/run/systemd/system/$unit" "/run/systemd/system/$alert" "/run/systemd/system/$timer"
    sudo systemctl daemon-reload
    sudo rm -rf /opt/learnforge /etc/learnforge
    sudo userdel learnforge-maintenance
    if $db_created; then sudo -u postgres dropdb "$db"; fi
    if $role_created; then sudo -u postgres dropuser learnforge-maintenance; fi
}
sudo useradd --system --user-group --shell /usr/sbin/nologin learnforge-maintenance
trap cleanup EXIT
sudo install -d -m 0755 /opt/learnforge/server /etc/learnforge
sudo install -m 0644 server/purge-expired-epochs.sh server/maintenance-connection.sh server/notify-epoch-maintenance.sh /opt/learnforge/server/
sudo install -m 0644 "deploy/systemd/$unit" "deploy/systemd/$alert" "deploy/systemd/$timer" /run/systemd/system/
# An HTTPS receiver outside the service stands in for the on-call channel.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=learnforge-alert-ci \
    -addext subjectAltName=IP:127.0.0.1 -keyout "$receiver_dir/key.pem" -out "$receiver_dir/cert.pem" 2>/dev/null
sudo install -m 0644 "$receiver_dir/cert.pem" /etc/learnforge/alert-ca.pem
touch "$receiver_dir/received"
python3 server/alert-receiver.py "$receiver_dir" &
receiver=$!
for ((attempt=0; attempt<20; attempt++)); do
    if [[ -s "$receiver_dir/port" ]]; then break; fi
    sleep 0.5
done
port=$(cat "$receiver_dir/port")
[[ "$port" =~ ^[0-9]+$ ]]
configure_alerts() {
    printf 'LEARNFORGE_ALERT_URL=https://127.0.0.1:%s/alert\nLEARNFORGE_HEARTBEAT_URL=https://127.0.0.1:%s/heartbeat\n%s' \
        "$port" "$port" "$1" | sudo tee /etc/learnforge/epoch-alert.env >/dev/null
}
wait_received() {
    for ((wait=0; wait<30; wait++)); do
        if grep -Fxq "$1" "$receiver_dir/received"; then return 0; fi
        sleep 1
    done
    echo "External receiver did not get: $1" >&2
    return 1
}
# An untrusted receiver must get nothing, and the alert unit must report it.
configure_alerts ''
sudo systemctl daemon-reload
if sudo systemctl start "$alert"; then
    echo 'Expected delivery to an untrusted receiver to fail' >&2
    exit 1
fi
[[ ! -s "$receiver_dir/received" ]]
sudo systemctl reset-failed "$alert"
configure_alerts $'LEARNFORGE_ALERT_CA_PATH=/etc/learnforge/alert-ca.pem\n'
# An empty database name fails before any connection is attempted.
printf 'PGDATABASE=\n' | sudo tee /etc/learnforge/epoch-maintenance.env >/dev/null
sudo systemctl daemon-reload
sudo systemd-analyze verify "/run/systemd/system/$unit" "/run/systemd/system/$alert" "/run/systemd/system/$timer"
cursor=$(sudo journalctl -n 0 --show-cursor | sed -n 's/^-- cursor: //p')
[[ -n "$cursor" ]]
if sudo systemctl start "$unit"; then
    echo 'Expected cleanup service to fail' >&2
    exit 1
fi
[[ $(systemctl show "$unit" -p Result --value) == exit-code ]]
for ((attempt=0; attempt<20; attempt++)); do
    if sudo journalctl --after-cursor="$cursor" -t learnforge-epoch-cleanup-alert -p err --no-pager -o cat | grep -Fx 'LearnForge epoch cleanup failed'; then
        wait_received '/alert LearnForge epoch cleanup failed'
        # Recover with a peer-authenticated login and an isolated copy of the CI schema.
        sudo -u postgres createdb -T learnforge_ci "$db"
        db_created=true
        query 'CREATE ROLE "learnforge-maintenance" LOGIN IN ROLE learnforge_epoch_maintenance;'
        role_created=true
        query "GRANT CONNECT ON DATABASE $db TO \"learnforge-maintenance\";"
        query "INSERT INTO learnforge.households(id) VALUES
            ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
            INSERT INTO learnforge.sync_epochs(household_id,expires_at) VALUES
            ('10000000-0000-4000-8000-000000000001',now()-interval '1 day'),
            ('10000000-0000-4000-8000-000000000002',now()+interval '1 day');"
        printf 'PGHOST=/var/run/postgresql\nPGDATABASE=%s\nPGUSER=learnforge-maintenance\n' "$db" |
            sudo tee /etc/learnforge/epoch-maintenance.env >/dev/null
        # Shorten only the disposable timer's schedule, retaining the installed service.
        sudo sed -i 's/^OnCalendar=.*/OnActiveSec=2s/;s/^RandomizedDelaySec=.*/AccuracySec=1s/;s/^Persistent=true/Persistent=false/' "/run/systemd/system/$timer"
        sudo systemctl daemon-reload
        sudo systemctl reset-failed "$unit"
        sudo systemctl start "$timer"
        systemctl is-active --quiet "$timer"
        for ((tick=0; tick<30; tick++)); do
            if [[ $(query "SELECT count(*) FROM learnforge.sync_epochs WHERE household_id='10000000-0000-4000-8000-000000000001'") == 0 ]]; then
                break
            fi
            sleep 1
        done
        [[ $(query "SELECT count(*) FROM learnforge.sync_epochs WHERE household_id='10000000-0000-4000-8000-000000000001'") == 0 ]]
        [[ $(query "SELECT count(*) FROM learnforge.sync_epochs WHERE household_id='10000000-0000-4000-8000-000000000002'") == 1 ]]
        [[ $(systemctl show "$unit" -p Result --value) == success ]]
        wait_received '/heartbeat LearnForge epoch cleanup succeeded'
        [[ $(sort -u "$receiver_dir/received" | wc -l) == 2 ]]
        echo 'External HTTPS receiver got the failure alert and the success heartbeat'
        echo 'Systemd recovered after alert: timer removed expired epoch and retained active epoch'
        exit 0
    fi
    sleep 1
done
echo 'Expected journal alert was not emitted' >&2
exit 1
