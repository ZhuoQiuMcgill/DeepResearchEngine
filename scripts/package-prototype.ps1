[CmdletBinding()]
param(
    [string]$OutputPath = 'local/submission/INSE691-Prototype.zip',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$prefix = 'INSE691-Research-Studio/'
$files = [Collections.Generic.SortedDictionary[string,string]]::new([StringComparer]::Ordinal)
$validatedHashes = @{}
$required = @('Start-Research-Studio.cmd', 'RUN.md', 'scripts/start-studio.mjs',
    'package.json', 'package-lock.json', 'tsconfig.json', 'ui/package.json',
    'ui/package-lock.json', 'ui/index.html', 'ui/vite.config.ts', 'ui/studioStrategy.ts', 'ui/outputLimit.ts', 'ui/searchCapacity.ts',
    'ui/studioGuardrails.ts', 'ui/toolGuardrails.ts', 'src/core/sensitive.ts',
    'docs/testing-acceptance.md', 'docs/strategy-modules.md')

function Assert-OrdinaryPath([string]$Path) {
    $absolute = [IO.Path]::GetFullPath($Path)
    if ($absolute -ne $projectRoot -and -not $absolute.StartsWith($projectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'A source path escaped the project directory.'
    }
    $current = $absolute
    while ($current) {
        $item = Get-Item -LiteralPath $current -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw 'Symbolic links and junctions are not permitted in the package.'
        }
        if ($current -eq $projectRoot) { break }
        $current = [IO.Path]::GetDirectoryName($current)
    }
}

function Add-Source([string]$Relative) {
    $relativeName = $Relative.Replace('\', '/')
    if ($relativeName -match '(^|/)(AGENTS\.md|node_modules|\.git|\.env(?!\.example$)|local|coverage|traces)(/|$)' -or
        $relativeName -match '(?i)(\.tmp|\.log|\.tsbuildinfo|\.map|\.pem|\.key|\.zip)$') {
        throw "Forbidden source path: $relativeName"
    }
    $absolute = Join-Path $projectRoot $Relative
    Assert-OrdinaryPath $absolute
    if ((Get-Item -LiteralPath $absolute).PSIsContainer) { throw 'Expected a source file.' }
    # Scan every included file, including compiled assets, without printing its contents.
    $bytes = [IO.File]::ReadAllBytes($absolute)
    $content = [Text.Encoding]::UTF8.GetString($bytes)
    if ($content -match '(?i)-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|\bAKIA[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{30,}|\bgh[pousr]_[A-Za-z0-9]{30,}') {
        throw "Potential credential detected; package cancelled: $relativeName"
    }
    if ($relativeName.EndsWith('.env.example')) {
        foreach ($line in ($content -split '\r?\n')) {
            if ($line -match '^\s*\w*(?:API_KEY|SECRET(?:_KEY)?|PASSWORD|PRIVATE_KEY|PUBLIC_KEY)\s*=(.*)$') {
                $value = $Matches[1].Trim().Trim('"', "'")
                if ($value -and $value -notmatch '^(?:#|your[-_ ]|replace[-_ ]|change[-_ ]|example|<|placeholder)') {
                    throw "An environment example may contain a credential: $relativeName"
                }
            }
        }
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $validatedHashes[$relativeName] = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '') }
    finally { $sha.Dispose() }
    $files.Add($relativeName, $absolute)
}

function Add-Tree([string]$Relative, [string[]]$Extensions) {
    $absolute = Join-Path $projectRoot $Relative
    if (-not (Test-Path -LiteralPath $absolute)) { return }
    Assert-OrdinaryPath $absolute
    foreach ($item in Get-ChildItem -LiteralPath $absolute -Force) {
        # Exclude run artifacts and strategy evaluation reports; the report is submitted separately.
        if ($item.Name -match '^(?:\.|AGENTS\.md$|node_modules$|local$|coverage$|traces$|__pycache__$|tmp$|temp$|test-results$|artifacts$|runs$|outputs$)' -or
            ($Relative.Replace('\', '/') -eq 'src/strategies/ebd' -and $item.Name -eq 'evaluation')) { continue }
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
        $child = "$Relative/$($item.Name)"
        if ($item.PSIsContainer) { Add-Tree $child $Extensions }
        elseif ($Extensions -contains $item.Extension.ToLowerInvariant()) { Add-Source $child }
    }
}

Assert-OrdinaryPath $projectRoot
foreach ($name in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $projectRoot $name) -PathType Leaf)) {
        throw "Missing submission prerequisite: $name"
    }
}
# Explicit root files and narrowly scoped source trees; nothing else is traversed.
foreach ($name in @('Start-Research-Studio.cmd', 'RUN.md', 'README.md', 'package.json',
    'package-lock.json', 'tsconfig.json', '.env.example', 'ui/package.json',
    'ui/package-lock.json', 'ui/tsconfig.json', 'ui/vite.config.ts', 'ui/index.html', 'ui/studioStrategy.ts', 'ui/outputLimit.ts', 'ui/searchCapacity.ts',
    'ui/studioGuardrails.ts', 'ui/toolGuardrails.ts', 'ui/toolGuardrails.test.ts',
    'ui/README.md', 'ui/.env.example', 'docs/testing-acceptance.md', 'docs/local-single-turn.json',
    'docs/strategy-modules.md', 'docs/design.md', 'deploy/langfuse/docker-compose.yml',
    'deploy/langfuse/README.md')) {
    if (Test-Path -LiteralPath (Join-Path $projectRoot $name) -PathType Leaf) { Add-Source $name }
}
Add-Tree 'src' @('.ts', '.json', '.html', '.md')
Add-Tree 'tests' @('.ts', '.tsx', '.json', '.sse', '.txt')
Add-Tree 'experiments' @('.json', '.md')
foreach ($name in @('scripts/start-studio.mjs', 'scripts/package-prototype.ps1', 'scripts/analyze-runs.ts')) {
    if (Test-Path -LiteralPath (Join-Path $projectRoot $name) -PathType Leaf) { Add-Source $name }
}
Add-Tree 'ui/src' @('.ts', '.tsx', '.css', '.svg', '.png', '.jpg', '.woff2')
Add-Tree 'ui/server' @('.ts')
Add-Tree 'ui/scripts' @('.mjs', '.py')
Add-Tree 'ui/docs' @('.md')
Add-Tree 'ui/dist' @('.html', '.js', '.css', '.svg', '.png', '.jpg', '.woff2')

if ($DryRun) {
    Write-Output "Validated $($files.Count) source files. No archive written."
    $files.Keys | ForEach-Object { Write-Output ($prefix + $_) }
    return
}

if (-not [IO.Path]::IsPathRooted($OutputPath)) { $OutputPath = Join-Path $projectRoot $OutputPath }
$OutputPath = [IO.Path]::GetFullPath($OutputPath)
if (-not $OutputPath.EndsWith('.zip', [StringComparison]::OrdinalIgnoreCase)) { throw 'OutputPath must end in .zip.' }
$outputDirectory = [IO.Path]::GetDirectoryName($OutputPath)
# Refuse redirected output directories too, including a linked ancestor outside the repository.
$ancestor = $outputDirectory
while ($ancestor) {
    if (Test-Path -LiteralPath $ancestor) {
        if (((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Output directory must not use links or junctions.' }
    }
    $ancestor = [IO.Path]::GetDirectoryName($ancestor)
}
[IO.Directory]::CreateDirectory($outputDirectory) | Out-Null
$temporary = Join-Path $outputDirectory ('.prototype-' + [Guid]::NewGuid().ToString('N') + '.tmp')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$hashes = @{}
function Get-StreamHash([IO.Stream]$Stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Stream)).Replace('-', '') }
    finally { $sha.Dispose() }
}
try {
    $stream = [IO.File]::Open($temporary, [IO.FileMode]::CreateNew)
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $false)
    try {
        foreach ($pair in $files.GetEnumerator()) {
            Assert-OrdinaryPath $pair.Value
            $entry = $archive.CreateEntry($prefix + $pair.Key, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $source = [IO.File]::OpenRead($pair.Value)
            $destination = $entry.Open()
            try {
                $hashes[$entry.FullName] = Get-StreamHash $source
                if ($hashes[$entry.FullName] -ne $validatedHashes[$pair.Key]) { throw 'A source file changed during packaging. Run the command again.' }
                $source.Position = 0
                $source.CopyTo($destination)
            } finally { $source.Dispose(); $destination.Dispose() }
        }
    } finally { $archive.Dispose(); $stream.Dispose() }
    $check = [IO.Compression.ZipFile]::OpenRead($temporary)
    try {
        if ($check.Entries.Count -ne $files.Count) { throw 'Archive entry count mismatch.' }
        $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach ($entry in $check.Entries) {
            if (-not $entry.FullName.StartsWith($prefix, [StringComparison]::Ordinal) -or
                $entry.FullName.Contains('\') -or $entry.FullName -match '(^|/)\.\.(/|$)' -or
                -not $seen.Add($entry.FullName) -or -not $hashes.ContainsKey($entry.FullName)) { throw 'Unsafe archive entry.' }
            $data = $entry.Open()
            try { if ((Get-StreamHash $data) -ne $hashes[$entry.FullName]) { throw 'Archive integrity mismatch.' } }
            finally { $data.Dispose() }
        }
    } finally { $check.Dispose() }
    Move-Item -LiteralPath $temporary -Destination $OutputPath -Force
    Write-Output "Created $OutputPath ($($files.Count) files; SHA-256 content integrity verified)."
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
}
