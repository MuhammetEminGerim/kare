#requires -Version 3.0
# Generates src\icon.ico (multi-size, PNG-compressed) for Kare.
param(
    [string]$OutFile = (Join-Path $PSScriptRoot 'icon.ico')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-RoundedRect {
    param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)

    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $R * 2
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

$sizes = @(16, 20, 24, 32, 40, 48, 64, 128, 256)
$accentTop = [System.Drawing.ColorTranslator]::FromHtml('#f7b65c')
$accentBottom = [System.Drawing.ColorTranslator]::FromHtml('#e08c22')
$bookColor = [System.Drawing.ColorTranslator]::FromHtml('#11151b')

$entries = New-Object System.Collections.ArrayList

foreach ($size in $sizes) {
    $s = [float]$size
    $bmp = New-Object System.Drawing.Bitmap -ArgumentList $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $radius = [Math]::Max(2.0, $s * 0.22)
    $bgPath = New-RoundedRect 0 0 $s $s $radius
    $rect = New-Object System.Drawing.RectangleF -ArgumentList 0, 0, $s, $s
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList $rect, $accentTop, $accentBottom, ([System.Drawing.Drawing2D.LinearGradientMode]::ForwardDiagonal)
    $g.FillPath($brush, $bgPath)
    $brush.Dispose()
    $bgPath.Dispose()

    # Open book silhouette with a thin spine gap.
    $leftPage = @(
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.16 * $s)), ([float](0.345 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.49 * $s)), ([float](0.405 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.49 * $s)), ([float](0.75 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.16 * $s)), ([float](0.68 * $s)))
    )
    $rightPage = @(
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.84 * $s)), ([float](0.345 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.51 * $s)), ([float](0.405 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.51 * $s)), ([float](0.75 * $s)))
        (New-Object System.Drawing.PointF -ArgumentList ([float](0.84 * $s)), ([float](0.68 * $s)))
    )

    $bookBrush = New-Object System.Drawing.SolidBrush($bookColor)
    $g.FillPolygon($bookBrush, [System.Drawing.PointF[]]$leftPage)
    $g.FillPolygon($bookBrush, [System.Drawing.PointF[]]$rightPage)

    # Page lines, only where they can be resolved.
    if ($size -ge 48) {
        $pen = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::FromArgb(90, 240, 166, 60)), ([float][Math]::Max(1.0, $s * 0.018))
        $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        for ($i = 0; $i -lt 3; $i++) {
            $yy = (0.47 + 0.095 * $i) * $s
            $g.DrawLine($pen, 0.205 * $s, ($yy + 0.018 * $s), 0.435 * $s, ($yy + 0.042 * $s))
            $g.DrawLine($pen, 0.565 * $s, ($yy + 0.042 * $s), 0.795 * $s, ($yy + 0.018 * $s))
        }
        $pen.Dispose()
    }

    $bookBrush.Dispose()
    $g.Dispose()

    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()

    [void]$entries.Add([pscustomobject]@{
        Width = $size
        Height = $size
        Bytes = $ms.ToArray()
    })
    $ms.Dispose()
}

$dir = Split-Path -Parent $OutFile
if ($dir -and -not (Test-Path $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

$stream = [System.IO.File]::Open($OutFile, [System.IO.FileMode]::Create)
$writer = New-Object System.IO.BinaryWriter($stream)

$writer.Write([UInt16]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]$entries.Count)

$offset = 6 + (16 * $entries.Count)
foreach ($entry in $entries) {
    $w = if ($entry.Width -ge 256) { 0 } else { $entry.Width }
    $h = if ($entry.Height -ge 256) { 0 } else { $entry.Height }
    $writer.Write([Byte]$w)
    $writer.Write([Byte]$h)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$entry.Bytes.Length)
    $writer.Write([UInt32]$offset)
    $offset += $entry.Bytes.Length
}

foreach ($entry in $entries) {
    $writer.Write([Byte[]]$entry.Bytes)
}

$writer.Flush()
$writer.Close()
$stream.Dispose()

Write-Host ("Icon written: {0} ({1} sizes)" -f $OutFile, $entries.Count)
