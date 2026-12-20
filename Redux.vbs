' Redux desktop app — double-click to run with no console window.
' Serves the demo project and opens the dashboard in its own Edge/Chrome
' app window. Closing the app window stops the server.
Dim fso, dir
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("Wscript.Shell").Run "node """ & dir & "\src\desktop.js"" --repo=""" & dir & "\demo-project""", 0, False
