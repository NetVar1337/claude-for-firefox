#Requires -Version 5.1
<#
.SYNOPSIS
    Claude for Firefox — Windows Installer
.DESCRIPTION
    Installs the Claude browser extension for Firefox on Windows.
    Sets up native messaging hosts and the sign-in helper (reads Claude Code tokens on demand),
    and creates launcher scripts.
.PARAMETER Uninstall
    Remove all installed components.
.EXAMPLE
    .\install.ps1
    .\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
    [switch]$Uninstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ── Constants ───────────────────────────────────────────────────────────────
$ExtId             = 'claude-for-firefox@anthropic.community'
$ChromeExtId       = 'fcoeoabgfenejglbffodgkkbkcdhcgfn'
$NmhNameBrowser    = 'com.anthropic.claude_browser_extension'
$NmhNameCode       = 'com.anthropic.claude_code_browser_extension'
$NmhNameAuth       = 'claude_for_firefox.auth'
$InstallDir        = Join-Path $env:USERPROFILE '.claude\firefox'
$ExtDir            = Join-Path $InstallDir 'extension'
$NmhDir            = Join-Path $InstallDir 'nmh'

# ── Helpers ─────────────────────────────────────────────────────────────────
function Write-Info  { param([string]$Msg) Write-Host "[INFO]  $Msg" -ForegroundColor Cyan }
function Write-Ok    { param([string]$Msg) Write-Host "[OK]    $Msg" -ForegroundColor Green }
function Write-Warn  { param([string]$Msg) Write-Host "[WARN]  $Msg" -ForegroundColor Yellow }
function Write-Err   { param([string]$Msg) Write-Host "[ERROR] $Msg" -ForegroundColor Red }
function Write-Banner { param([string]$Msg) Write-Host "`n── $Msg ──`n" -ForegroundColor White }

function Exit-Fatal {
    param([string]$Msg)
    Write-Err $Msg
    exit 1
}

# ── Find Claude Code ────────────────────────────────────────────────────────
function Find-Claude {
    # 1. Env var override
    if ($env:CLAUDE_CODE_BIN -and (Test-Path $env:CLAUDE_CODE_BIN)) {
        Write-Info "Using CLAUDE_CODE_BIN override: $($env:CLAUDE_CODE_BIN)"
        return $env:CLAUDE_CODE_BIN
    }

    # 2. PATH
    $inPath = Get-Command claude -ErrorAction SilentlyContinue
    if ($inPath) {
        Write-Info "Found claude in PATH: $($inPath.Source)"
        return $inPath.Source
    }
    $inPathExe = Get-Command claude.exe -ErrorAction SilentlyContinue
    if ($inPathExe) {
        Write-Info "Found claude.exe in PATH: $($inPathExe.Source)"
        return $inPathExe.Source
    }

    # 3. Standard install locations
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\claude-code\claude.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\claude-code\resources\claude.exe')
    )

    # Versioned installs
    $versionsDir = Join-Path $env:LOCALAPPDATA 'claude\versions'
    if (Test-Path $versionsDir) {
        Get-ChildItem $versionsDir -Directory | Sort-Object Name -Descending | ForEach-Object {
            $candidates += Join-Path $_.FullName 'claude.exe'
        }
    }

    foreach ($c in $candidates) {
        if (Test-Path $c) {
            Write-Info "Found Claude Code at: $c"
            return $c
        }
    }

    Exit-Fatal "Claude Code not found. Install it first or set CLAUDE_CODE_BIN env var."
}

# ── Find Firefox ────────────────────────────────────────────────────────────
function Find-Firefox {
    # FIREFOX_BIN overrides detection (e.g. to pick Zen Twilight over Firefox)
    if ($env:FIREFOX_BIN -and (Test-Path $env:FIREFOX_BIN)) {
        Write-Info "Using FIREFOX_BIN: $env:FIREFOX_BIN"
        return $env:FIREFOX_BIN
    }

    # Standard paths: Firefox first, then Gecko forks (Zen and its Twilight preview builds)
    $candidates = @(
        "${env:ProgramFiles}\Mozilla Firefox\firefox.exe",
        "${env:ProgramFiles(x86)}\Mozilla Firefox\firefox.exe",
        "${env:ProgramFiles}\Zen Browser\zen.exe",
        "${env:LOCALAPPDATA}\Zen Browser\zen.exe",
        "${env:ProgramFiles}\Zen Twilight\zen.exe",
        "${env:LOCALAPPDATA}\Zen Twilight\zen.exe"
    )

    foreach ($c in $candidates) {
        if (Test-Path $c) {
            Write-Info "Found Firefox at: $c"
            return $c
        }
    }

    # Registry
    try {
        $regPaths = @(
            'HKLM:\SOFTWARE\Mozilla\Mozilla Firefox',
            'HKLM:\SOFTWARE\WOW6432Node\Mozilla\Mozilla Firefox'
        )
        foreach ($rp in $regPaths) {
            if (Test-Path $rp) {
                $ver = (Get-ChildItem $rp | Sort-Object Name -Descending | Select-Object -First 1).Name
                $mainKey = Join-Path $rp "$ver\Main"
                if (Test-Path "Registry::$mainKey") {
                    $ffPath = (Get-ItemProperty "Registry::$mainKey" -ErrorAction SilentlyContinue).PathToExe
                    if ($ffPath -and (Test-Path $ffPath)) {
                        Write-Info "Found Firefox via registry: $ffPath"
                        return $ffPath
                    }
                }
            }
        }
    } catch {
        # Registry lookup failed, continue
    }

    # PATH
    $inPath = Get-Command firefox -ErrorAction SilentlyContinue
    if ($inPath) {
        Write-Info "Found Firefox in PATH: $($inPath.Source)"
        return $inPath.Source
    }
    $inPathExe = Get-Command firefox.exe -ErrorAction SilentlyContinue
    if ($inPathExe) {
        Write-Info "Found Firefox in PATH: $($inPathExe.Source)"
        return $inPathExe.Source
    }

    $inPathZen = Get-Command zen.exe -ErrorAction SilentlyContinue
    if ($inPathZen) {
        Write-Info "Found Zen in PATH: $($inPathZen.Source)"
        return $inPathZen.Source
    }

    Exit-Fatal "Firefox (or Zen/Twilight) not found. Install one or set FIREFOX_BIN."
}

# ── Create Native Host Wrapper ──────────────────────────────────────────────
function Create-NmhWrapper {
    Write-Banner 'Creating Native Host Wrapper'

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) { Exit-Fatal 'Node.js 18+ not found. Install it first.' }
    $NodeBin = $nodeCmd.Source
    foreach ($script in 'firefox-host.mjs', 'firefox-mcp.mjs') {
        Copy-Item -Path (Join-Path $PSScriptRoot "native\$script") -Destination $InstallDir -Force
    }
    Write-Ok "Native host and MCP server copied to $InstallDir"


    $wrapperPath = Join-Path $InstallDir 'firefox-native-host.bat'
    $wrapperContent = @"
@echo off
REM Native messaging host wrapper for Claude for Firefox.
REM Runs the bundled host, which serves its own pipe so it can run next to Claude for Chrome.
"$NodeBin" "$InstallDir\firefox-host.mjs" 2>>"%~dp0host.log"
exit /b %ERRORLEVEL%
"@
    Set-Content -Path $wrapperPath -Value $wrapperContent -Encoding ASCII
    Write-Ok "Native host wrapper created at $wrapperPath"
    return $wrapperPath
}

# ── Install NMH Manifests ──────────────────────────────────────────────────
function Install-NmhManifests {
    param([string]$WrapperPath)

    Write-Banner 'Installing Native Messaging Host Manifests'

    New-Item -ItemType Directory -Force -Path $NmhDir | Out-Null

    foreach ($nmhName in @($NmhNameBrowser, $NmhNameCode)) {
        $manifestPath = Join-Path $NmhDir "$nmhName.json"
        $manifest = @{
            name               = $nmhName
            description        = 'Claude native messaging host for Firefox'
            path               = $WrapperPath
            type               = 'stdio'
            allowed_extensions = @($ExtId)
        }
        $manifest | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8
        Write-Ok "NMH manifest written: $manifestPath"

        # Create registry key pointing to the manifest
        $regPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\$nmhName"
        New-Item -Path $regPath -Force | Out-Null
        Set-ItemProperty -Path $regPath -Name '(Default)' -Value $manifestPath
        Write-Ok "Registry key set: $regPath"
    }
}

# ── Install Sign-in Helper ─────────────────────────────────────────────────
# Lets the extension fetch Claude Code's current tokens itself, so signing in
# works from the sidebar. Tokens stay in Claude Code's Credential Manager
# entry; the helper reads them on demand and nothing is written to disk.
function Install-AuthHost {
    Write-Banner 'Installing Sign-in Helper'

    $NodeBin = (Get-Command node -ErrorAction Stop).Source
    Copy-Item -Path (Join-Path $PSScriptRoot 'native\firefox-auth-host.mjs') -Destination $InstallDir -Force

    $wrapperPath = Join-Path $InstallDir 'firefox-auth-host.bat'
    $wrapperContent = @"
@echo off
"$NodeBin" "$InstallDir\firefox-auth-host.mjs" 2>>"%~dp0auth-host.log"
exit /b %ERRORLEVEL%
"@
    Set-Content -Path $wrapperPath -Value $wrapperContent -Encoding ASCII

    $manifestPath = Join-Path $NmhDir "$NmhNameAuth.json"
    @{
        name               = $NmhNameAuth
        description        = 'Claude for Firefox sign-in helper'
        path               = $wrapperPath
        type               = 'stdio'
        allowed_extensions = @($ExtId)
    } | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8

    $regPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\$NmhNameAuth"
    New-Item -Path $regPath -Force | Out-Null
    Set-ItemProperty -Path $regPath -Name '(Default)' -Value $manifestPath
    Write-Ok "Sign-in helper installed: $manifestPath"
}

# ── Remove Plaintext Token Copies ──────────────────────────────────────────
# Older versions wrote tokens to a JSON file in the extension plus a
# refresh-tokens.ps1 that rewrote it. The sign-in helper replaces both.
function Remove-TokenCopies {
    foreach ($f in @((Join-Path $ExtDir 'firefox-injected-tokens.json'), (Join-Path $InstallDir 'refresh-tokens.ps1'))) {
        if (Test-Path $f) {
            Remove-Item -Path $f -Force
            Write-Ok "Removed old plaintext token copy: $f"
        }
    }
}

# ── Create Launcher Scripts ────────────────────────────────────────────────
function Create-Launchers {
    param([string]$FirefoxPath)

    Write-Banner 'Creating Launcher Scripts'

    # .bat launcher
    $batPath = Join-Path $InstallDir 'launch.bat'
    $batContent = @"
@echo off
REM Launch Firefox with Claude extension.
set "EXT_DIR=%USERPROFILE%\.claude\firefox\extension"
if not exist "%EXT_DIR%" (
    echo Error: Extension not installed at %EXT_DIR%. Run install.ps1 first. >&2
    exit /b 1
)
echo Launching Firefox with Claude extension...
start "" /b cmd /c npx --yes web-ext run --source-dir "%EXT_DIR%" --firefox "$FirefoxPath" --firefox-profile "%USERPROFILE%\.claude\firefox\profile" --profile-create-if-missing --keep-profile-changes --start-url about:blank --pref=browser.startup.homepage_override.mstone=ignore --pref=startup.homepage_welcome_url= --pref=startup.homepage_welcome_url.additional= --pref=browser.aboutwelcome.enabled=false --pref=browser.shell.checkDefaultBrowser=false --pref=datareporting.policy.dataSubmissionPolicyBypassNotification=true --pref=browser.startup.page=0 --pref=trailhead.firstrun.didSeeAboutWelcome=true --no-reload
"@
    Set-Content -Path $batPath -Value $batContent -Encoding ASCII
    Write-Ok "Launcher .bat created at $batPath"

    # .ps1 launcher
    $ps1Path = Join-Path $InstallDir 'launch.ps1'
    $ps1Content = @"
# Launch Firefox with Claude extension.
`$extDir = Join-Path `$env:USERPROFILE '.claude\firefox\extension'
if (-not (Test-Path `$extDir)) {
    Write-Error "Extension not installed at `$extDir. Run install.ps1 first."
    exit 1
}
Write-Host 'Launching Firefox with Claude extension...'
& npx --yes web-ext run --source-dir `$extDir --firefox '$FirefoxPath' --firefox-profile (Join-Path `$env:USERPROFILE '.claude\firefox\profile') --profile-create-if-missing --keep-profile-changes --start-url about:blank '--pref=browser.startup.homepage_override.mstone=ignore' '--pref=startup.homepage_welcome_url=' '--pref=startup.homepage_welcome_url.additional=' '--pref=browser.aboutwelcome.enabled=false' '--pref=browser.shell.checkDefaultBrowser=false' '--pref=datareporting.policy.dataSubmissionPolicyBypassNotification=true' '--pref=browser.startup.page=0' '--pref=trailhead.firstrun.didSeeAboutWelcome=true' --no-reload
"@
    Set-Content -Path $ps1Path -Value $ps1Content -Encoding UTF8
    Write-Ok "Launcher .ps1 created at $ps1Path"
}

# ── Uninstall ───────────────────────────────────────────────────────────────
function Do-Uninstall {
    Write-Banner 'Uninstalling Claude for Firefox'

    # Remove registry keys
    foreach ($nmhName in @($NmhNameBrowser, $NmhNameCode, $NmhNameAuth)) {
        $regPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\$nmhName"
        if (Test-Path $regPath) {
            Remove-Item -Path $regPath -Force -Recurse
            Write-Ok "Removed registry key: $regPath"
        }
    }

    # Clean up parent key if empty
    $parentKey = 'HKCU:\Software\Mozilla\NativeMessagingHosts'
    if ((Test-Path $parentKey) -and -not (Get-ChildItem $parentKey -ErrorAction SilentlyContinue)) {
        Remove-Item -Path $parentKey -Force -ErrorAction SilentlyContinue
    }

    # Remove MCP registration
    try { & claude mcp remove firefox --scope user 2>$null | Out-Null } catch {}

    # Remove install directory
    if (Test-Path $InstallDir) {
        Remove-Item -Path $InstallDir -Recurse -Force
        Write-Ok "Removed install directory: $InstallDir"
    }

    Write-Ok 'Uninstall complete.'
    exit 0
}

# ── Main ────────────────────────────────────────────────────────────────────
function Main {
    Write-Banner 'Claude for Firefox — Windows Installer'

    if ($Uninstall) {
        Do-Uninstall
        return
    }

    $claudeBin  = Find-Claude
    $firefoxBin = Find-Firefox

    # Create directories
    New-Item -ItemType Directory -Force -Path $ExtDir | Out-Null
    Write-Ok "Extension directory: $ExtDir"

    # Copy extension files if available
    $srcExtDir = $PSScriptRoot
    $exclude = @('.git','.gm','.agentplug-kv','node_modules','web-ext-artifacts','install.ps1','install.sh','native','README.md','.gitignore')
    Get-ChildItem -Path $srcExtDir -Force | Where-Object { $exclude -notcontains $_.Name -and $_.Name -ne 'firefox-injected-tokens.json' } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $ExtDir -Recurse -Force
    }
    Write-Ok "Extension files copied to $ExtDir"

    $wrapperPath = Create-NmhWrapper
    Install-NmhManifests -WrapperPath $wrapperPath
    Install-AuthHost
    Remove-TokenCopies
    Create-Launchers -FirefoxPath $firefoxBin

    Write-Banner 'Registering Firefox MCP server'
    $mcpList = & $claudeBin mcp list 2>$null | Out-String
    if ($mcpList -match '(?m)^firefox:') {
        Write-Ok 'Claude Code already has the firefox MCP server.'
    } else {
        & $claudeBin mcp add firefox --scope user -- node (Join-Path $InstallDir 'firefox-mcp.mjs') | Out-Null
        Write-Ok 'Registered firefox MCP server with Claude Code (user scope).'
    }

    # ── Summary ─────────────────────────────────────────────────────────
    Write-Banner 'Installation Complete'

    Write-Host 'Claude for Firefox has been installed!' -ForegroundColor Green
    Write-Host ''
    Write-Host "Extension dir:  $ExtDir"
    Write-Host "NMH manifests:  $NmhDir"
    Write-Host "Claude binary:  $claudeBin"
    Write-Host "Firefox binary: $firefoxBin"
    Write-Host ''
    Write-Host 'Next steps:' -ForegroundColor Yellow
    Write-Host "  1. Open Firefox and go to about:debugging#/runtime/this-firefox"
    Write-Host "  2. Click 'Load Temporary Add-on...'"
    Write-Host "  3. Navigate to $ExtDir and select manifest.json"
    Write-Host ''
    Write-Host '  Or use the launcher:'
    Write-Host "    $InstallDir\launch.bat"
    Write-Host "    $InstallDir\launch.ps1"
    Write-Host ''
    Write-Host '  Sign in from the Claude sidebar: it uses your Claude Code account.'
    Write-Host ''
}

Main
