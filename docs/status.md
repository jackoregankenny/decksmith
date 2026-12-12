# Put a local status on a key

Select a key, choose **Live display → Status file** and enter a channel such as `build`. Set its label to **Build** and pick an accent color. From the repository root, try this in PowerShell.

```powershell
.\examples\Write-DeckStatus.ps1 -Channel build -Text 'Testing' -Gauge 65 -TtlSeconds 120
.\examples\Write-DeckStatus.ps1 -Channel build -Text 'Passed' -Gauge 100
```

The [writer](../examples/Write-DeckStatus.ps1) creates `%LOCALAPPDATA%\Decksmith\status\build.json`. Decksmith checks channels on the active page about once per second. The editor and a connected deck show the same value. Key presses still run the actions you configured separately.

## Write from any language

Create the status directory if needed. Write UTF-8 JSON to a temporary file in that directory, then rename it over `<channel>.json` so readers see a complete update.

```json
{"text":"Testing","gauge":65,"ttlSeconds":120}
```

| Field | Meaning |
| --- | --- |
| `text` | Required. One nonblank line up to 16 UTF-16 code units. Short values read best on a key. |
| `gauge` | Optional integer from 0 to 100. Draws a progress bar. |
| `ttlSeconds` | Optional integer from 1 to 604800. After this many seconds since the file was last written, **Stale** replaces the old value and bar. Omit it to keep the value indefinitely. |

Use 1–40 lowercase ASCII letters, digits, underscores or hyphens for the channel. Avoid Windows device names such as `con`, `nul` and `com1`. **Waiting** means the file is missing or unreadable. Check the path shown in the inspector, the 4 KB size limit, the encoding and the field types. A new valid file clears the warning automatically.

Only put information here that you want visible on a key. A profile can reference any channel in this directory. Decksmith reads plain data, ignores unknown fields and never runs a command from a status file. Run your own trusted writer separately. Switching pages stops polling unused channels but leaves independent scripts running.

## Show disk usage

Choose the `usage` channel on a key, then run `.\examples\Show-Usage.ps1 -Watch` in PowerShell from the Decksmith folder. It reports the percentage of used space on the Windows system drive every 30 seconds. Stop with **Ctrl+C**. You can replace it with any script writing the same JSON format.

## Show the next Boston subway train

Choose the `subway` channel, label the key **Red Line** and run the [subway example](../examples/Show-Subway.ps1) alongside the writer.

```powershell
.\examples\Show-Subway.ps1 -Watch
```

This script contacts the [MBTA V3 predictions service](https://api-v3.mbta.com/docs/swagger/index.html) every 30 seconds. It defaults to Boston’s South Station, Red Line, direction 0. Set `-Direction 1` for the other direction, or specify `-Stop` and `-Route` using IDs from the [MBTA API schema](https://api-v3.mbta.com/docs/swagger/swagger.json). If you need an API key, request one through the [MBTA portal](https://api-v3.mbta.com/) and provide it in the script process’s `MBTA_API_KEY` environment variable. Keep credentials out of profiles and status files.

**Due** means under one minute. **No ETA** means there is no usable prediction. In watch mode, **Offline** signals a failed request. Stop with **Ctrl+C**, or omit `-Watch` for a single update. The last reading expires after 90 seconds.

To check both scripts without contacting the MBTA or writing to your Decksmith folder, run `.\examples\Test-Status.ps1`. It substitutes synthetic predictions and uses a temporary directory.
