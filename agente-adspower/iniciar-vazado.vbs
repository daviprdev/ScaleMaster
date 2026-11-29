' iniciar-vazado.vbs — Abre o supervisor com log de diagnóstico.
' Chamado pelo protocolo scalemaster-adspower: registrado por instalar-botao.ps1

On Error Resume Next

Dim objShell, fso, logFile, agentDir, nodePath, cmd, ts

Set objShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

agentDir = Replace(WScript.ScriptFullName, WScript.ScriptName, "")
If Right(agentDir, 1) = "\" Then agentDir = Left(agentDir, Len(agentDir) - 1)

ts = Now()

Set logFile = fso.OpenTextFile(agentDir & "\agente-inicio.log", 8, True)
logFile.WriteLine "--- " & ts & " ---"
logFile.WriteLine "vbs iniciado"
logFile.WriteLine "agentDir: " & agentDir

' Resolver caminho do node
Dim nodeExplicit
nodeExplicit = "C:\Program Files\nodejs\node.exe"
If fso.FileExists(nodeExplicit) Then
    nodePath = """" & nodeExplicit & """"
    logFile.WriteLine "node: " & nodeExplicit & " (absoluto)"
Else
    nodePath = "node"
    logFile.WriteLine "node: node (PATH)"
End If

cmd = "cmd /k cd /d """ & agentDir & """ && " & nodePath & " supervisor.mjs"
logFile.WriteLine "comando: " & cmd

objShell.CurrentDirectory = agentDir
Dim exitCode
exitCode = objShell.Run(cmd, 1, False)

If Err.Number <> 0 Then
    logFile.WriteLine "ERRO Run: " & Err.Number & " - " & Err.Description
    Err.Clear
Else
    logFile.WriteLine "Run OK (exitCode=" & exitCode & ")"
End If

logFile.WriteLine ""
logFile.Close

Set logFile = Nothing
Set fso = Nothing
Set objShell = Nothing
