# Boston MBTA V3 predictions. Defaults to Red Line, South Station, direction 0.
[CmdletBinding()]
param(
    [ValidatePattern('\A[a-z0-9_-]+\z')][string]$Stop = 'place-sstat',
    [ValidatePattern('\A[a-z0-9_-]+\z')][string]$Route = 'Red',
    [ValidateSet(0, 1)][int]$Direction = 0,
    [string]$Channel = 'subway',
    [switch]$Watch,
    [string]$DataDirectory = (Join-Path $env:LOCALAPPDATA 'Decksmith')
)

$ErrorActionPreference = 'Stop'
$uri = "https://api-v3.mbta.com/predictions?filter%5Bstop%5D=$Stop&filter%5Broute%5D=$Route&filter%5Bdirection_id%5D=$Direction"
$headers = @{}
if ($env:MBTA_API_KEY) { $headers['x-api-key'] = $env:MBTA_API_KEY }
do {
    try {
        $result = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 10 -MaximumRedirection 0 -UseBasicParsing
        $now = [DateTimeOffset]::UtcNow
        $times = foreach ($prediction in $result.data) {
            $info = $prediction.attributes
            if ($info.schedule_relationship -in 'SKIPPED', 'CANCELED') { continue }
            $stamp = $info.arrival_time
            if (!$stamp) { $stamp = $info.departure_time }
            if (!$stamp) { continue }
            $seconds = ([DateTimeOffset]$stamp - $now).TotalSeconds
            if ($seconds -ge 0) { $seconds }
        }
        $next = $times | Sort-Object | Select-Object -First 1
        $text = if ($null -eq $next) { 'No ETA' }
                elseif ($next -lt 60) { 'Due' }
                else { '{0} min' -f [Math]::Ceiling($next / 60) }
    } catch {
        if (!$Watch) { throw }
        Write-Warning 'MBTA request failed. Retrying in 30 seconds.'
        $text = 'Offline'
    }
    & (Join-Path $PSScriptRoot 'Write-DeckStatus.ps1') -Channel $Channel -Text $text -TtlSeconds 90 -DataDirectory $DataDirectory
    if ($Watch) { Start-Sleep -Seconds 30 }
} while ($Watch)
