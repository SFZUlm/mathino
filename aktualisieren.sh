#!/bin/sh
# Holt die neueste Fassung von GitHub, baut sie und startet MATHINO neu.
# Klappt etwas nicht, läuft danach wieder die bisherige Fassung.
#
#   sh aktualisieren.sh [Ordner mit der docker-compose.yml, sonst dieser hier]
set -eu
HIER=$(cd "$(dirname "$0")" && pwd)
COMPOSE=$(cd "${1:-$HIER}" && pwd)
stopp() { echo "STOPP: $1" >&2; exit 1; }
[ -f "$COMPOSE/docker-compose.yml" ] || stopp "Keine docker-compose.yml in $COMPOSE."

cd "$HIER"
[ -z "$(git status --porcelain --untracked-files=no)" ] \
  || stopp "In $HIER wurden Dateien geändert (git status). Eigene Einstellungen gehören in die Datei .env."
ALT=$(git rev-parse HEAD)

echo "1/3 Neueste Fassung holen"
git pull -q --ff-only || stopp "Das Holen von GitHub hat nicht geklappt, es wurde nichts geändert."
if [ "$ALT" = "$(git rev-parse HEAD)" ]; then echo "    Schon aktuell."; else git log --format='    - %s' "$ALT..HEAD"; fi

starten() { (cd "$COMPOSE" && docker compose up -d --build); }
gesund() {
  N=0
  while [ $N -lt 30 ]; do
    ID=$(cd "$COMPOSE" && docker compose ps -q | head -1)
    if [ -n "$ID" ] && docker exec "$ID" python -c 'import urllib.request as u; u.urlopen("http://127.0.0.1:5000/health", timeout=5)' 2>/dev/null; then return 0; fi
    N=$((N + 1)); sleep "${PAUSE:-2}"
  done
  return 1
}

echo "2/3 Bauen und starten"
if starten; then
  echo "3/3 Prüfen"
  if gesund; then
    echo
    echo "Fertig. Im Browser mit Strg+Umschalt+R neu laden."
    exit 0
  fi
  (cd "$COMPOSE" && docker compose logs --tail 20) >&2 || true
fi
echo "Es hat nicht geklappt, ich stelle die bisherige Fassung wieder her." >&2
git reset -q --hard "$ALT"
starten && gesund && stopp "Die bisherige Fassung läuft wieder."
stopp "Auch die bisherige Fassung startet nicht. Bitte die Ausgabe oben ansehen."
