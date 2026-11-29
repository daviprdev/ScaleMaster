' iniciar-vazado.vbs — Abre o supervisor sem manter a janela do terminal.
' Chamado pelo protocolo scalemaster-adspower: registrado por instalar-botao.ps1

Dim objShell, agentDir
Set objShell = CreateObject("WScript.Shell")

agentDir = Replace(WScript.ScriptFullName, WScript.ScriptName, "")

objShell.CurrentDirectory = agentDir
objShell.Run "cmd /c node supervisor.mjs", 0, False

Set objShell = Nothing
