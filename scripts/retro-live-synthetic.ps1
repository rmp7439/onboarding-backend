param(
 [Parameter(Mandatory=$true)][ValidateSet("prepare","verify","apply","rollback","recover-original","recover-candidate")][string]$Action,
 [Parameter(Mandatory=$true)][string]$Workspace,
 [string]$Fixture
)
$ErrorActionPreference = "Stop"
$anon = Read-Host "Legacy anon key" -AsSecureString
$password = Read-Host "Dedicated synthetic user password" -AsSecureString
$a = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($anon)
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
try {
  $payload = @{anon=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($a);password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)} | ConvertTo-Json -Compress
  $payload | node scripts/retro-live-synthetic.cjs $Action $Workspace $Fixture
  if ($LASTEXITCODE -ne 0) { throw "Synthetic integration stopped; do not retry blindly." }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($a)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)
  Remove-Variable payload -ErrorAction SilentlyContinue
}
