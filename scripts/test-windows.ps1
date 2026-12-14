[CmdletBinding()]
param(
    [string]$MsysRoot = 'C:\msys64',
    [ValidateSet('CLANG64', 'UCRT64')][string]$Profile = 'CLANG64',
    [ValidateSet('glm', 'nlohmann-json')][string[]]$Corpus = @()
)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $artifacts = Join-Path (Get-Location) "artifacts\windows\$Profile"
    $env:NATVISOR_ARTIFACTS = $artifacts
    New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
    & (Join-Path $PSScriptRoot 'bootstrap-windows.ps1') -MsysRoot $MsysRoot -Profile $Profile |
        Tee-Object -FilePath (Join-Path $env:NATVISOR_ARTIFACTS 'environment.log')
    $npm = Get-Command npm.cmd -ErrorAction Stop
    if ($Corpus.Count -eq 0) {
        & $npm.Source run test:debuggers -- --live
        if ($LASTEXITCODE -ne 0) { throw "Debugger suite failed for $Profile." }
    } else {
        $failed = @()
        foreach ($id in $Corpus) {
            $env:NATVISOR_ARTIFACTS = Join-Path $artifacts $id
            if ($id -eq 'glm') {
                $env:NATVISOR_CORPUS_REPORTS = $env:NATVISOR_ARTIFACTS
                & $npm.Source run test:corpus -- $id
                if ($LASTEXITCODE -ne 0) {
                    $failed += $id
                    continue
                }
            }
            & $npm.Source run test:debuggers -- --live "--corpus=$id"
            if ($LASTEXITCODE -ne 0) { $failed += $id }
        }
        if ($failed.Count) { throw "Corpus tests failed for $Profile ($($failed -join ', '))." }
    }
} finally {
    Pop-Location
}
