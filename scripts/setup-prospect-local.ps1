[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$localEnvPath = Join-Path $repoRoot ".env.prospect.local"
$testEnvPath = Join-Path $repoRoot ".env.prospect.test.local"

if ((Test-Path -LiteralPath $localEnvPath) -or (Test-Path -LiteralPath $testEnvPath)) {
  if ((Test-Path -LiteralPath $localEnvPath) -and (Test-Path -LiteralPath $testEnvPath)) {
    Write-Host "Ambiente local já configurado; nenhum arquivo foi sobrescrito."
    Write-Host "Use: docker compose --env-file .env.prospect.local -f Back_end/infra/docker-compose.local.yml up --build -d"
    exit 0
  }

  throw "Configuração local incompleta. Preserve o arquivo existente e restaure o par .env.prospect.local/.env.prospect.test.local antes de continuar."
}

function New-HexSecret([int]$byteCount) {
  $bytes = New-Object byte[] $byteCount
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
  }
  finally {
    $generator.Dispose()
  }
  return ([System.BitConverter]::ToString($bytes)).Replace("-", "").ToLowerInvariant()
}

$postgresUser = "leadforge_local_user"
$postgresPassword = New-HexSecret 16
$authSecret = New-HexSecret 32
$vaultKey = New-HexSecret 32
$workerKey = New-HexSecret 32
$adminEmail = "admin.prospect.local@leadforge.test"
$adminPassword = "LfLocal!$(New-HexSecret 8)"

$localContent = @"
# Gerado por scripts/setup-prospect-local.ps1. Local apenas; não versionar.
POSTGRES_USER=$postgresUser
POSTGRES_PASSWORD=$postgresPassword
DATABASE_URL=postgresql://${postgresUser}:${postgresPassword}@127.0.0.1:55432/leadforge_local
AUTH_SECRET=$authSecret
AUTH_URL=http://localhost:3000
AUTH_TRUST_HOST=true
ACCESS_VAULT_KEY=$vaultKey
NEXT_PUBLIC_BASE_URL=http://localhost:3000
DEFAULT_TENANT_ID=leadforge
ADMIN_EMAIL=$adminEmail
ADMIN_PASSWORD=$adminPassword
LEADFORGE_PROSPECT_WORKER_KEY=$workerKey
PROSPECT_WORKER_KEY=$workerKey
AI_FEATURES_ENABLED=false
AI_AUTO_REPLY_ENABLED=false
"@

$testContent = @"
# Gerado por scripts/setup-prospect-local.ps1. Exclusivo para testes destrutivos.
TEST_DATABASE_URL=postgresql://${postgresUser}:${postgresPassword}@127.0.0.1:55433/leadforge_test
"@

[System.IO.File]::WriteAllText($localEnvPath, $localContent, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($testEnvPath, $testContent, [System.Text.UTF8Encoding]::new($false))

Write-Host "Credenciais locais geradas sem reutilizar segredos de produção."
Write-Host "Login: $adminEmail"
Write-Host "Senha: $adminPassword"
Write-Host "Os valores completos ficaram nos dois arquivos .env.prospect.*.local ignorados pelo Git."
