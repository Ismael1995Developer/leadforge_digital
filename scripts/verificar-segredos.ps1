# Checagem local antes de commit/push. Não imprime valor de segredo.
# Uso, com os arquivos já no stage: powershell -File scripts/verificar-segredos.ps1
$ErrorActionPreference = "Stop"

$staged = @(git diff --cached --name-only --diff-filter=ACMR)
if ($staged.Count -eq 0) {
  Write-Host "Nada no stage."
  exit 0
}

$blocked = @()
foreach ($path in $staged) {
  $normalized = $path -replace '\\', '/'
  $isExample = $normalized -match '(^|/)\.env\.example$'
  $privateName = $normalized -match '(^|/)\.env($|\.)|client_secret_.+\.json|\.(pem|p12|pfx|dump|bak)$|\.sql\.gz$|(^|/)id_rsa$|(^|/)id_ed25519$|(^|/)\.backups/|docs/reliability/private/'
  if ($privateName -and -not $isExample) {
    $blocked += $normalized
  }
}

if ($blocked.Count -gt 0) {
  Write-Host "Arquivo privado no stage. Tire do stage e guarde fora do Git:"
  $blocked | ForEach-Object { Write-Host " - $_" }
  exit 1
}

$gitleaks = Get-Command gitleaks -ErrorAction SilentlyContinue
if ($gitleaks) {
  & gitleaks.Source protect --staged --redact --no-banner
  exit $LASTEXITCODE
}

Write-Host "Gitleaks nao esta no PATH. A checagem cobriu so nomes de arquivo."
exit 0
