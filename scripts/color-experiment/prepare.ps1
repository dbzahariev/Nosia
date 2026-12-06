param(
 [Parameter(Mandatory=$true)][string]$Portrait,
 [Parameter(Mandatory=$true)][string]$Template,
 [Parameter(Mandatory=$true)][string]$OutputDir
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$workspace=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$output=[System.IO.Path]::GetFullPath($OutputDir)
if(!$output.StartsWith((Join-Path $workspace '.experiments')+[System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase)){throw 'Output must be an ignored .experiments subdirectory'}
New-Item -ItemType Directory -Force -Path $output | Out-Null
$inputs=@($Portrait,$Template)
for($i=0;$i -lt 2;$i++){
 $inputPath=[System.IO.Path]::GetFullPath($inputs[$i])
 if(!$inputPath.StartsWith($workspace+[System.IO.Path]::DirectorySeparatorChar,[System.StringComparison]::OrdinalIgnoreCase)){throw 'Reference must be inside workspace'}
 $destination=Join-Path $output "reference-$i.png"
 if(Test-Path -LiteralPath $destination){throw 'Reference already exists; choose a fresh run directory'}
 $source=[System.Drawing.Image]::FromFile($inputPath)
 try{
  $scale=[Math]::Min(1.0,500.0/[Math]::Max($source.Width,$source.Height))
  $bitmap=[System.Drawing.Bitmap]::new([int][Math]::Round($source.Width*$scale),[int][Math]::Round($source.Height*$scale))
  $g=[System.Drawing.Graphics]::FromImage($bitmap)
  try{
   $g.Clear([System.Drawing.Color]::White)
   $g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
   $g.DrawImage($source,0,0,$bitmap.Width,$bitmap.Height)
   $bitmap.Save($destination,[System.Drawing.Imaging.ImageFormat]::Png)
   Write-Output "Reference $i : $($bitmap.Width)x$($bitmap.Height)"
  }finally{$g.Dispose();$bitmap.Dispose()}
 }finally{$source.Dispose()}
}
