[CmdletBinding(SupportsShouldProcess)]
param(
    [switch] $Configure,
    [switch] $AbortActiveDrill,
    [PSCredential] $ManagerCredential
)

$ErrorActionPreference = 'Stop'
$workplaceId = '20000000-0000-4000-8000-000000000001'
$customerId = '10000000-0000-4000-8000-000000000001'
$managerEmail = 'bouncer-usb-manager@example.test'

if ($Configure -and $AbortActiveDrill) { throw 'Run configuration and cleanup separately.' }

function Invoke-DemoSql([string] $sql) {
    $result = $sql | docker exec -i supabase_db_bouncer psql -X -q -U postgres -d postgres -At -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw 'The local Bouncer database command failed.' }
    $result
}

$demoSite = Invoke-DemoSql @"
select w.id from public.workplaces w join public.customers c on c.id = w.customer_id
where w.id = '$workplaceId' and c.id = '$customerId' and c.slug = 'bouncer-demo' and w.name = 'Demo Office';
"@
if ($demoSite -ne $workplaceId) { throw 'The synthetic Demo Office seed is missing.' }

if ($Configure -and $PSCmdlet.ShouldProcess('Local synthetic Demo Office', 'Configure account assignments')) {
    $setup = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'setup-demo-office.sql')
    Invoke-DemoSql (@('begin;', $setup, 'commit;') -join [Environment]::NewLine)
}

$activeQuery = "select id from public.incidents where customer_id = '$customerId' and workplace_id = '$workplaceId' and status = 'active';"
$activeId = Invoke-DemoSql $activeQuery
if ($AbortActiveDrill -and $activeId -and $PSCmdlet.ShouldProcess("Demo Office drill $activeId", 'Abort through the audited manager RPC')) {
    $mappedPorts = @(docker port supabase_kong_bouncer 8000/tcp)
    if ($LASTEXITCODE -ne 0) { throw 'The local Supabase gateway is unavailable.' }
    $port = $mappedPorts | ForEach-Object { if ($_ -match ':(\d+)$') { $Matches[1] } } | Select-Object -First 1
    if (-not $port) { throw 'The local Supabase gateway port was not found.' }
    $projectUrl = "http://127.0.0.1:$port"
    $publicKey = docker exec supabase_studio_bouncer printenv SUPABASE_PUBLISHABLE_KEY
    if ($LASTEXITCODE -ne 0 -or -not $publicKey) { throw 'The local publishable key is unavailable.' }
    if (-not $ManagerCredential) {
        $saved = Join-Path $env:LOCALAPPDATA 'BouncerTestTools\usb-manager.credential.xml'
        $ManagerCredential = if (Test-Path -LiteralPath $saved) {
            Import-Clixml -LiteralPath $saved
        } else {
            Get-Credential -UserName $managerEmail -Message 'Sign in as the synthetic Demo Office manager'
        }
    }
    if ($ManagerCredential.UserName -ne $managerEmail) { throw 'Use the synthetic Demo Office manager account.' }
    $credentials = @{
        email = $managerEmail
        password = $ManagerCredential.GetNetworkCredential().Password
    } | ConvertTo-Json -Compress
    $session = Invoke-RestMethod -Uri "$projectUrl/auth/v1/token?grant_type=password" -Method Post -Headers @{ apikey = $publicKey } -ContentType 'application/json' -Body $credentials
    $headers = @{ apikey = $publicKey; Authorization = "Bearer $($session.access_token)" }
    try {
        $body = @{
            p_incident_id = $activeId
            p_outcome = 'aborted'
            p_reason = 'Synthetic Demo Office rehearsal reset'
            p_hazard_cleared = $false
        } | ConvertTo-Json -Compress
        $changed = Invoke-RestMethod -Uri "$projectUrl/rest/v1/rpc/end_workplace_incident" -Method Post -Headers $headers -ContentType 'application/json' -Body $body
        if ($changed -eq $true) { 'Synthetic drill aborted. End notices were queued.' }
    } finally {
        try {
            $null = Invoke-RestMethod -Uri "$projectUrl/auth/v1/logout?scope=local" -Method Post -Headers $headers
        } catch {
            Write-Warning 'The temporary manager session could not be signed out.'
        }
    }
    $activeId = Invoke-DemoSql $activeQuery
}

$ready = Invoke-DemoSql @"
select json_build_object(
  'workplace', 'Demo Office',
  'publishedFireDrillVersion', (select max(version) from public.incident_protocol_versions
    where workplace_id = '$workplaceId' and incident_type_id = '40000000-0000-4000-8000-000000000001' and published_at is not null),
  'linkedEmployeePhones', (select count(*) from public.device_installations d
    join public.employee_workplaces ew on ew.employee_id = d.employee_id and ew.customer_id = d.customer_id
    join public.employees e on e.id = d.employee_id and e.customer_id = d.customer_id
    where ew.workplace_id = '$workplaceId' and e.active and d.active
      and d.device_kind = 'employee_phone' and d.expo_push_token is not null));
"@
$status = $ready | ConvertFrom-Json
$status | Add-Member -NotePropertyName activeDrill -NotePropertyValue $activeId
$status
