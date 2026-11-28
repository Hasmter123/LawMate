# Verify the scheduled task points at THIS repo, with byte-exact comparison done
# inside PowerShell so console codepage never garbles the result.
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$wrapper = Join-Path $root '.agent-bridge\tools\daak-duffy-worker-service.cmd'
$xml = [xml](Export-ScheduledTask -TaskName 'DAAK Duffy Worker')
$arg = [string]$xml.Task.Actions.Exec.Arguments

"wrapper exists        : {0}" -f (Test-Path $wrapper)
"task action == path   : {0}" -f ($arg -eq ('/c "' + $wrapper + '"'))
"task principal        : {0}" -f $xml.Task.Principals.Principal.RunLevel
"trigger               : {0}" -f $xml.Task.Triggers.LogonTrigger.Enabled

$conn = Get-NetTCPConnection -LocalPort 8899 -State Listen -ErrorAction SilentlyContinue
"port 8899 listening   : {0}" -f [bool]$conn
if ($conn) {
    $proc = Get-Process -Id $conn[0].OwningProcess
    "listener pid/name     : {0} {1}" -f $proc.Id, $proc.ProcessName
    $cmdline = (Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.Id)).CommandLine
    "listener cmdline      : {0}" -f $cmdline
}
