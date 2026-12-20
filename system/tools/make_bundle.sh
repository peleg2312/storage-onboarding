#!/bin/sh
# Make the offline install bundle: source, tests, Containerfile, manifests, README.
# Left out: caches, databases, backups (*.tgz, *.tar.gz) and key/cert files, in case any lie around.
# Usage: tools/make_bundle.sh [version]   ->  dist/onboarding-system-<version>.tar.gz (+ .sha256)
# Check on the other side:  cd dist && sha256sum -c onboarding-system-<version>.tar.gz.sha256
set -eu
cd "$(dirname "$0")/.."
VER="${1:-$(date +%Y.%m.%d)}"
case "$VER" in
  *[!A-Za-z0-9._-]*|"") echo "version: letters, digits, dot, dash, underscore only" >&2; exit 2 ;;
esac
NAME="onboarding-system-$VER"
mkdir -p dist
tar --exclude='__pycache__' --exclude='*.pyc' --exclude='.pytest_cache' --exclude='node_modules' \
    --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' \
    --exclude='*.tar.gz' --exclude='*.tgz' --exclude='*.pem' --exclude='*.key' --exclude='.env' \
    --exclude='./dist' --exclude='./.git' --exclude='./data' \
    --sort=name --owner=0 --group=0 --numeric-owner \
    --transform "s,^\.,$NAME," -czf "dist/$NAME.tar.gz" .
(cd dist && sha256sum "$NAME.tar.gz" > "$NAME.tar.gz.sha256")
echo "dist/$NAME.tar.gz"
