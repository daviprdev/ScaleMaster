@echo off
title Agente Win - ScaleMaster
cd /d "%~dp0"
echo [%date% %time%] Iniciando agente-win...
node supervisor.mjs
if %errorlevel% neq 0 (
    echo.
    echo Erro ao iniciar. Reiniciando em 10s...
    timeout /t 10 /nobreak >nul
    goto :0
)
pause
