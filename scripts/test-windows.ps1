[CmdletBinding()]
param(
    [string]$MsysRoot = 'C:\msys64',
    [ValidateSet('CLANG64', 'UCRT64')][string]$Profile = 'CLANG64'
)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $env:NATVISOR_ARTIFACTS = Join-Path (Get-Location) "artifacts\windows\$Profile"
    New-Item -ItemType Directory -Force -Path $env:NATVISOR_ARTIFACTS | Out-Null
    & (Join-Path $PSScriptRoot 'bootstrap-windows.ps1') -MsysRoot $MsysRoot -Profile $Profile |
        Tee-Object -FilePath (Join-Path $env:NATVISOR_ARTIFACTS 'environment.log')
    $npm = Get-Command npm.cmd -ErrorAction Stop
    & $npm.Source run test:debuggers -- --live
    if ($LASTEXITCODE -ne 0) { throw "Debugger suite failed for $Profile." }
} finally {
    Pop-Location
}
