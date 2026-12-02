# Install the mcp-inspector CLI from GitHub.
#
#   irm https://raw.githubusercontent.com/Dhananjay-JSR/mcp-inspector/main/scripts/install-cli.ps1 | iex
#
# Re-run the same command to update. The checkout lives in
# %USERPROFILE%\.mcp-inspector\src, and mcp-inspector.cmd is written to
# %USERPROFILE%\.mcp-inspector\bin.
#
# Options can be passed when the script is run directly:
#   .\install-cli.ps1 -Ref v1.0.0 -Bin C:\tools\bin -NoPath
#
# The same settings are available as environment variables before piping:
#   $env:MCP_INSPECTOR_REF = "v1.0.0"; irm ... | iex

[CmdletBinding()]
param(
    [string]$Ref,
    [string]$HomeDir,
    [string]$BinDir,
    [string]$Repo,
    [switch]$NoPath
)

$ErrorActionPreference = "Stop"

if (-not $Ref) {
    $Ref = if ($env:MCP_INSPECTOR_REF) { $env:MCP_INSPECTOR_REF } else { "main" }
}
if (-not $HomeDir) {
    $HomeDir = if ($env:MCP_INSPECTOR_HOME) { $env:MCP_INSPECTOR_HOME } else { Join-Path $HOME ".mcp-inspector" }
}
if (-not $BinDir) {
    $BinDir = if ($env:MCP_INSPECTOR_BIN_DIR) { $env:MCP_INSPECTOR_BIN_DIR } else { Join-Path $HomeDir "bin" }
}
if (-not $Repo) {
    $Repo = if ($env:MCP_INSPECTOR_REPO) { $env:MCP_INSPECTOR_REPO } else { "https://github.com/Dhananjay-JSR/mcp-inspector.git" }
}

$SrcDir = Join-Path $HomeDir "src"
$CliJs = Join-Path $SrcDir "packages\cli\dist\cli.js"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "git is required. Install Git and try again."
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 22.14 or newer is required: https://nodejs.org"
}

$nodeVersion = (& node -p "process.versions.node").Trim()
$nodeParts = $nodeVersion.Split(".")
if ([int]$nodeParts[0] -lt 22 -or ([int]$nodeParts[0] -eq 22 -and [int]$nodeParts[1] -lt 14)) {
    throw "Node.js 22.14 or newer is required (found $nodeVersion)."
}

function Get-YarnVersion {
    try {
        return (& yarn --version 2>$null)
    }
    catch {
        return $null
    }
}

$yarnVersion = Get-YarnVersion
if (-not $yarnVersion -or -not ([string]$yarnVersion).StartsWith("1.22.")) {
    if (Get-Command corepack -ErrorAction SilentlyContinue) {
        try {
            $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
            & corepack enable | Out-Null
            & corepack prepare yarn@1.22.22 --activate | Out-Null
        }
        catch {
        }
    }
    $yarnVersion = Get-YarnVersion
}
if (-not $yarnVersion -or -not ([string]$yarnVersion).StartsWith("1.22.")) {
    throw "Yarn 1.22 is required (found '$yarnVersion'). Install it with: npm install -g yarn@1.22.22"
}

New-Item -ItemType Directory -Force -Path $HomeDir | Out-Null

if (Test-Path (Join-Path $SrcDir ".git")) {
    Write-Host "Updating $SrcDir to $Ref..."
    & git -C $SrcDir fetch --depth 1 --tags origin $Ref
    if ($LASTEXITCODE -ne 0) {
        throw "Could not fetch $Ref from $Repo."
    }
    & git -C $SrcDir reset --hard --quiet FETCH_HEAD
    if ($LASTEXITCODE -ne 0) {
        throw "Could not check out $Ref."
    }
}
elseif (Test-Path $SrcDir) {
    throw "$SrcDir exists but is not a git checkout. Move it or set MCP_INSPECTOR_HOME."
}
else {
    Write-Host "Cloning $Repo at $Ref..."
    & git clone --depth 1 --branch $Ref $Repo $SrcDir
    if ($LASTEXITCODE -ne 0) {
        throw "Could not clone $Repo."
    }
}

Push-Location $SrcDir
try {
    Write-Host "Installing dependencies..."
    & yarn install --frozen-lockfile --non-interactive
    if ($LASTEXITCODE -ne 0) {
        throw "yarn install failed."
    }

    Write-Host "Building the CLI..."
    & yarn build:core
    if ($LASTEXITCODE -ne 0) {
        throw "yarn build:core failed."
    }
    & yarn build:cli
    if ($LASTEXITCODE -ne 0) {
        throw "yarn build:cli failed."
    }
}
finally {
    Pop-Location
}

if (-not (Test-Path $CliJs)) {
    throw "The build did not produce $CliJs."
}

New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

$wrapper = Join-Path $BinDir "mcp-inspector.cmd"
$cmd = "@echo off`r`nnode `"$CliJs`" %*`r`n"
Set-Content -Path $wrapper -Value $cmd -Encoding ASCII

$pathAdded = $false
if (-not $NoPath) {
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $entries = @()
    if ($userPath) {
        $entries = @($userPath -split ";" | Where-Object { $_ })
    }
    if ($entries -notcontains $BinDir) {
        $newPath = (@($entries) + $BinDir) -join ";"
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        $pathAdded = $true
    }

    $sessionEntries = @($env:Path -split ";" | Where-Object { $_ })
    if ($sessionEntries -notcontains $BinDir) {
        $env:Path = "$BinDir;$env:Path"
    }
}

$onPath = (@($env:Path -split ";" | Where-Object { $_ }) -contains $BinDir)

$packageJson = Join-Path $SrcDir "packages\cli\package.json"
$version = (& node -e "console.log(require(process.argv[1]).version)" $packageJson).Trim()
if (-not $version) {
    $version = "unknown"
}

& $wrapper --help | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "The installed command could not run."
}

Write-Host ""
Write-Host "mcp-inspector $version installed"
Write-Host "  command: $wrapper"
Write-Host "  source:  $SrcDir"

if (-not $onPath) {
    Write-Host ""
    if ($pathAdded) {
        Write-Host "Added $BinDir to the user PATH. Restart your terminal."
    }
    else {
        Write-Host "Add this directory to PATH, then restart your terminal:"
        Write-Host "  $BinDir"
    }
}

Write-Host ""
Write-Host "View rendering also needs Chromium:"
Write-Host "  npx playwright install chromium"
