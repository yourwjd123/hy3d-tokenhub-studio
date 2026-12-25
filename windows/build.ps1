$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot\.."
try {
    New-Item -ItemType Directory -Force dist | Out-Null
    $csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    & $csc /nologo /codepage:65001 /target:winexe /win32icon:windows\Hy3D.ico /platform:x64 /optimize+ /out:dist\Hy3D.exe /reference:System.Drawing.dll /reference:System.Windows.Forms.dll windows\Launcher.cs
    if ($LASTEXITCODE -ne 0) { throw "C# build failed" }
    python windows/package.py
    if ($LASTEXITCODE -ne 0) { throw "Package verification failed" }
} finally {
    Pop-Location
}
