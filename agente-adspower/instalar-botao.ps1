# instalar-botao.ps1 — Registra protocolo, cria .cmd na Área de Trabalho e atalho no Startup
$ErrorActionPreference = 'Stop'

$agentDir = $PSScriptRoot
$vbsPath = Join-Path $agentDir 'iniciar-vazado.vbs'
$supervisorPath = Join-Path $agentDir 'supervisor.mjs'
$regPath = 'HKCU:\Software\Classes\scalemaster-adspower'

if (-not (Test-Path $vbsPath)) {
    Write-Host "[instalar-botao] ERRO: VBS nao encontrado em $vbsPath" -ForegroundColor Red
    exit 1
}
if (-not (Test-Path $supervisorPath)) {
    Write-Host "[instalar-botao] ERRO: supervisor.mjs nao encontrado em $supervisorPath" -ForegroundColor Red
    exit 1
}

# 1. Registro do protocolo com caminho absoluto
$wscriptAbs = "C:\Windows\System32\wscript.exe"
$cmdValue = """$wscriptAbs"" ""$vbsPath"" ""%1"""

Write-Host "[instalar-botao] Registrando protocolo scalemaster-adspower:" -ForegroundColor Cyan

New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(Default)' -Value 'URL:ScaleMaster AdsPower Agent'
Set-ItemProperty -Path $regPath -Name 'URL Protocol' -Value ''

$cmdRegPath = Join-Path $regPath 'shell\open\command'
New-Item -Path $cmdRegPath -Force | Out-Null
Set-ItemProperty -Path $cmdRegPath -Name '(Default)' -Value $cmdValue

Write-Host "[instalar-botao] Protocolo registrado" -ForegroundColor Green
Write-Host "[instalar-botao]   wscript: $wscriptAbs" -ForegroundColor Gray
Write-Host "[instalar-botao]   vbs: $vbsPath" -ForegroundColor Gray

# 2. Criar .cmd na Área de Trabalho
$desktop = [Environment]::GetFolderPath('Desktop')
$cmdFile = Join-Path $desktop 'Iniciar Agente AdsPower.cmd'
$nodeExe = "C:\Program Files\nodejs\node.exe"
if (Test-Path $nodeExe) {
    $cmdContent = "@echo off`r`ncd /d ""$agentDir""`r`n""$nodeExe"" supervisor.mjs`r`npause"
} else {
    $cmdContent = "@echo off`r`ncd /d ""$agentDir""`r`nnode supervisor.mjs`r`npause"
}
Set-Content -Path $cmdFile -Value $cmdContent -Encoding ASCII
Write-Host "[instalar-botao] CMD criado: $cmdFile" -ForegroundColor Green

# 3. Atalho no Startup (abre junto com o Windows)
$startup = [Environment]::GetFolderPath('Startup')
$lnkPath = Join-Path $startup 'Agente AdsPower.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnkPath)
$shortcut.TargetPath = $cmdFile
$shortcut.WorkingDirectory = $agentDir
$shortcut.Description = 'Inicia o agente AdsPower do ScaleMaster'
$shortcut.Save()
Write-Host "[instalar-botao] Atalho no Startup: $lnkPath" -ForegroundColor Green

# 4. Verificar
Write-Host ""
Write-Host "[instalar-botao] Verificando registro:" -ForegroundColor Cyan
Get-ItemProperty $cmdRegPath | Format-List '(Default)'

# 5. Testar protocolo
Write-Host "[instalar-botao] Testando protocolo..." -ForegroundColor Cyan
Start-Process "scalemaster-adspower://start"
Write-Host "[instalar-botao] Confira o agente-inicio.log em $agentDir" -ForegroundColor Yellow
Write-Host "[instalar-botao] Pronto." -ForegroundColor Green
