# A small local writer. No admin privileges or web requests are needed.
[CmdletBinding()]
param(
    [string]$Channel = 'usage',
    [switch]$Watch,
    [string]$DataDirectory = (Join-Path $env:LOCALAPPDATA 'Decksmith')
)
$ErrorActionPreference = 'Stop'
do {
    $drive = [IO.DriveInfo]::new($env:SystemDrive)
    $used = [int][Math]::Round(100 * (1 - $drive.TotalFreeSpace / $drive.TotalSize))
    & (Join-Path $PSScriptRoot 'Write-DeckStatus.ps1') -DataDirectory $DataDirectory -Channel $Channel -Text "$used%" -Gauge $used -TtlSeconds 90
    if ($Watch) { Start-Sleep -Seconds 30 }
} while ($Watch)
