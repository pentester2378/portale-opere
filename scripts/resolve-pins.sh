#!/usr/bin/env bash
# Risolve le versioni piu recenti di azioni e scanner usati da ci-security.yml
# e stampa lo SHA del commit (azioni) o il digest dell'immagine (scanner).
# Sola lettura: interroga GitHub e i registri, non modifica nulla.
set -euo pipefail

# Estrae un campo da un JSON letto da stdin (node e sempre presente nel devcontainer).
json() { node -pe "JSON.parse(require('fs').readFileSync(0,'utf8'))$1"; }

# Ultima release di un'azione per una versione principale, con lo SHA del commit.
action_pin() { # repo major
  local repo="$1" major="$2" tag sha
  tag=$(gh api "repos/$repo/releases?per_page=50" \
        --jq "[.[] | select(.tag_name | startswith(\"v$major.\"))][0].tag_name")
  sha=$(gh api "repos/$repo/commits/$tag" --jq .sha)
  printf '%-22s %-10s %s\n' "$repo" "$tag" "$sha"
}

# Digest di un'immagine (indice multi-architettura) su Docker Hub o ghcr.io.
image_digest() { # registro repo tag
  local reg="$1" repo="$2" tag="$3" token url
  if [ "$reg" = "docker.io" ]; then
    token=$(curl -fsS "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull" | json .token)
    url="https://registry-1.docker.io/v2/$repo/manifests/$tag"
  else
    token=$(curl -fsS "https://$reg/token?scope=repository:$repo:pull" | json .token)
    url="https://$reg/v2/$repo/manifests/$tag"
  fi
  curl -fsSI -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    "$url" | tr -d '\r' | awk -v ref="$reg/$repo:$tag" 'tolower($1)=="docker-content-digest:" {print ref, $2}'
}

echo "== Azioni (ultima release della versione principale, SHA del commit)"
action_pin actions/checkout 6
action_pin github/codeql-action 4

echo
echo "== Scanner (ultima release, digest dell'immagine)"
semgrep=$(gh api repos/semgrep/semgrep/releases/latest --jq .tag_name)
gitleaks=$(gh api repos/gitleaks/gitleaks/releases/latest --jq .tag_name)
trivy=$(gh api repos/aquasecurity/trivy/releases/latest --jq .tag_name)
image_digest docker.io semgrep/semgrep "${semgrep#v}"
image_digest ghcr.io gitleaks/gitleaks "$gitleaks"
image_digest ghcr.io aquasecurity/trivy "${trivy#v}"

# Le versioni di Trivy compromesse nel marzo 2026 non vanno mai usate.
case "${trivy#v}" in
  0.69.4|0.69.5|0.69.6) echo "STOP: Trivy ${trivy#v} e una versione compromessa" >&2; exit 1 ;;
esac
