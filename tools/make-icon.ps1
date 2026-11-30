# 아이폰 홈 화면용 PNG 아이콘 (icon.svg와 같은 그림). 실행: powershell -File tools/make-icon.ps1
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
foreach ($size in 180, 512) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.ScaleTransform($size / 512, $size / 512)
  $g.Clear([System.Drawing.Color]::FromArgb(43, 58, 53))
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(238, 234, 223)), 22
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
  $g.DrawLine($pen, 120, 230, 392, 230); $g.DrawLine($pen, 120, 380, 392, 380)
  $g.DrawLine($pen, 140, 380, 140, 140); $g.DrawLine($pen, 372, 380, 372, 140)
  $box = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(230, 220, 192))
  $g.FillRectangle($box, 180, 150, 56, 80); $g.FillRectangle($box, 262, 120, 48, 110); $g.FillRectangle($box, 190, 290, 70, 90)
  $g.TranslateTransform(318, 331); $g.RotateTransform(-6)
  $g.FillRectangle((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(226, 114, 74))), -32, -13, 64, 26)
  $bmp.Save((Join-Path $root "icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
