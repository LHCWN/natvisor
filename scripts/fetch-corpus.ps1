[CmdletBinding()]
param(
    [string]$Destination = (Join-Path $PSScriptRoot '..\artifacts\corpus\cache'),
    [string[]]$Project = @('glm', 'nlohmann-json')
)
$ErrorActionPreference = 'Stop'
$manifest = Get-Content -Raw (Join-Path $PSScriptRoot '../tests/corpus/manifest.json') | ConvertFrom-Json
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
foreach ($id in $Project) {
    $entry = $manifest.projects | Where-Object id -eq $id
    if (-not $entry) { throw "Unknown corpus project $id" }
    $name = if ($entry.checkout) { $entry.checkout } else { $entry.id }
    $path = Join-Path $Destination $name
    if (-not (Test-Path $path)) {
        & git init $path
        if ($LASTEXITCODE -ne 0) { throw "Could not create checkout for $id" }
        & git -C $path fetch --depth=1 $entry.repository $entry.revision
        if ($LASTEXITCODE -ne 0) { throw "Could not fetch $id at $($entry.revision)" }
        & git -C $path checkout --detach FETCH_HEAD
        if ($LASTEXITCODE -ne 0) { throw "Could not check out $id" }
    }
    $revision = & git -C $path rev-parse HEAD
    if ($LASTEXITCODE -ne 0 -or $revision -ne $entry.revision) { throw "Unexpected revision in $path" }
    if (-not (Test-Path (Join-Path $path $entry.natvis))) { throw "Missing $($entry.natvis) in $path" }
}
