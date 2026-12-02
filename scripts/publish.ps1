param(
  [string]$Version,
  [switch]$Publish
)
$ErrorActionPreference = 'Stop'
if (-not $Version) {
  $Version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).version
}
$releaseArguments = @((Join-Path $PSScriptRoot 'release.mjs'), '--version', $Version)
if ($Publish) { $releaseArguments += '--publish' }
& node @releaseArguments
if ($LASTEXITCODE -ne 0) { throw 'Release did not complete. See the message above.' }
