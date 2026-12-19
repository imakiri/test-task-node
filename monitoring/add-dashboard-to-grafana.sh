#!/bin/bash
# Adds the dashboard of the tournament service and its data source to a Grafana that is already
# installed on this machine from a package. Does not install Grafana or Prometheus: the data source
# is the prometheus container, docker compose --profile monitoring up. Restarts Grafana. Safe to run
# again, for example after a change of the dashboard.
# Usage: sudo monitoring/add-dashboard-to-grafana.sh
#        sudo monitoring/add-dashboard-to-grafana.sh --remove   (removes only what it has added)
set -eu
src=$(dirname "$(readlink -f "$0")")/grafana
prometheus_url=http://127.0.0.1:9091
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }

# Prints the last value of a "name = value" line, nothing if there is no such line or file.
setting() { sed -nE "s/^\s*$1\s*=\s*(\S+).*/\1/p" "$2" 2>/dev/null | tail -1; }

if systemctl cat grafana-server.service >/dev/null 2>&1; then
  # Packages of Grafana Labs, deb and rpm: the unit passes the default from a file of variables.
  service=grafana-server.service
  provisioning=$(setting provisioning /etc/grafana/grafana.ini)
  for file in /etc/default/grafana-server /etc/sysconfig/grafana-server; do
    provisioning=${provisioning:-$(setting PROVISIONING_CFG_DIR "$file")}
  done
elif systemctl cat grafana.service >/dev/null 2>&1; then
  # The package of Arch Linux.
  service=grafana.service
  provisioning=$(setting provisioning /etc/grafana.ini)
  provisioning=${provisioning:-$(setting provisioning /usr/share/grafana/conf/defaults.ini)}
else
  echo "no grafana-server.service or grafana.service here, see the README for other ways" >&2
  exit 1
fi
# A relative path starts at the home directory of Grafana.
case $provisioning in
  /*) ;;
  *) provisioning=/usr/share/grafana/${provisioning:-conf/provisioning} ;;
esac
datasource=$provisioning/datasources/tournament.yml
provider=$provisioning/dashboards/tournament.yml
dashboards=/var/lib/grafana/dashboards/tournament

if [ "${1:-}" = --remove ]; then
  rm -f "$datasource" "$provider"
  rm -rf "$dashboards"
  systemctl restart "$service"
  echo "removed; delete the data source \"Prometheus tournament\" in Grafana by hand"
  exit 0
fi

for dir in "$provisioning/datasources" "$provisioning/dashboards" "$dashboards"; do
  [ -d "$dir" ] || install -d -o grafana -g grafana -m 750 "$dir"
done
sed "s|\$TOURNAMENT_PROMETHEUS_URL|$prometheus_url|" "$src/datasource.yml" |
  install -o root -g grafana -m 640 /dev/stdin "$datasource"
install -o root -g grafana -m 640 "$src/dashboard-provider.yml" "$provider"
install -o root -g grafana -m 640 "$src/dashboard.json" "$dashboards/tournament.json"
# Grafana reads new provisioning files only at the start.
systemctl restart "$service"
echo "done: http://127.0.0.1:3000/d/tournament"
