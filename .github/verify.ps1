# 실제 윈도우에서 확인: 설치 -> 실행 -> (이전 버전이면) 켤 때 새 버전으로 바뀌는지
param([string]$Installer, [string]$Expect, [string]$Shot)
$ErrorActionPreference = 'Stop'
function Exe { Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Include MiniSise.exe, Gaemigul.exe -ErrorAction SilentlyContinue | Select-Object -First 1 }
function Ver { $e = Exe; if ($e) { try { $e.VersionInfo.ProductVersion } catch { '' } } else { '' } }
Start-Process $Installer -ArgumentList '/S' -Wait
$before = Ver
Write-Host "설치된 버전: $before"
if (-not $before) { throw '설치되지 않았습니다' }
if (-not (Get-Process MiniSise, Gaemigul -ErrorAction SilentlyContinue)) { Start-Process (Exe).FullName }
$ok = $false
for ($i = 0; $i -lt 48; $i++) {
  Start-Sleep 5
  if ((Ver).StartsWith($Expect) -and (Get-Process MiniSise, Gaemigul -ErrorAction SilentlyContinue)) { $ok = $true; break }
}
Start-Sleep 12
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$img = New-Object System.Drawing.Bitmap $b.Width, $b.Height
[System.Drawing.Graphics]::FromImage($img).CopyFromScreen(0, 0, 0, 0, $img.Size)
$img.Save($Shot)
$n = @(Get-Process MiniSise, Gaemigul -ErrorAction SilentlyContinue).Count
Write-Host "실행 후 버전: $(Ver), 프로세스 $n 개"
if (-not $ok -or $n -eq 0) { throw "$Expect 버전으로 실행되지 않았습니다" }
