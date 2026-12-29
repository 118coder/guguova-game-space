#requires -Version 5.1
# Run with Windows PowerShell 5.1 and a trusted .NET Framework single-file build.
# Supply an existing scratch directory. Nothing in the profile is reused.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string] $Exe,
    [Parameter(Mandatory = $true)] [string] $WorkRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') { throw '请用 Windows PowerShell 5.1 运行。' }
$binary = Get-Item -LiteralPath $Exe
$base = Get-Item -LiteralPath $WorkRoot
if ($binary.PSIsContainer -or !$base.PSIsContainer) { throw '请指定单文件程序和已有的临时目录。' }

$failures = New-Object 'System.Collections.Generic.List[string]'
function Assert-StoreCheck([bool] $Passed, [string] $Label) {
    if (!$Passed) {
        $failures.Add($Label)
        Write-Host "FAIL  $Label"
    }
}

function Get-LibraryBytes {
    [Convert]::ToBase64String([IO.File]::ReadAllBytes($library))
}

# Acquire a fresh child directory without -Force. Never clean the caller's root.
$name = 'verify-store-' + [guid]::NewGuid().ToString('N')
$run = New-Item -Path (Join-Path $base.FullName $name) -ItemType Directory
$oldRoot, $oldTemp, $oldTmp = $env:NOVA_DATA_ROOT, $env:TEMP, $env:TMP
try {
    $env:NOVA_DATA_ROOT = [IO.Directory]::CreateDirectory((Join-Path $run.FullName 'profile')).FullName
    $env:TEMP = $env:TMP = [IO.Directory]::CreateDirectory((Join-Path $run.FullName 'temp')).FullName
    $library = Join-Path $env:NOVA_DATA_ROOT 'library.json'
    $packs = Join-Path $run.FullName 'packs'

    $assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($binary.FullName))
    $paths = $assembly.GetType('NovaGameSpace.Services.AppPaths', $true)
    if ($paths::Root -ne $env:NOVA_DATA_ROOT -or $paths::LibraryFile -ne $library) {
        throw '程序未使用隔离游戏库，停止测试。'
    }
    $paths::Ensure()
    $store = $assembly.CreateInstance('NovaGameSpace.Services.StoreService')
    $backup = $assembly.GetType('NovaGameSpace.Services.BackupService', $true)

    if (Test-Path -LiteralPath $library) { throw '首次启动前已存在游戏库，停止测试。' }
    $store.Load()
    Assert-StoreCheck ($store.Library.Games.Count -eq 0) '首次读取没有得到空游戏库'
    Assert-StoreCheck ($store.Save() -eq $true) '首次保存未明确返回成功'
    $good = '{"schema":1,"currentGameId":"a","games":[{"id":"a","name":"测试 A","hidden":true}]}'
    $cases = [ordered]@{
        '截断的 JSON' = '{"games":['
        '空文件'      = ''
        '缺少 games'  = '{}'
        '空对象引用'  = 'null'
        '空游戏列表引用' = '{"games":null}'
        '空游戏条目'  = '{"games":[null]}'
        '独占文件'    = $good
    }

    foreach ($case in $cases.GetEnumerator()) {
        [IO.File]::WriteAllText($library, $case.Value)
        $before = Get-LibraryBytes
        $lock = $null
        if ($case.Key -eq '独占文件') {
            $lock = [IO.File]::Open($library, 'Open', 'ReadWrite', 'None')
        }
        $rejected = $false
        try { $store.Load() }
        catch {
            # PowerShell wraps the service exception. Its inner cause can be a JSON or I/O error.
            for ($cause = $_.Exception; $cause; $cause = $cause.InnerException) {
                if ($cause.GetType().FullName -eq 'NovaGameSpace.Services.LibraryLoadException') {
                    $rejected = $true
                    break
                }
            }
        }
        finally { if ($lock) { $lock.Dispose() } }

        $label = $case.Key
        Assert-StoreCheck $rejected "$label 未抛出 LibraryLoadException"
        # Release the lock before Save so the OS cannot mask a missing write guard.
        $saved = $store.Save()
        Assert-StoreCheck ($saved -is [bool] -and !$saved) "$label 读取失败后仍允许保存"
        Assert-StoreCheck ((Get-LibraryBytes) -ceq $before) "$label 原文件被改写"

        [IO.File]::WriteAllText($library, $good)
        $store.Load()
        Assert-StoreCheck ($store.Library.Games[0].Id -eq 'a' -and $store.Save() -eq $true) "$label 修复文件后仍不能读写"
    }

    $sampleDir = [IO.Directory]::CreateDirectory((Join-Path $paths::Media 'a')).FullName
    $cover = Join-Path $sampleDir 'cover.jpg'
    [IO.File]::WriteAllText($cover, 'test media before backup')
    $export = $backup::Export($store, $packs, 'valid')
    if (!$export.Ok -or !(Test-Path -LiteralPath $export.Path -PathType Leaf)) {
        throw "有效备份未生成，无法继续测试导入。$($export.Error)"
    }
    $other = '{"schema":1,"currentGameId":"b","games":[{"id":"b","name":"测试 B"}]}'
    [IO.File]::WriteAllText($library, $other)
    $store.Load()
    Assert-StoreCheck ($store.Save() -eq $true) '无法保存第二份游戏库'
    $before = Get-LibraryBytes
    $baseline = [IO.File]::ReadAllBytes($library)
    [IO.File]::WriteAllText($cover, 'test media after backup')

    # An existing directory at the staging path forces a deterministic write failure.
    $blocker = New-Item -Path ($library + '.tmp') -ItemType Directory
    try {
        $saved = $store.Save()
        Assert-StoreCheck ($saved -is [bool] -and !$saved) '临时文件被占用时保存未返回失败'
        $failed = $backup::Export($store, $packs, 'blocked')
        Assert-StoreCheck ($failed.Ok -eq $false) '无法保存时仍报告备份成功'
        $failed = $backup::Import($store, $export.Path, 'replace')
        Assert-StoreCheck ($failed.Ok -eq $false) '无法保存时仍报告导入成功'
        Assert-StoreCheck ($store.Library.CurrentGameId -eq 'b' -and $store.Library.Games[0].Id -eq 'b') '导入失败却替换了内存中的游戏'
        Assert-StoreCheck ((Get-LibraryBytes) -ceq $before) '保存失败却改写了原文件'
        Assert-StoreCheck ([IO.File]::ReadAllText($cover) -eq 'test media after backup') '导入失败却改写了原封面'
    }
    finally { Remove-Item -LiteralPath $blocker.FullName }

    # Use a valid pack manifest so the library reader itself rejects the invalid contents.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $source = [IO.Directory]::CreateDirectory((Join-Path $run.FullName 'bad-pack')).FullName
    [IO.File]::WriteAllText((Join-Path $source 'manifest.json'), '{"schema":1}')
    foreach ($case in $cases.GetEnumerator()) {
        if ($case.Key -eq '独占文件') { continue }
        [IO.File]::WriteAllBytes($library, $baseline)
        $store.Load()
        [IO.File]::WriteAllText((Join-Path $source 'library.json'), $case.Value)
        $pack = Join-Path $packs ([guid]::NewGuid().ToString('N') + '.nova-pack')
        [IO.Compression.ZipFile]::CreateFromDirectory($source, $pack)
        $failed = $backup::Import($store, $pack, 'replace')
        Assert-StoreCheck ($failed.Ok -eq $false) "接受了损坏的数据包 $($case.Key)"
        Assert-StoreCheck ((Get-LibraryBytes) -ceq $before -and $store.Library.CurrentGameId -eq 'b' -and
            $store.Library.Games.Count -eq 1 -and $store.Library.Games[0].Id -eq 'b') "损坏的数据包覆盖了游戏库 $($case.Key)"
    }

    [IO.File]::WriteAllBytes($library, $baseline)
    $store.Load()
    $merged = $backup::Import($store, $export.Path, 'merge')
    $store.Load()
    Assert-StoreCheck ($merged.Ok -and $merged.Added -eq 1 -and $store.Library.Games.Count -eq 2 -and
        $store.Library.CurrentGameId -eq 'b' -and $store.Find('a').Hidden) '合并丢失原有游戏或导入项'
    Assert-StoreCheck ([IO.File]::ReadAllText($cover) -eq 'test media before backup') '合并没有还原备份中的媒体'
    $again = $backup::Import($store, $export.Path, 'merge')
    $store.Load()
    Assert-StoreCheck ($again.Ok -and $again.Added -eq 0 -and $store.Library.Games.Count -eq 2) '重复合并新增了重复游戏'
    $restored = $backup::Import($store, $export.Path, 'replace')
    Assert-StoreCheck ($restored.Ok -eq $true) "正常导入失败 $($restored.Error)"
    Assert-StoreCheck ($store.Library.CurrentGameId -eq 'a') '正常导入后内存中的游戏未更新'
    $store.Load()
    Assert-StoreCheck ($store.Library.Games.Count -eq 1 -and $store.Library.Games[0].Id -eq 'a' -and
        $store.Library.Games[0].Hidden -and $store.Library.CurrentGameId -eq 'a') '重新读取后与备份内容不符'

    if ($failures.Count) { throw "游戏库存储回归失败，共 $($failures.Count) 项。" }
    Write-Host "OK  首次启动、$($cases.Count) 种读取失败与恢复、保存失败、备份导出与合并、重复导入、覆盖恢复、媒体文件、$($cases.Count - 1) 种损坏备份。"
}
finally {
    $env:NOVA_DATA_ROOT, $env:TEMP, $env:TMP = $oldRoot, $oldTemp, $oldTmp
    $child = Get-Item -LiteralPath $run.FullName -Force
    if ($child.Parent.FullName -ne $base.FullName -or $child.Name -cne $name -or
        ($child.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw '临时测试目录不匹配，已停止清理。'
    }
    Remove-Item -LiteralPath $child.FullName -Recurse -Force
}
