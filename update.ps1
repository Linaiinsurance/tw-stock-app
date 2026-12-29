# 台股分析 App：抓取真實資料並推送到 GitHub Pages
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path $Root 'update.log'
$Data = Join-Path $Root 'data.json'
$AllData = Join-Path $Root 'all_stocks.json'
$SiteUrl = 'https://linaiinsurance.github.io/tw-stock-app/'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

$env:USERPROFILE = 'C:\Users\cuikp'
$env:PATH = 'C:\Users\cuikp\.local\bin;C:\Program Files\Git\cmd;' + $env:PATH
$env:PYTHONUTF8 = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'

$Python = 'C:\Users\cuikp\AppData\Local\Python\pythoncore-3.14-64\python.exe'
$Git = 'C:\Program Files\Git\cmd\git.exe'

function Log([string]$Message) {
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    [System.IO.File]::AppendAllText($Log, $line + [Environment]::NewLine, $Utf8)
    Write-Host $line
}

function Run([string]$Exe, [string]$Arguments) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = $Arguments
    $psi.WorkingDirectory = $Root
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = $Utf8
    $psi.StandardErrorEncoding = $Utf8
    $p = New-Object System.Diagnostics.Process
    $p.StartInfo = $psi
    [void]$p.Start()
    $null = $p.Handle
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $errTask = $p.StandardError.ReadToEndAsync()
    $p.WaitForExit()
    $out = $outTask.Result
    $err = $errTask.Result
    foreach ($stream in @($out, $err)) {
        if ($stream) {
            foreach ($l in ($stream -split "\r?\n")) {
                if ($l.Trim()) { Log ('  ' + $l) }
            }
        }
    }
    $code = $p.ExitCode
    if ($null -eq $code) { $code = 1 }
    Write-Output -NoEnumerate ([int]$code)
    $p.Dispose()
    return
}

function RunGit([string]$Arguments, [bool]$Required = $true) {
    Log ('git ' + $Arguments)
    $result = @(Run $Git $Arguments)
    $code = [int]$result[-1]
    if ($Required -and $code -ne 0) { throw ('git ' + $Arguments + ' 失敗，結束代碼 ' + $code) }
    return $code
}

function ReadData([string]$Path) {
    return ([System.IO.File]::ReadAllText($Path, $Utf8) | ConvertFrom-Json)
}

function ContentWithoutTime([string]$Path) {
    $text = [System.IO.File]::ReadAllText($Path, $Utf8)
    return [regex]::Replace($text, '"generated_at"\s*:\s*"[^"]*"\s*,?', '')
}

function SendLineAlert($new) {
    $token = $env:LINE_CHANNEL_ACCESS_TOKEN
    $userId = $env:LINE_USER_ID
    $cfgPath = Join-Path $Root 'line_config.json'
    if ((-not $token -or -not $userId) -and (Test-Path -LiteralPath $cfgPath)) {
        $cfg = ReadData $cfgPath
        if (-not $token) { $token = $cfg.LINE_CHANNEL_ACCESS_TOKEN }
        if (-not $userId) { $userId = $cfg.LINE_USER_ID }
    }
    if (-not $token -or -not $userId) {
        Log 'LINE 通知未設定（需 LINE_CHANNEL_ACCESS_TOKEN 與 LINE_USER_ID），略過發送'
        return
    }
    $hits = @($new.alerts.newly_below_ma60)
    if ($hits.Count -eq 0) { Log 'LINE 通知：今日自選股沒有新跌破季線，不發送。'; return }
    $statePath = Join-Path $Root '.cache\last_line_alert.json'
    if (Test-Path -LiteralPath $statePath) {
        if ([string](ReadData $statePath).data_date -eq [string]$new.data_date) {
            Log ('LINE 通知：' + $new.data_date + ' 已發送過，略過。')
            return
        }
    }
    $lines = @('【台股季線提醒】' + $new.data_date, '以下自選股今日新跌破季線（60 日均線）：')
    foreach ($h in $hits) {
        $lines += ('{0} {1}：收盤 {2}，季線 {3}，今日 {4}%' -f $h.ticker, $h.name, $h.close, $h.ma60, $h.change_pct)
    }
    $lines += ('完整資料：' + $SiteUrl)
    $body = @{ to = [string]$userId; messages = @(@{ type = 'text'; text = ($lines -join "`n") }) } | ConvertTo-Json -Depth 5
    try {
        [void](Invoke-RestMethod -Uri 'https://api.line.me/v2/bot/message/push' -Method Post `
            -Headers @{ Authorization = ('Bearer ' + $token) } -ContentType 'application/json; charset=utf-8' `
            -Body $Utf8.GetBytes($body) -TimeoutSec 30)
        [void](New-Item -ItemType Directory -Force -Path (Join-Path $Root '.cache'))
        [System.IO.File]::WriteAllText($statePath, ('{"data_date":"' + $new.data_date + '"}'), $Utf8)
        Log ('LINE 通知已發送：' + $hits.Count + ' 檔新跌破季線。')
    } catch {
        # 只記錄狀態碼，不輸出任何金鑰
        $status = $null
        if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
        Log ('LINE 通知發送失敗（HTTP ' + $status + '），資料更新照常進行。')
    }
}

$lock = $null
$exitCode = 0
try {
    try {
        $lock = [System.IO.File]::Open((Join-Path $Root 'update.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch {
        Log '已有另一個更新正在執行，本次略過。'
        exit 0
    }

    Log '===== 開始更新 ====='
    Set-Location -LiteralPath $Root

    if ((git -C $Root branch --show-current) -ne 'main') { throw '目前不在 main 分支，停止更新。' }
    $dirty = @(git -C $Root status --porcelain --untracked-files=no)
    if ($LASTEXITCODE -ne 0) { throw '無法讀取 git 狀態。' }
    if ($dirty.Count -gt 0) { throw ('儲存庫有尚未提交的變更，停止更新以免覆蓋：' + ($dirty -join '; ')) }

    [void](RunGit 'fetch origin main')
    $behind = [int](git -C $Root rev-list --count 'HEAD..origin/main')
    if ($behind -gt 0) {
        $rebaseCode = RunGit 'rebase --no-autostash origin/main' $false
        if ($rebaseCode -ne 0) {
            [void](RunGit 'rebase --abort' $false)
            throw '無法同步遠端 main，停止更新。'
        }
    }

    $backup = Join-Path $Root '.git\data.json.previous'
    [System.IO.File]::Copy($Data, $backup, $true)
    $allBackup = Join-Path $Root '.git\all_stocks.json.previous'
    $hadAll = Test-Path -LiteralPath $AllData
    if ($hadAll) { [System.IO.File]::Copy($AllData, $allBackup, $true) }
    try {
        if (-not (Test-Path -LiteralPath $Python)) {
            $Python = (Get-Command python.exe -ErrorAction Stop).Source
        }
        $result = @(Run $Python ('-X utf8 "' + (Join-Path $Root 'fetch_data.py') + '"'))
        $code = [int]$result[-1]
        if ($code -ne 0) { throw ('抓取資料失敗，結束代碼 ' + $code) }

        $old = ReadData $backup
        $new = ReadData $Data
        if (-not $new.data_date -or -not $new.stocks) { throw '新資料缺少必要欄位。' }
        if ([string]$new.data_date -lt [string]$old.data_date) {
            throw ('新資料日期 ' + $new.data_date + ' 早於舊資料 ' + $old.data_date)
        }
        foreach ($prop in $old.stocks.PSObject.Properties) {
            $t = $prop.Name
            $before = $prop.Value
            $after = $new.stocks.$t
            if (-not $after) { throw ('缺少股票 ' + $t) }
            if ($null -eq $after.close -or [double]$after.close -le 0) { throw ($t + ' 收盤價無效') }
            $bars = @($after.kline)
            if ($bars.Count -eq 0) { throw ($t + ' 沒有 K 線') }
            if ([string]$bars[-1].date -lt [string](@($before.kline)[-1].date)) { throw ($t + ' K 線日期倒退') }
            if ($before.institutional -and -not $after.institutional) { throw ($t + ' 缺少法人資料') }
            if (-not $after.is_etf) {
                if ($null -ne $before.pe -and $null -eq $after.pe -and $new.data_date -eq $old.data_date) {
                    throw ($t + ' 缺少本益比')
                }
            }
        }
        if ($old.dividends -and -not $new.dividends) { throw '缺少配息資料。' }
        if ($null -eq $new.market.taiex.close -or [double]$new.market.taiex.close -le 0) { throw '缺少加權指數收盤。' }
        if ($null -eq $new.alerts) { throw '缺少 alerts 物件。' }
        if (-not (Test-Path -LiteralPath $AllData)) { throw '缺少 all_stocks.json。' }
        $all = ReadData $AllData
        if (-not $all.data_date) { throw 'all_stocks.json 缺少 data_date。' }
        if ($null -eq $all.count -or [int]$all.count -lt 1000) { throw ('all_stocks.json 檔數太少：' + $all.count) }
        Log ('資料檢查通過：資料日 ' + $new.data_date + '，2330 收盤 ' + $new.stocks.'2330'.close + '，全市場 ' + $all.count + ' 檔')
    } catch {
        [System.IO.File]::Copy($backup, $Data, $true)
        if ($hadAll) { [System.IO.File]::Copy($allBackup, $AllData, $true) }
        elseif (Test-Path -LiteralPath $AllData) { Remove-Item -LiteralPath $AllData -Force }
        Log '未發布新資料，已還原本機上一份 data.json 與 all_stocks.json。'
        throw
    }

    SendLineAlert $new

    $allChanged = (-not $hadAll) -or ([System.IO.File]::ReadAllText($allBackup, $Utf8) -ne [System.IO.File]::ReadAllText($AllData, $Utf8))
    if ($allChanged -or [System.IO.File]::ReadAllText($backup, $Utf8) -ne [System.IO.File]::ReadAllText($Data, $Utf8)) {
        [void](RunGit 'add -- data.json all_stocks.json')
        $date = Get-Date -Format 'yyyy-MM-dd'
        [void](RunGit ('commit --only -m "資料更新 ' + $date + '" -- data.json all_stocks.json'))
    } else {
        [void](RunGit 'checkout -- data.json all_stocks.json')
        Log '除了產生時間之外，資料沒有變更。'
    }

    $ahead = [int](git -C $Root rev-list --count 'origin/main..HEAD')
    if ($ahead -gt 0) {
        $pushed = $false
        for ($i = 1; $i -le 3; $i++) {
            $c = RunGit 'push origin main' $false
            if ($c -eq 0) { $pushed = $true; break }
            if ($i -lt 3) { Start-Sleep -Seconds 10 }
        }
        if (-not $pushed) { throw '推送失敗，本機提交會保留，下次執行再推送。' }
        Log ('推送成功：' + (git -C $Root rev-parse --short HEAD))
    } else {
        Log '遠端已是最新，不需要推送。'
    }
    Log '===== 更新完成 ====='
} catch {
    $exitCode = 1
    Log ('錯誤：' + $_.Exception.Message + ' [' + $_.InvocationInfo.ScriptLineNumber + ']')
} finally {
    if ($lock) { $lock.Dispose() }
}
exit $exitCode
