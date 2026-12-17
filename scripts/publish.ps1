param(
  [string]$Version,
  [switch]$Publish
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if (-not $Version) {
  $Version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version
}
$releaseArguments = @((Join-Path $PSScriptRoot 'release.mjs'), '--version', $Version)
if ($Publish) { $releaseArguments += '--publish' }
# With -Publish the publisher commits and pushes GitHub main, publishes the
# Docker images, then tags and creates the GitHub release. Docker Hub auth
# reuses the saved one-time `docker login -u watlingj` (no-expiry token);
# prompt only when no saved login exists and the version is not already
# published (tag + GitHub release), so reruns never ask for a token.
function Test-AlreadyPublished {
  # Missing release is expected: gh writes 'release not found' to stderr
  # and exits non-zero. Windows PowerShell 5.1 makes redirected native
  # stderr terminating under $ErrorActionPreference='Stop' (it ignores
  # $PSNativeCommandUseErrorActionPreference), so scope 'Continue' to
  # this probe and judge by $LASTEXITCODE only.
  $ErrorActionPreference = 'Continue'
  & gh release view "v$Version" --repo 'JaidenW/LLDAP-Subscribe' *> $null
  if ($LASTEXITCODE -ne 0) { return $false }
  $tag = & git ls-remote --tags origin "refs/tags/v$Version" 2>$null
  return $LASTEXITCODE -eq 0 -and [bool]$tag
}
function Test-SavedDockerLogin {
  # Credential-helper probe may legitimately fail (no saved login) with
  # stderr; keep it non-terminating on PowerShell 5.1.
  $ErrorActionPreference = 'Continue'
  $username = if ($env:DOCKERHUB_USERNAME) { $env:DOCKERHUB_USERNAME } else { 'watlingj' }
  $configDir = if ($env:DOCKER_CONFIG) { $env:DOCKER_CONFIG } else { Join-Path $HOME '.docker' }
  $configPath = Join-Path $configDir 'config.json'
  if (-not (Test-Path -LiteralPath $configPath)) { return $false }
  try { $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json } catch { return $false }
  $registry = 'https://index.docker.io/v1/'
  $helper = $null
  if ($config.credHelpers) {
    foreach ($key in @($registry, 'index.docker.io/v1', 'registry-1.docker.io')) {
      if ($config.credHelpers.PSObject.Properties[$key]) { $helper = $config.credHelpers.$key; break }
    }
  }
  if (-not $helper) { $helper = $config.credsStore }
  if ($helper -and $helper -match '^[a-zA-Z0-9._-]+$') {
    $saved = $registry | & "docker-credential-$helper" get 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $saved) { return $false }
    try { return ($saved | ConvertFrom-Json).Username -eq $username } catch { return $false }
    finally { $saved = $null }
  }
  if ($config.auths -and $config.auths.PSObject.Properties[$registry]) {
    $auth = $config.auths.$registry.auth
    if ($auth) {
      $decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($auth))
      return $decoded.Split(':')[0] -eq $username
    }
  }
  return $false
}
$credential = $null
try {
  if ($Publish -and -not $env:DOCKERHUB_TOKEN -and -not (Test-AlreadyPublished) -and -not (Test-SavedDockerLogin)) {
    if (-not $env:DOCKERHUB_USERNAME) { $env:DOCKERHUB_USERNAME = 'watlingj' }
    Write-Host "No saved Docker Hub login for $env:DOCKERHUB_USERNAME. Tip: create a no-expiry Read & Write token at hub.docker.com, run 'docker login -u $env:DOCKERHUB_USERNAME' once, and publishing will never prompt again."
    $credential = Read-Host "Docker Hub access token for $env:DOCKERHUB_USERNAME (Read & Write)" -AsSecureString
    $env:DOCKERHUB_TOKEN = [System.Net.NetworkCredential]::new('', $credential).Password
  }
  & node @releaseArguments
  if ($LASTEXITCODE -ne 0) {
    throw 'Release did not complete. See the message above; rerunning the same command resumes unfinished stages.'
  }
} finally {
  if ($credential) {
    Remove-Item Env:DOCKERHUB_TOKEN -ErrorAction SilentlyContinue
    $credential.Dispose()
  }
}
