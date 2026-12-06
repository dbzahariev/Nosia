param(
 [Parameter(Mandatory=$true)][string]$DataDir,
 [Parameter(Mandatory=$true)][string]$RegionsFile,
 [Parameter(Mandatory=$true)][string]$OutputDir
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$root=[System.IO.Path]::GetFullPath($DataDir)
$output=[System.IO.Path]::GetFullPath($OutputDir)
$workspace=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if(!$root.StartsWith($workspace+[System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase) -or
 !$output.StartsWith((Join-Path $workspace '.experiments')+[System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase)){throw 'Use workspace input and .experiments output'}
New-Item -ItemType Directory -Force -Path $output | Out-Null
if(Test-Path -LiteralPath "$output\samples.json"){throw 'Output already exists'}
$definitions=Get-Content -Raw -Encoding UTF8 -LiteralPath $RegionsFile | ConvertFrom-Json
$samples=@()
foreach($entry in $definitions){
 if($entry.id -notmatch '^\w+-[1-9][0-9]*$'){throw 'Invalid image ID'}
 $img=[System.Drawing.Bitmap]::new("$root\$($entry.id).png")
 $overlay=[System.Drawing.Bitmap]::new($img)
 $g=[System.Drawing.Graphics]::FromImage($overlay)
 $pen=[System.Drawing.Pen]::new([System.Drawing.Color]::Magenta,2)
 $font=[System.Drawing.Font]::new('Arial',10)
 try{
  $regions=@()
  foreach($region in $entry.regions){
   $x=[int]$region.rect[0];$y=[int]$region.rect[1];$w=[int]$region.rect[2];$h=[int]$region.rect[3]
   if($x -lt 0 -or $y -lt 0 -or $w -lt 1 -or $h -lt 1 -or $x+$w -gt $img.Width -or $y+$h -gt $img.Height){throw 'Region outside image'}
   $pixels=@()
   for($dy=0;$dy -lt $h;$dy++){for($dx=0;$dx -lt $w;$dx++){
    $c=$img.GetPixel($x+$dx,$y+$dy);$pixels+=,@([int]$c.R,[int]$c.G,[int]$c.B)
   }}
   $regions+=@{name=$region.name;rect=@($x,$y,$w,$h);pixels=$pixels}
   $g.DrawRectangle($pen,$x,$y,$w,$h)
   $g.DrawString($region.name,$font,[System.Drawing.Brushes]::Magenta,$x,$y-17)
  }
  $overlay.Save("$output\$($entry.id)-regions.png",[System.Drawing.Imaging.ImageFormat]::Png)
  $samples+=@{id=$entry.id;regions=$regions}
 }finally{$g.Dispose();$pen.Dispose();$font.Dispose();$overlay.Dispose();$img.Dispose()}
}
$samples | ConvertTo-Json -Depth 8 -Compress | Set-Content -Encoding UTF8 -LiteralPath "$output\samples.json"
