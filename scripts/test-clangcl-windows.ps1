[CmdletBinding()]
param(
    [string]$MsysRoot = 'C:\msys64',
    [string]$ClangCl = ''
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
    if (-not $ClangCl) {
        $candidates = @(
            (Join-Path $installation.Trim() 'VC\Tools\Llvm\x64\bin\clang-cl.exe'),
            (Join-Path ${env:ProgramFiles} 'LLVM\bin\clang-cl.exe')
        )
        foreach ($candidate in $candidates) {
            if ($candidate -and (Test-Path $candidate -PathType Leaf)) {
                $ClangCl = $candidate
                break
            }
        }
    }
    if (-not $ClangCl) {
        $command = Get-Command clang-cl.exe -ErrorAction SilentlyContinue
        if ($command) { $ClangCl = $command.Source }
    }
    if (-not $ClangCl -or -not (Test-Path $ClangCl -PathType Leaf)) {
        throw 'clang-cl.exe was not found. Install the LLVM toolchain or Visual Studio Clang component.'
    }
    $env:NATVISOR_CXX = $ClangCl
    $env:NATVISOR_LLDB = Join-Path $bin 'lldb.exe'
    $env:NATVISOR_CMAKE = Join-Path $bin 'cmake.exe'
    $env:NATVISOR_PYTHON = Join-Path $bin 'python.exe'
    $env:NATVISOR_TARGETS = 'lldb'
    $env:NATVISOR_PDB_SUBSET = '1'
    $env:NATVISOR_ARTIFACTS = Join-Path (Get-Location) 'artifacts\windows\CLANGCL'
    New-Item -ItemType Directory -Force -Path $env:NATVISOR_ARTIFACTS | Out-Null
    $environmentLog = Join-Path $env:NATVISOR_ARTIFACTS 'environment.log'
    & $ClangCl --version | Tee-Object -FilePath $environmentLog
    if ($LASTEXITCODE -ne 0) { throw 'clang-cl version probe failed.' }
    & $env:NATVISOR_LLDB --version | Tee-Object -FilePath $environmentLog -Append
    if ($LASTEXITCODE -ne 0) { throw 'LLDB version probe failed.' }
    & $env:NATVISOR_PYTHON --version | Tee-Object -FilePath $environmentLog -Append
    if ($LASTEXITCODE -ne 0) { throw 'Python version probe failed.' }
    & $env:NATVISOR_CMAKE --version | Select-Object -First 1 | Tee-Object -FilePath $environmentLog -Append
    if ($LASTEXITCODE -ne 0) { throw 'CMake version probe failed.' }
    $npm = Get-Command npm.cmd -ErrorAction Stop
    & $npm.Source run test:debuggers -- --live
    if ($LASTEXITCODE -ne 0) { throw 'clang-cl PDB debugger suite failed.' }
    $pdb = Get-ChildItem -Path (Join-Path $env:NATVISOR_ARTIFACTS 'build') -Filter 'natvisor_fixture.pdb' -Recurse -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $pdb) { throw 'The clang-cl fixture build did not produce natvisor_fixture.pdb.' }
} finally {
    Pop-Location
}
