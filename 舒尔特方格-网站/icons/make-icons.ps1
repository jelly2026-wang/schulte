# 生成舒尔特方格 App 图标（512 / 192 / apple-touch-icon 180）
# 运行方式：在 E:\DSH 目录下执行  pwsh -File icons\make-icons.ps1
Add-Type -AssemblyName System.Drawing

function New-RoundedPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-Icon([int]$size, [string]$path) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

    # 深色渐变背景
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        [System.Drawing.Color]::FromArgb(255, 15, 15, 35),
        [System.Drawing.Color]::FromArgb(255, 35, 35, 80),
        45.0)
    $g.FillRectangle($bg, $rect)

    # 5x5 方格（模仿棋盘）
    $n = 5
    $pad = $size * 0.08
    $gap = $size * 0.03
    $cell = ($size - 2 * $pad - ($n - 1) * $gap) / $n
    $accent = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 76, 201, 240))
    $dim = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(200, 76, 201, 240))
    for ($r = 0; $r -lt $n; $r++) {
        for ($c = 0; $c -lt $n; $c++) {
            $x = $pad + $c * ($cell + $gap)
            $y = $pad + $r * ($cell + $gap)
            # 让部分格子变暗，模拟“已找到”的状态，更有游戏感
            if ((($r + $c) % 3) -eq 0) {
                $g.FillPath($accent, (New-RoundedPath $x $y $cell $cell ($cell * 0.22)))
            } else {
                $g.FillPath($dim, (New-RoundedPath $x $y $cell $cell ($cell * 0.22)))
            }
        }
    }

    # 释放资源
    $accent.Dispose(); $dim.Dispose(); $bg.Dispose(); $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "已生成: $path"
}

$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Icon 512 (Join-Path $dir 'icon-512.png')
New-Icon 192 (Join-Path $dir 'icon-192.png')
New-Icon 180 (Join-Path $dir 'apple-touch-icon.png')
