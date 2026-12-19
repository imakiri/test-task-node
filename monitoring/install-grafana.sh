#!/bin/bash
# Adds the dashboard of the tournament service and its Prometheus (the container from
# docker-compose.yml) to the Grafana installed on this machine. Restarts Grafana. Safe to run again,
# for example after a change of the dashboard.
# Usage: sudo monitoring/install-grafana.sh
#        sudo monitoring/install-grafana.sh --uninstall   (removes only what this script has added)
set -eu
src=$(dirname "$(readlink -f "$0")")/grafana
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }

# The setting in /etc/grafana.ini, else the packaged default. A relative path starts at the
# home directory of Grafana.
setting() { sed -nE 's/^\s*provisioning\s*=\s*(\S+).*/\1/p' "$1" 2>/dev/null | tail -1; }
provisioning=$(setting /etc/grafana.ini)
provisioning=${provisioning:-$(setting /usr/share/grafana/conf/defaults.ini)}
case $provisioning in
  /*) ;;
  *) provisioning=/usr/share/grafana/${provisioning:-conf/provisioning} ;;
esac
datasource=$provisioning/datasources/tournament.yml
provider=$provisioning/dashboards/tournament.yml
dashboards=/var/lib/grafana/dashboards/tournament

if [ "${1:-}" = --uninstall ]; then
  rm -f "$datasource" "$provider"
  rm -rf "$dashboards"
  systemctl restart grafana.service
  echo "removed; delete the data source \"Prometheus tournament\" in Grafana by hand"
  exit 0
fi

for dir in "$provisioning/datasources" "$provisioning/dashboards" "$dashboards"; do
  [ -d "$dir" ] || install -d -o grafana -g grafana -m 750 "$dir"
done
install -o root -g grafana -m 640 "$src/datasource.yml" "$datasource"
install -o root -g grafana -m 640 "$src/provider.yml" "$provider"
install -o root -g grafana -m 640 "$src/tournament.json" "$dashboards/tournament.json"
# Grafana reads new provisioning files only at the start.
systemctl restart grafana.service
echo "done: http://127.0.0.1:3000/d/tournament"
