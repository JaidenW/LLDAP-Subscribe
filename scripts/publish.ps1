param(
  [string]$Version = '0.1.0',
  [switch]$Publish
)
$ErrorActionPreference = 'Stop'
$releaseArguments = @((Join-Path $PSScriptRoot 'release.mjs'), '--version', $Version)
if ($Publish) { $releaseArguments += '--publish' }
& node @releaseArguments
if ($LASTEXITCODE -ne 0) { throw 'Release did not complete. See the message above.' }
