# Register (or refresh) the DAAK Duffy worker as a logon-triggered scheduled task.
# Path-free on purpose: the project root is derived from this script's location,
# so no non-ASCII literal ends up in the task definition.
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$wrapper = Join-Path $root '.agent-bridge\tools\daak-duffy-worker-service.cmd'

if (-not (Test-Path $wrapper)) {
    Write-Error "service wrapper not found: $wrapper"
    exit 1
}

$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c "' + $wrapper + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'DAAK Duffy Worker' -Action $action -Trigger $trigger -Settings $settings -RunLevel Limited -Force | Out-Null

$task = Get-ScheduledTask -TaskName 'DAAK Duffy Worker'
Write-Output ("task: {0} | state={1}" -f $task.TaskName, $task.State)
Write-Output ("action: {0} {1}" -f $task.Actions[0].Execute, $task.Actions[0].Arguments)
Write-Output ("root:   {0}" -f $root)
