param([switch]$Restart)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$vite = Join-Path $PSScriptRoot 'frontend\node_modules\vite\bin\vite.js'
if (!(Test-Path $python) -or !(Test-Path $vite)) { throw 'Install Python and npm dependencies first. See README.md.' }
function Get-PolyGenHealth([string]$Base) {
    try {
        $response = Invoke-RestMethod "$Base/api/health" -TimeoutSec 2
        if ($response.app -eq 'polygen' -and $response.status -eq 'ok') { return $response }
    } catch { return $null }
}
function Get-PolyGenPorts {
    [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port
}
$server = $null
$worker = $null
$client = $null
$previous = $env:POLYGEN_API
$guard = [Threading.Mutex]::new($false,'Local\PolyGenWorkspaceLauncher')
$stopSignal = [Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,'Local\PolyGenLauncherStop')
try {
    try { $owner = $guard.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owner = $true }
    if (!$owner -and $Restart) {
        $stopSignal.Set() | Out-Null
        try { $owner = $guard.WaitOne(20000) } catch [Threading.AbandonedMutexException] { $owner = $true }
        if (!$owner) { throw 'The previous launcher did not shut down in time.' }
    }
    if (!$owner) { Write-Host 'PolyGen launcher already running. Use Ctrl+C in its terminal before restarting.'; return }
    $stopSignal.Reset() | Out-Null
    $ports = Get-PolyGenPorts
    $front = 5173
    while ($ports -contains $front) {
        if (Get-PolyGenHealth "http://localhost:$front") { Write-Host "PolyGen already running at http://localhost:$front. Stop that instance before restarting."; return }
        $front++
    }
    $port = 8000
    $health = $null
    while ($ports -contains $port) {
        $health = Get-PolyGenHealth "http://127.0.0.1:$port"
        if ($health) { break }
        $port++
    }
    $env:POLYGEN_API = "http://127.0.0.1:$port"
    if (!$health) {
        $errors = Join-Path $PSScriptRoot 'backend-startup.log'
        $server = Start-Process -FilePath $python -ArgumentList "-m uvicorn backend.app.main:app --host 127.0.0.1 --port $port --no-access-log" -PassThru -WindowStyle Hidden -RedirectStandardError $errors
        $deadline = (Get-Date).AddSeconds(150)
        do {
            if ($server.HasExited -or (Get-Date) -gt $deadline) {
                Get-Content $errors -Tail 20
                throw 'Backend failed to start. See backend-startup.log.'
            }
            Start-Sleep -Milliseconds 500
            $health = Get-PolyGenHealth $env:POLYGEN_API
        } until ($health)
        $worker = Get-Process -Id $health.pid
        if ($worker.ProcessName -ne 'python' -or $worker.StartTime -lt $server.StartTime) {
            $worker = $null
            throw 'The port belongs to another process.'
        }
    } else { Write-Host 'Reusing manual backend. Restart that process separately after editing .env.' }
    Write-Host "Swagger $env:POLYGEN_API/docs"
    $client = Start-Process node.exe -WorkingDirectory "$PSScriptRoot\frontend" -ArgumentList "node_modules/vite/bin/vite.js --port $front --strictPort" -PassThru -WindowStyle Hidden -RedirectStandardError "$PSScriptRoot\frontend-startup.log"
    $deadline = (Get-Date).AddSeconds(60)
    do {
        if ($client.HasExited -or (Get-Date) -gt $deadline) {
            Get-Content frontend-startup.log -Tail 20
            throw 'Frontend failed to start.'
        }
        Start-Sleep -Milliseconds 500
        $proxied = Get-PolyGenHealth "http://localhost:$front"
    } until ($proxied.pid -eq $health.pid)
    Write-Host "PolyGen http://localhost:$front (Ctrl+C to stop)"
    while (!$client.HasExited) {
        if ($server -and $server.HasExited) { Get-Content $errors -Tail 20; throw 'Backend exited.' }
        if ($stopSignal.WaitOne(1000)) { break }
    }
} finally {
    if ($client -and !$client.HasExited) { $client.Kill(); $client.WaitForExit(5000) | Out-Null }
    if ($server -and !$server.HasExited) {
        if ($worker -and !$worker.HasExited) { $worker.Kill() }
        if (!$server.WaitForExit(5000)) { $server.Kill() }
    }
    $env:POLYGEN_API = $previous
    if ($owner) { $guard.ReleaseMutex() }
    $guard.Dispose()
    $stopSignal.Dispose()
}
