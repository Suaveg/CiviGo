# Lokalny skrypt Opcji B: pobiera esesja.pl z domowego IP i wypycha docs/data/esesja-cache.json na GitHub
$ErrorActionPreference = "Stop"

# Przejdź do katalogu głównego repozytorium (zakładamy, że skrypt leży w scripts/)
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

Write-Host "[1/4] git pull --rebase..."
git pull --rebase origin main

Write-Host "[2/4] node scripts/fetch-esesja.mjs..."
node scripts/fetch-esesja.mjs

Write-Host "[3/4] Sprawdzanie zmian w docs/data/esesja-cache.json..."
$diff = git status --porcelain docs/data/esesja-cache.json
if (-not $diff) {
  Write-Host "Brak zmian w esesja-cache.json. Koniec."
  exit 0
}

Write-Host "[4/4] Commit i push..."
git add docs/data/esesja-cache.json
$ts = Get-Date -Format "yyyy-MM-dd HH:mm"
git commit -m "chore(data): update esesja-cache.json (local $ts)"
git push origin main

Write-Host "Gotowe! Możesz poczekać na harmonogram Update LocalWatch feed albo odpalić go ręcznie."
