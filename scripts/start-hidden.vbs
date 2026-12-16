Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoRoot = fso.GetParentFolderName(scriptDir)
supervisorPath = repoRoot & "\scripts\supervisor.mjs"

Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = repoRoot
shell.Run "node """ & supervisorPath & """", 0, False
