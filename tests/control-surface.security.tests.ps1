$ErrorActionPreference = 'Stop'
$projectPath = Join-Path $PSScriptRoot '..\Bouncer.Control\Bouncer.Control.csproj'
$projectPath = [System.IO.Path]::GetFullPath($projectPath)
$portListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$portListener.Start()
$port = ([System.Net.IPEndPoint]$portListener.LocalEndpoint).Port
$portListener.Stop()
$baseUrl = "http://127.0.0.1:$port"
$stdoutPath = Join-Path $env:TEMP ("bouncer-control-test-" + [guid]::NewGuid().ToString('N') + '.out.log')
$stderrPath = Join-Path $env:TEMP ("bouncer-control-test-" + [guid]::NewGuid().ToString('N') + '.err.log')
$previousAspnetcoreEnvironment = $env:ASPNETCORE_ENVIRONMENT
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$process = Start-Process -FilePath 'dotnet' `
  -ArgumentList @('run', '--no-launch-profile', '--project', $projectPath, '--', '--urls', $baseUrl) `
  -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath
$client = [System.Net.Http.HttpClient]::new()

try {
  $ready = $false
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    if ($process.HasExited) {
      $stderr = if (Test-Path -LiteralPath $stderrPath) { Get-Content -Raw -LiteralPath $stderrPath } else { '' }
      throw "Control service exited before accepting requests. $stderr"
    }
    try {
      $response = $client.GetAsync("$baseUrl/lock").GetAwaiter().GetResult()
      $response.Dispose()
      $ready = $true
      break
    } catch {
      Start-Sleep -Milliseconds 150
    }
  }
  if (-not $ready) { throw 'Control service did not start in time.' }

  $lockRequest = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, "$baseUrl/lock")
  $lockResponse = $client.SendAsync($lockRequest).GetAwaiter().GetResult()
  try {
    if ($lockResponse.StatusCode -ne [System.Net.HttpStatusCode]::NotFound) {
      throw "Expected POST /lock to be unavailable, received HTTP $([int]$lockResponse.StatusCode)."
    }
  } finally {
    $lockResponse.Dispose()
    $lockRequest.Dispose()
  }

  $hubRequest = [System.Net.Http.HttpRequestMessage]::new(
    [System.Net.Http.HttpMethod]::Post,
    "$baseUrl/bouncer/negotiate?negotiateVersion=1"
  )
  $hubResponse = $client.SendAsync($hubRequest).GetAwaiter().GetResult()
  try {
    if ($hubResponse.StatusCode -ne [System.Net.HttpStatusCode]::NotFound) {
      throw "Expected the unauthenticated hub to be unavailable, received HTTP $([int]$hubResponse.StatusCode)."
    }
  } finally {
    $hubResponse.Dispose()
    $hubRequest.Dispose()
  }

  Write-Output 'PASS: unauthenticated lock and hub surfaces are unavailable.'
} finally {
  $client.Dispose()
  if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force }
  $process.Dispose()
  $env:ASPNETCORE_ENVIRONMENT = $previousAspnetcoreEnvironment
  Remove-Item -LiteralPath $stdoutPath, $stderrPath -Force -ErrorAction SilentlyContinue
}
