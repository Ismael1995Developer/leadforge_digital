# Checagem local de segredos. Não imprime valor de segredo.
#
# Antes do commit, com os arquivos já no stage:
#   powershell -File scripts/verificar-segredos.ps1
# Antes do push (o hook .githooks/pre-push chama assim): confere os commits
# que ainda não estão em nenhum remoto conhecido.
#   powershell -File scripts/verificar-segredos.ps1 -Push [<commit> ...]
#
# Falha fechada: sem gitleaks (>= 8.19), a checagem sai com 1.
# O gitleaks é procurado em $env:GITLEAKS_PATH e, depois, no PATH.
param(
  [switch]$Push,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Commits
)

# "Continue": no Windows PowerShell 5.1, stderr de comando nativo com a saída
# redirecionada (caso do hook) vira erro e derrubaria o script com "Stop".
# O resultado de cada comando nativo é conferido por $LASTEXITCODE.
$ErrorActionPreference = "Continue"

function Stop-Checagem([string]$mensagem) {
  Write-Host $mensagem
  Write-Host "Checagem de segredos bloqueada. Nao use --no-verify."
  exit 1
}

if ($Push) {
  if (-not $Commits -or $Commits.Count -eq 0) { $Commits = @("HEAD") }
  $shas = @()
  foreach ($commit in $Commits) {
    $sha = git rev-parse --verify --quiet "$commit^{commit}"
    if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[0-9a-f]{40,64}$') {
      Stop-Checagem "Commit invalido: $commit"
    }
    $shas += $sha
  }
  $revs = $shas + @("--not", "--remotes")
  $novos = @(git rev-list @revs)
  if ($LASTEXITCODE -ne 0) { Stop-Checagem "git rev-list falhou." }
  if ($novos.Count -eq 0) {
    Write-Host "Nenhum commit novo para enviar."
    exit 0
  }
  $paths = @(git log --format= --name-only --diff-filter=ACMR @revs)
  if ($LASTEXITCODE -ne 0) { Stop-Checagem "git log falhou." }
  $paths = @($paths | Where-Object { $_ } | Sort-Object -Unique)
} else {
  $paths = @(git diff --cached --name-only --diff-filter=ACMR)
  if ($LASTEXITCODE -ne 0) { Stop-Checagem "git diff --cached falhou." }
  if ($paths.Count -eq 0) {
    Write-Host "Nada no stage."
    exit 0
  }
}

$blocked = @()
foreach ($path in $paths) {
  $normalized = $path -replace '\\', '/'
  $isExample = $normalized -match '(^|/)\.env\.example$'
  $privateName = $normalized -match '(^|/)\.env($|\.)|client_secret_.+\.json|\.(pem|p12|pfx|dump|bak)$|\.sql\.gz$|(^|/)id_rsa$|(^|/)id_ed25519$|(^|/)\.backups/|docs/reliability/private/'
  if ($privateName -and -not $isExample) {
    $blocked += $normalized
  }
}

if ($blocked.Count -gt 0) {
  Write-Host "Arquivo privado no stage ou nos commits a enviar. Tire do Git e guarde fora dele:"
  $blocked | ForEach-Object { Write-Host " - $_" }
  exit 1
}

$gitleaks = $null
if ($env:GITLEAKS_PATH) {
  if (-not (Test-Path -LiteralPath $env:GITLEAKS_PATH -PathType Leaf)) {
    Stop-Checagem "GITLEAKS_PATH nao aponta para um arquivo."
  }
  $gitleaks = $env:GITLEAKS_PATH
} else {
  $found = Get-Command gitleaks -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { $gitleaks = $found.Source }
}
if (-not $gitleaks) {
  Stop-Checagem "Gitleaks nao encontrado (PATH ou GITLEAKS_PATH)."
}

if ($Push) {
  & $gitleaks git --log-opts ($revs -join ' ') --redact --no-banner --verbose .
} else {
  & $gitleaks git --pre-commit --staged --redact --no-banner --verbose .
}
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host "Gitleaks saiu com $code (vazamento encontrado ou erro). Nada foi liberado."
  exit 1
}
exit 0
