Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

while ($null -ne ($cmd = [Console]::In.ReadLine())) {
  try {
    $session = $manager.GetCurrentSession()
    if ($null -eq $session) {
      Write-Output '{"title":"","artist":"","status":"Idle","source":""}'
      continue
    }

    if ($cmd -eq "toggle") { $session.TryTogglePlayPauseAsync() | Out-Null; Start-Sleep -Milliseconds 120 }
    elseif ($cmd -eq "next") { $session.TrySkipNextAsync() | Out-Null; Start-Sleep -Milliseconds 150 }
    elseif ($cmd -eq "prev") { $session.TrySkipPreviousAsync() | Out-Null; Start-Sleep -Milliseconds 150 }

    $props = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $info = $session.GetPlaybackInfo()
    $out = @{
      title  = if ($props.Title) { $props.Title } else { "" }
      artist = if ($props.Artist) { $props.Artist } else { "" }
      status = if ($info) { $info.PlaybackStatus.ToString() } else { "Idle" }
      source = if ($session.SourceAppUserModelId) { $session.SourceAppUserModelId } else { "" }
    } | ConvertTo-Json -Compress
    Write-Output $out
  } catch {
    Write-Output '{"title":"","artist":"","status":"Idle","source":""}'
  }
}