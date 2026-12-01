# Cai Do Keno tu chay ngam moi khi dang nhap Windows (khong can quyen admin)
# Go cai dat: chay  .\install-autostart.ps1 -Remove
param([switch]$Remove)
$startup = [Environment]::GetFolderPath('Startup')
$vbs = Join-Path $startup 'DoKeno.vbs'
if ($Remove) {
    Remove-Item $vbs -Force -ErrorAction SilentlyContinue
    & (Join-Path $PSScriptRoot 'stop-dokeno.ps1')
    Write-Host 'Da go tu khoi dong va dung Do Keno.'
    return
}
$run = Join-Path $PSScriptRoot 'run-dokeno.ps1'
$line = 'CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""' + $run + '""", 0, False'
Set-Content -Path $vbs -Value $line -Encoding ascii
Write-Host "Da cai tu khoi dong: $vbs"
Start-Process wscript.exe -ArgumentList "`"$vbs`""
Write-Host 'Da khoi dong Do Keno chay ngam. Kiem tra: https://dokeno.online (cho khoang 30 giay)'
