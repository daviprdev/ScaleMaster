# instalar-botao.ps1 — Registra o protocolo scalemaster-adspower: no Windows
# Para que o botão "Iniciar agente" do SaaS abra o supervisor.

$ErrorActionPreference = 'Stop'

$agentDir = Split-Path -Parent $PSScriptRoot
if (-not $agentDir) { $agentDir = $PSScriptRoot }

$vbsPath = Join-Path $agentDir 'iniciar-vazado.vbs'
$regPath = 'HKCU:\Software\Classes\scalemaster-adspower'

Write-Host "[instalar-botao] Registrando protocolo scalemaster-adspower:" -ForegroundColor Cyan

New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(Default)' -Value 'URL:ScaleMaster AdsPower Agent'
Set-ItemProperty -Path $regPath -Name 'URL Protocol' -Value ''

$cmdPath = Join-Path $regPath 'shell\open\command'
New-Item -Path $cmdPath -Force | Out-Null
Set-ItemProperty -Path $cmdPath -Name '(Default)' -Value "wscript.exe `"$vbsPath`" `"%1`""

Write-Host "[instalar-botao] Protocolo registrado em $regPath" -ForegroundColor Green
Write-Host "[instalar-botao] VBS: $vbsPath" -ForegroundColor Green
Write-Host "[instalar-botao] Pronto. Teste abrindo scalemaster-adspower: no navegador." -ForegroundColor Green
