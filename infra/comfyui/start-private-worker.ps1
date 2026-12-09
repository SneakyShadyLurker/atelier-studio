$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$python = Join-Path $root 'python_embeded\python.exe'
$supervisor = Join-Path $root 'private-worker.py'
$stopMarker = Join-Path $root 'atelier-private.stop'
$endpointFile = Join-Path $root 'worker.json'
$launchLock = $null

try {
    # Empty kernel-locked files work across desktop/SSH integrity levels and
    # release automatically on process death. Never infer ownership from PID
    # metadata that a normal desktop token may be unable to read.
    $lockDeadline = [DateTime]::UtcNow.AddSeconds(150)
    while ($null -eq $launchLock) {
        try {
            $launchLock = [IO.File]::Open((Join-Path $root 'atelier-private.launch.lock'),
                [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        } catch [IO.IOException] {
            if (($_.Exception.GetBaseException().HResult -band 65535) -ne 32) { throw }
            if ([DateTime]::UtcNow -ge $lockDeadline) { throw 'Another launch is still in progress. Retry when its window finishes.' }
            Start-Sleep -Seconds 1
        }
    }
    foreach ($path in @($python, $supervisor, $endpointFile,
        (Join-Path $root 'atelier-private-secrets\token'),
        (Join-Path $root 'atelier-private-secrets\cert.pem'),
        (Join-Path $root 'atelier-private-secrets\key.pem'))) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw 'Private worker installation is incomplete. Run its provisioning procedure first.'
        }
    }
    # worker.json (written by provisioning) is the one source of the listen
    # address and port, shared with the supervisor.
    $endpoint = Get-Content -LiteralPath $endpointFile -Raw | ConvertFrom-Json
    $address = [string]$endpoint.address
    $port = 7860
    if ($null -ne $endpoint.port) { $port = $endpoint.port }
    if ([string]::IsNullOrWhiteSpace($address) -or ($port -isnot [int] -and $port -isnot [long]) -or $port -lt 1 -or $port -gt 65535) {
        throw 'worker.json must name the listen address (and an optional port). Run its provisioning procedure first.'
    }
    $instanceActive = $false
    try {
        $instanceProbe = [IO.File]::Open((Join-Path $root 'atelier-private.instance.lock'),
            [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        $instanceProbe.Dispose()
    } catch [IO.IOException] {
        if (($_.Exception.GetBaseException().HResult -band 65535) -ne 32) { throw }
        $instanceActive = $true
    }
    if ($instanceActive) {
        if (Test-Path -LiteralPath $stopMarker) {
            throw 'The private worker is stopping. Wait for it to stop, then launch again.'
        }
        Write-Host 'Private ComfyUI is already started; checking readiness...'
    } else {
        $listeners = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq $port })
        if ($listeners.Count -ne 0) {
            throw ('Port {0} is occupied by another process. Stop that ComfyUI instance first.' -f $port)
        }
        # A deliberate manual launch clears a previous deliberate stop.
        if (Test-Path -LiteralPath $stopMarker) {
            Remove-Item -LiteralPath $stopMarker -Force
        }
        $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{
            ShowWindow = [uint16]0
            # DETACHED_PROCESS | CREATE_BREAKAWAY_FROM_JOB
            CreateFlags = [uint32]16777224
        }
        $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -OperationTimeoutSec 20 -Arguments @{
            CommandLine = ('"{0}" -B "{1}"' -f $python, $supervisor)
            CurrentDirectory = $root
            ProcessStartupInformation = $startup
        }
        if ($created.ReturnValue -ne 0) {
            throw ('Windows refused the detached launch (code {0}).' -f $created.ReturnValue)
        }
        Write-Host 'Starting private ComfyUI in the background...'
    }
    # Verified TLS without proxy; credentials never enter arguments, output or log files.
    # Readiness contract lives once in private-worker.py (--probe-ready).
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    do {
        $probeStatus = & {
            # Windows PowerShell 5.1 promotes native stderr under Stop. Probe
            # warnings must not bypass the bounded readiness retry.
            $ErrorActionPreference = 'Continue'
            & $python -B $supervisor --probe-ready $address $port 2>$null
            $LASTEXITCODE
        }
        if ($probeStatus -eq 0) {
            Write-Host 'Private ComfyUI is ready. This window can close; generation stays in the background.'
            exit 0
        }
        Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Private ComfyUI was not ready within two minutes. The background supervisor may still be starting; retry this launcher to check it.'
} catch {
    Write-Host ('Start failed: ' + $_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $launchLock) { $launchLock.Dispose() }
}
