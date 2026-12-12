# Offline check for both examples. Mock all network calls in this script scope.
$ErrorActionPreference = 'Stop'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('DecksmithTest-' + [Guid]::NewGuid().ToString('N'))
$folder = Join-Path $testRoot 'status'
$file = Join-Path $folder 'subway.json'
function Invoke-RestMethod {
    param($Uri, $Headers, $TimeoutSec, $MaximumRedirection, [switch]$UseBasicParsing)
    if ($Uri -notlike 'https://api-v3.mbta.com/predictions?*place-sstat*Red*') { throw 'Bad request' }
    return @{ data = $predictions }
}
try {
    & (Join-Path $PSScriptRoot 'Write-DeckStatus.ps1') -Channel subway -Text 'Ready' -Gauge 0 -DataDirectory $testRoot
    $value = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($value.text -ne 'Ready' -or $value.gauge -ne 0) { throw 'Writer failed' }
    $now = [DateTimeOffset]::UtcNow
    $predictions = @(
        @{ attributes = @{ arrival_time = $now.AddSeconds(-10).ToString('o') } }
        @{ attributes = @{ arrival_time = $now.AddSeconds(900).ToString('o') } }
        @{ attributes = @{ departure_time = $now.AddSeconds(265).ToString('o') } }
        @{ attributes = @{ arrival_time = $now.AddSeconds(50).ToString('o'); schedule_relationship = 'SKIPPED' } }
    )
    & (Join-Path $PSScriptRoot 'Show-Subway.ps1') -DataDirectory $testRoot
    $value = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($value.text -ne '5 min' -or $value.ttlSeconds -ne 90) { throw 'ETA failed' }
    $predictions = @()
    & (Join-Path $PSScriptRoot 'Show-Subway.ps1') -DataDirectory $testRoot
    if ((Get-Content -LiteralPath $file -Raw | ConvertFrom-Json).text -ne 'No ETA') { throw 'Missing ETA failed' }
    'Status writer and offline subway checks passed.'
} finally {
    [IO.File]::Delete($file)
    if ([IO.Directory]::Exists($folder)) { [IO.Directory]::Delete($folder) }
    if ([IO.Directory]::Exists($testRoot)) { [IO.Directory]::Delete($testRoot) }
}
