[CmdletBinding()]
param(
    [string]$MsysRoot = 'C:\msys64',
    [ValidateSet('CLANG64', 'UCRT64')][string]$Profile = 'CLANG64'
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Run this script in native Windows PowerShell 7.' }
$bin = Join-Path $MsysRoot ($Profile.ToLowerInvariant() + '\bin')
$compiler = if ($Profile -eq 'CLANG64') { 'clang++.exe' } else { 'g++.exe' }
$tools = @($compiler, 'gdb.exe', 'cmake.exe', 'ninja.exe', 'python.exe')
if ($Profile -eq 'CLANG64') { $tools += 'lldb.exe' }
foreach ($executable in $tools) {
    if (-not (Test-Path (Join-Path $bin $executable) -PathType Leaf)) {
        throw "Missing $executable in $bin. See docs/windows.md for the package list."
    }
}
$node = Get-Command node.exe -ErrorAction Stop
$nodeMajor = & $node.Source -p 'Number(process.versions.node.split(".")[0])'
if ($LASTEXITCODE -ne 0 -or [int]$nodeMajor -lt 22) { throw 'Node.js 22 or newer is required.' }
$env:PATH = "$bin;$env:PATH"
$env:NATVISOR_CXX = Join-Path $bin $compiler
$env:NATVISOR_GDB = Join-Path $bin 'gdb.exe'
$env:NATVISOR_CMAKE = Join-Path $bin 'cmake.exe'
$env:NATVISOR_PYTHON = Join-Path $bin 'python.exe'
$env:NATVISOR_TARGETS = 'gdb'
if ($Profile -eq 'CLANG64') {
    $env:NATVISOR_LLDB = Join-Path $bin 'lldb.exe'
    $env:NATVISOR_TARGETS = 'gdb,lldb'
}

& $env:NATVISOR_CXX --version
if ($LASTEXITCODE -ne 0) { throw 'Compiler version probe failed.' }
& $env:NATVISOR_GDB -nx -batch -ex 'show version' -ex 'python import gdb, sys; print(sys.version)'
if ($LASTEXITCODE -ne 0) { throw 'GDB embedded Python probe failed.' }
if ($Profile -eq 'CLANG64') {
    & $env:NATVISOR_LLDB --version
    if ($LASTEXITCODE -ne 0) { throw 'LLDB version probe failed.' }
    & $env:NATVISOR_LLDB --no-lldbinit --batch -o 'script import lldb, sys; print(sys.version)'
    if ($LASTEXITCODE -ne 0) { throw 'LLDB embedded Python probe failed.' }
}
