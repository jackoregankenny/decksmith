# Run this script yourself, or call it from a build, timer or monitoring script.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('\A[a-z0-9_-]{1,40}\z')][string]$Channel,
    [Parameter(Mandatory)][ValidateLength(1, 16)][string]$Text,
    [ValidateRange(0, 100)][int]$Gauge,
    [ValidateRange(1, 604800)][int]$TtlSeconds,
    [string]$DataDirectory = (Join-Path $env:LOCALAPPDATA 'Decksmith')
)

$ErrorActionPreference = 'Stop'
$Channel = $Channel.ToLowerInvariant()
if ($Channel -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9])$') {
    throw 'Use a channel other than a reserved Windows device name.'
}
if ([string]::IsNullOrWhiteSpace($Text) -or $Text -match '\p{Cc}') {
    throw 'Use a non-empty, single-line value.'
}
$payload = @{ text = $Text }
if ($PSBoundParameters.ContainsKey('Gauge')) { $payload.gauge = $Gauge }
if ($PSBoundParameters.ContainsKey('TtlSeconds')) { $payload.ttlSeconds = $TtlSeconds }

$folder = [IO.Directory]::CreateDirectory((Join-Path $DataDirectory 'status'))
if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'The status folder must be a regular directory.'
}
$path = Join-Path $folder.FullName "$Channel.json"
$temp = Join-Path $folder.FullName ([IO.Path]::GetRandomFileName())
try {
    $json = $payload | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($temp, $json, [Text.UTF8Encoding]::new($false))
    if ([IO.File]::Exists($path)) {
        [IO.File]::Replace($temp, $path, [NullString]::Value)
    } else {
        [IO.File]::Move($temp, $path)
    }
} finally {
    [IO.File]::Delete($temp)
}
