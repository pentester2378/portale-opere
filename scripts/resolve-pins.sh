#!/usr/bin/env bash
# Confronta azioni e scanner di ci-security.yml con le ultime release disponibili.
# Azioni: ultima release stabile (qualsiasi versione principale) e SHA del commit.
# Scanner: ultima release e digest dell'immagine (indice multi-architettura).
# Per ogni voce indica cosa e in uso nel workflow e se serve un aggiornamento.
# Sola lettura: interroga GitHub e i registri, non modifica nulla.
set -euo pipefail

WF=.github/workflows/ci-security.yml

# Estrae un campo da un JSON letto da stdin (node e sempre presente nel devcontainer).
json() { node -pe "JSON.parse(require('fs').readFileSync(0,'utf8'))$1"; }

# Ultima release stabile vX.Y.Z di un'azione, confrontata con quella in uso.
action_pin() { # repo
  local repo="$1" tag sha used
  tag=$(gh api "repos/$repo/releases?per_page=100" --jq '
    [.[] | select((.draft or .prerelease) | not) | .tag_name
         | select(test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))]
    | sort_by(ltrimstr("v") | split(".") | map(tonumber)) | last')
  sha=$(gh api "repos/$repo/commits/$tag" --jq .sha)
  used=$(grep -oE "uses: $repo(/[a-z-]+)?@[0-9a-f]{40} # v[0-9.]+" "$WF" | head -n1 | sed 's/.*# //' || true)
  printf '%-22s ultima %-9s %s | in uso %-9s %s\n' "$repo" "$tag" "$sha" "${used:-assente}" \
    "$([ "$used" = "$tag" ] && echo OK || echo AGGIORNARE)"
}

# Digest dell'ultima release di un'immagine, confrontato con quello nel workflow.
image_digest() { # registro repo tag
  local reg="$1" repo="$2" tag="$3" token url digest used
  if [ "$reg" = "docker.io" ]; then
    token=$(curl -fsS "https://auth.docker.io/token?service=registry.docker.io&scope=repository:$repo:pull" | json .token)
    url="https://registry-1.docker.io/v2/$repo/manifests/$tag"
  else
    token=$(curl -fsS "https://$reg/token?scope=repository:$repo:pull" | json .token)
    url="https://$reg/v2/$repo/manifests/$tag"
  fi
  digest=$(curl -fsSI -H "Authorization: Bearer $token" \
    -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json" \
    "$url" | tr -d '\r' | awk 'tolower($1)=="docker-content-digest:" {print $2}')
  used=$(grep -oE "$repo@sha256:[0-9a-f]{64}" "$WF" | head -n1 | sed 's/.*@//' || true)
  printf '%-22s ultima %-9s %s | %s\n' "$repo" "$tag" "$digest" \
    "$([ "$used" = "$digest" ] && echo OK || echo "AGGIORNARE (in uso ${used:-assente})")"
}

echo "== Azioni (ultima release stabile, SHA del commit)"
action_pin actions/checkout
action_pin github/codeql-action
action_pin actions/upload-artifact
action_pin actions/download-artifact

echo
echo "== Scanner (ultima release, digest dell'immagine)"
semgrep=$(gh api repos/semgrep/semgrep/releases/latest --jq .tag_name)
gitleaks=$(gh api repos/gitleaks/gitleaks/releases/latest --jq .tag_name)
trivy=$(gh api repos/aquasecurity/trivy/releases/latest --jq .tag_name)

# Le versioni di Trivy compromesse nel marzo 2026 non vanno mai usate.
case "${trivy#v}" in
  0.69.4|0.69.5|0.69.6) echo "STOP: Trivy ${trivy#v} e una versione compromessa" >&2; exit 1 ;;
esac

image_digest docker.io semgrep/semgrep "${semgrep#v}"
image_digest ghcr.io gitleaks/gitleaks "$gitleaks"
image_digest ghcr.io aquasecurity/trivy "${trivy#v}"
