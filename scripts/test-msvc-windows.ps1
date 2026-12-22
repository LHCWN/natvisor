[CmdletBinding()]
param(
    [string]$MsysRoot = 'C:\msys64',
    [ValidateSet('microsoft-stl')][string]$Corpus = 'microsoft-stl'
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Run this script in native Windows PowerShell 7.' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $bin = Join-Path $MsysRoot 'clang64\bin'
    $tools = @('lldb.exe', 'python.exe', 'cmake.exe', 'ninja.exe')
    foreach ($executable in $tools) {
        if (-not (Test-Path (Join-Path $bin $executable) -PathType Leaf)) {
            throw "Missing $executable in $bin. See docs/windows.md for the package list."
        }
    }
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (-not (Test-Path $vswhere -PathType Leaf)) {
        throw 'Visual Studio installation locator (vswhere.exe) is unavailable.'
    }
    $installation = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
    if ($LASTEXITCODE -ne 0 -or -not $installation) {
        throw 'Visual Studio with the x64 C++ build tools was not found.'
    }
    $vsDevCmd = Join-Path $installation.Trim() 'Common7\Tools\VsDevCmd.bat'
    if (-not (Test-Path $vsDevCmd -PathType Leaf)) { throw "Missing Visual Studio developer command script: $vsDevCmd" }
    $environmentLines = & cmd.exe /d /c "call `"$vsDevCmd`" -arch=x64 -host_arch=x64 >nul && set"
    if ($LASTEXITCODE -ne 0) { throw 'Visual Studio x64 developer environment initialization failed.' }
    foreach ($line in $environmentLines) {
        $index = $line.IndexOf('=')
        if ($index -le 0) { continue }
        $name = $line.Substring(0, $index)
        if ($name -match '\s') { continue }
        [Environment]::SetEnvironmentVariable($name, $line.Substring($index + 1), 'Process')
    }
    $env:PATH = "$bin;$env:PATH"
    $compiler = (Get-Command cl.exe -ErrorAction Stop).Source
    $env:NATVISOR_CXX = $compiler
    $env:NATVISOR_LLDB = Join-Path $bin 'lldb.exe'
    $env:NATVISOR_CMAKE = Join-Path $bin 'cmake.exe'
    $env:NATVISOR_PYTHON = Join-Path $bin 'python.exe'
    $env:NATVISOR_TARGETS = 'lldb'
    $env:NATVISOR_VIEW = 'simple'
    $env:NATVISOR_ARTIFACTS = Join-Path (Get-Location) 'artifacts\windows\MSVC'
    New-Item -ItemType Directory -Force -Path $env:NATVISOR_ARTIFACTS | Out-Null
    $environmentLog = Join-Path $env:NATVISOR_ARTIFACTS 'environment.log'
    & $env:NATVISOR_LLDB --version | Tee-Object -FilePath $environmentLog
    if ($LASTEXITCODE -ne 0) { throw 'LLDB version probe failed.' }
    & $env:NATVISOR_PYTHON --version | Tee-Object -FilePath $environmentLog -Append
    if ($LASTEXITCODE -ne 0) { throw 'Python version probe failed.' }
    & $env:NATVISOR_CMAKE --version | Select-Object -First 1 | Tee-Object -FilePath $environmentLog -Append
    if ($LASTEXITCODE -ne 0) { throw 'CMake version probe failed.' }
    cmd.exe /d /c "cl 2>&1" | Select-Object -First 3 | Tee-Object -FilePath $environmentLog -Append
    $npm = Get-Command npm.cmd -ErrorAction Stop
    & $npm.Source run test:debuggers -- --live "--corpus=$Corpus"
    if ($LASTEXITCODE -ne 0) { throw "MSVC PDB debugger suite failed for $Corpus." }
    $pdb = Get-ChildItem -Path (Join-Path $env:NATVISOR_ARTIFACTS 'build') -Filter 'natvisor_fixture.pdb' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $pdb) { throw 'The MSVC fixture build did not produce natvisor_fixture.pdb.' }
} finally {
    Pop-Location
}
