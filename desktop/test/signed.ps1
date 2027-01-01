# Checks every program and library in the given folders (Windows, PowerShell 7): a valid signature from the right
# publisher and, for our own files, that it is embedded and has an RFC 3161 timestamp made with SHA-256.
# Run after a signed build: desktop/test/signed.ps1 build/desktop
param([Parameter(Mandatory)][string[]]$Path, [string]$Publisher = 'Kintarla Pty Ltd')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security.Cryptography.Pkcs, System.Reflection.Metadata

# Electron ships this library with Microsoft's own signature, which stays. Windows can also know it from its own list
# of signed files, and then it reports the second name.
$others = @{ 'd3dcompiler_47.dll' = 'Microsoft Corporation', 'Microsoft Windows' }

# The hash of the RFC 3161 timestamp in the signature, or nothing if there is no such timestamp.
function Get-TimestampHash([string]$file) {
  $bytes = [IO.File]::ReadAllBytes($file)
  $pe = [Reflection.PortableExecutable.PEReader]::new([IO.MemoryStream]::new($bytes))
  $table = $pe.PEHeaders.PEHeader.CertificateTableDirectory
  if (!$table.Size) { return }
  $at = $table.RelativeVirtualAddress # for this table alone, a position in the file
  $signature = [Security.Cryptography.Pkcs.SignedCms]::new()
  $signature.Decode([byte[]]$bytes[($at + 8)..($at + [BitConverter]::ToInt32($bytes, $at) - 1)])
  foreach ($attribute in $signature.SignerInfos[0].UnsignedAttributes) {
    if ($attribute.Oid.Value -ne '1.3.6.1.4.1.311.3.3.1') { continue }
    $token = $null; $read = 0
    if ([Security.Cryptography.Pkcs.Rfc3161TimestampToken]::TryDecode($attribute.Values[0].RawData, [ref]$token, [ref]$read)) { return $token.TokenInfo.HashAlgorithmId.Value }
  }
}

$files = @(Get-ChildItem $Path -Recurse -File -Include *.exe, *.dll, *.node)
if (!$files) { throw 'There are no programs to check.' }
$bad = 0
foreach ($file in $files) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  $signer = if ($signature.SignerCertificate) { $signature.SignerCertificate.GetNameInfo('SimpleName', $false) }
  $ours = !$others.ContainsKey($file.Name)
  $expected = $ours ? @($Publisher) : $others[$file.Name]
  $problem =
    if ($signature.Status -ne 'Valid') { "$($signature.Status)" }
    elseif ($signer -notin $expected) { "signed by $signer" }
    elseif (!$ours) { }
    elseif ($signature.SignatureType -ne 'Authenticode') { 'the signature is not in the file' }
    elseif (!$signature.TimeStamperCertificate) { 'no timestamp' }
    elseif ((Get-TimestampHash $file.FullName) -ne '2.16.840.1.101.3.4.2.1') { 'the timestamp is not RFC 3161 with SHA-256' }
  if ($problem) { ++$bad; Write-Host "BAD  $($file.FullName): $problem" } else { Write-Host "ok   $($file.FullName): $signer" }
}
if ($bad) { throw "$bad of $($files.Count) files failed." }
Write-Host "All $($files.Count) files are signed."
