<#
.SYNOPSIS
  One-off generator for the Bloomly App_Icons (Phase 10, Requirement 17.3).

.DESCRIPTION
  Writes icon-192.png, icon-512.png and icon-512-maskable.png from assets/bunny.png
  into frontend/public/icons/. The PNGs are kept in the repository; the build never
  runs this script and generates no icon (Requirement 17.5).

  Background colour: #fff7f9, the `background` / `surface` token in
  frontend/tailwind.config.js. It matches `background_color` in
  frontend/public/manifest.webmanifest and the `theme-color` meta in index.html,
  so the splash screen and the maskable icon share one colour.

  - "any" icons: the bunny scaled to fit the square (aspect ratio preserved),
    centered on the background colour, high-quality bicubic interpolation.
  - maskable icon: solid background fill, the bunny scaled into the inner 80%
    safe zone (10% padding on each side), aspect ratio preserved.

  Works in Windows PowerShell 5.1 and PowerShell 7 on Windows (System.Drawing).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-icons.ps1
#>
[CmdletBinding()]
param(
  # Defaults (resolved below relative to this script): ..\assets\bunny.png and ..\frontend\public\icons
  [string]$Source = '',
  [string]$OutDir = '',
  [string]$Background = '#fff7f9'
)

$ErrorActionPreference = 'Stop'

# $PSScriptRoot is not reliably set while Windows PowerShell 5.1 binds param defaults.
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
if (-not $Source) { $Source = Join-Path $scriptDir '..\assets\bunny.png' }
if (-not $OutDir) { $OutDir = Join-Path $scriptDir '..\frontend\public\icons' }

function Write-Icon {
  param(
    [System.Drawing.Image]$Image,
    [int]$Size,
    [double]$SafeZone,
    [System.Drawing.Color]$Fill,
    [string]$Path
  )
  $bitmap = $null
  $graphics = $null
  $brush = $null
  $attributes = $null
  try {
    $bitmap = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

    $brush = New-Object System.Drawing.SolidBrush($Fill)
    $graphics.FillRectangle($brush, 0, 0, $Size, $Size)

    # Fit the image inside a box of (Size * SafeZone), preserving aspect ratio, centered.
    $box = $Size * $SafeZone
    $scale = [Math]::Min($box / $Image.Width, $box / $Image.Height)
    $w = [int][Math]::Round($Image.Width * $scale)
    $h = [int][Math]::Round($Image.Height * $scale)
    $x = [int][Math]::Floor(($Size - $w) / 2)
    $y = [int][Math]::Floor(($Size - $h) / 2)
    $dest = New-Object System.Drawing.Rectangle($x, $y, $w, $h)

    # TileFlipXY stops bicubic sampling from blending a faint halo in at the edges.
    $attributes = New-Object System.Drawing.Imaging.ImageAttributes
    $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
    $graphics.DrawImage($Image, $dest, 0, 0, $Image.Width, $Image.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)

    $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Host ("wrote {0} ({1}x{1}, image {2}x{3} at {4},{5})" -f $Path, $Size, $w, $h, $x, $y)
  }
  finally {
    if ($attributes) { $attributes.Dispose() }
    if ($brush) { $brush.Dispose() }
    if ($graphics) { $graphics.Dispose() }
    if ($bitmap) { $bitmap.Dispose() }
  }
}

$image = $null
try {
  Add-Type -AssemblyName System.Drawing

  $sourcePath = [System.IO.Path]::GetFullPath($Source)
  if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
    throw "Source image not found: $sourcePath"
  }
  $outPath = [System.IO.Path]::GetFullPath($OutDir)
  if (-not (Test-Path -LiteralPath $outPath -PathType Container)) {
    New-Item -ItemType Directory -Path $outPath -Force | Out-Null
  }

  $fill = [System.Drawing.ColorTranslator]::FromHtml($Background)
  $image = [System.Drawing.Image]::FromFile($sourcePath)

  Write-Icon -Image $image -Size 192 -SafeZone 1.0 -Fill $fill -Path (Join-Path $outPath 'icon-192.png')
  Write-Icon -Image $image -Size 512 -SafeZone 1.0 -Fill $fill -Path (Join-Path $outPath 'icon-512.png')
  Write-Icon -Image $image -Size 512 -SafeZone 0.8 -Fill $fill -Path (Join-Path $outPath 'icon-512-maskable.png')
}
catch {
  Write-Error "make-icons failed: $($_.Exception.Message)" -ErrorAction Continue
  exit 1
}
finally {
  if ($image) { $image.Dispose() }
}
exit 0
