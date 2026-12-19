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
cleanup() {
    sudo systemctl stop "$timer" "$unit" "$alert" || true
    sudo systemctl reset-failed "$unit" "$alert" || true
    sudo rm -f "/run/systemd/system/$unit" "/run/systemd/system/$alert" "/run/systemd/system/$timer"
    sudo systemctl daemon-reload
    sudo rm -rf /opt/learnforge /etc/learnforge
    sudo userdel learnforge-maintenance
}
sudo useradd --system --user-group --shell /usr/sbin/nologin learnforge-maintenance
trap cleanup EXIT
sudo install -d -m 0755 /opt/learnforge/server /etc/learnforge
sudo install -m 0644 server/purge-expired-epochs.sh server/maintenance-connection.sh /opt/learnforge/server/
sudo install -m 0644 "deploy/systemd/$unit" "deploy/systemd/$alert" "deploy/systemd/$timer" /run/systemd/system/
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
        sudo systemctl start "$timer"
        systemctl is-active --quiet "$timer"
        echo 'Systemd failure event and timer activation passed'
        exit 0
    fi
    sleep 1
done
echo 'Expected journal alert was not emitted' >&2
exit 1
