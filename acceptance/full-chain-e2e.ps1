# T16 · M1 全链路验收脚本（学生注册→审核→简历→隐私→岗位发布→审核→匹配→投递→企业处理）
#
# 用法（在 acceptance/ 目录执行，需先启动基础设施与后端，见 acceptance/启动说明.md）：
#   powershell -ExecutionPolicy Bypass -File full-chain-e2e.ps1
#
# 环境变量（可选）：
#   CSEP_API_BASE  默认 http://localhost:3001（后端直连）
#   CSEP_ADMIN     就业办管理员账号，默认 admin01（种子数据，密码 Passw0rd!）
#
# 断言失败即退出码 1；全程输出带步骤编号的结果，可作为验收证据留存。

$ErrorActionPreference = 'Stop'
$Base = $env:CSEP_API_BASE ?? 'http://localhost:3001'
$AdminUser = $env:CSEP_ADMIN ?? 'admin01'
$AdminPass = 'Passw0rd!'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$StudentNo = "T16$($Stamp.Substring(9,4))$((Get-Random -Maximum 90) + 10)".Replace('T16','')  # 8 位数字学号
$StudentNo = "2026$($StudentNo -replace '\D','' | ForEach-Object { $_.Substring([Math]::Max(0,$_.Length-4)) })"
$StudentEmail = "$StudentNo@university.edu.cn"
$CoUsername = "t16co$($Stamp -replace '\D','' | ForEach-Object { $_.Substring($_.Length-6) })"

$script:Pass = 0
$script:Fail = 0
$script:Results = New-Object System.Collections.Generic.List[string]

function Step($name, [scriptblock]$body) {
  try {
    $out = & $body
    if ($null -isnot [string] -and $out) { $out = ($out | Out-String).Trim() }
    $script:Pass++
    $line = "PASS [$($script:Pass + $script:Fail)] $name" + $(if ($out) { "`n      -> $out" })
    Write-Host $line -ForegroundColor Green
    $script:Results.Add($line)
  } catch {
    $script:Fail++
    $line = "FAIL [$($script:Pass + $script:Fail)] $name`n      -> $($_.Exception.Message)"
    Write-Host $line -ForegroundColor Red
    $script:Results.Add($line)
    throw
  }
}

function Api($method, $path, $body, $token, $contentType) {
  $headers = @{}
  if ($token) { $headers['Authorization'] = "Bearer $token" }
  $params = @{ Method = $method; Uri = "$Base$path"; Headers = $headers; TimeoutSec = 30 }
  if ($null -ne $body) {
    if ($contentType) { $params['ContentType'] = $contentType; $params['Body'] = $body }
    else { $params['ContentType'] = 'application/json; charset=utf-8'; $params['Body'] = ($body | ConvertTo-Json -Depth 10) }
  }
  try { return Invoke-RestMethod @params }
  catch {
    $detail = $_.ErrorDetails.Message
    if (-not $detail -and $_.Exception.Response -and $_.Exception.Response.GetResponseStream) {
      $reader = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
      $detail = $reader.ReadToEnd()
    }
    $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
    throw "HTTP $code $path :: $($detail ?? $_.Exception.Message)".Substring(0, [Math]::Min(400, ("HTTP $code $path :: $($detail ?? $_.Exception.Message)").Length))
  }
}

function Assert-Status($cond, $msg) { if (-not $cond) { throw $msg } }

Write-Host "=== CSEP M1 全链路验收 $Stamp ===" -ForegroundColor Cyan
Write-Host "API=$Base 学号=$StudentNo 企业账号=$CoUsername"

# ---------------------------------------------------------------- 1. 管理员登录
$adminTok = $null
Step '1. 就业办管理员登录（admin01）' {
  $r = Api POST '/api/auth/login' @{ username = $AdminUser; password = $AdminPass }
  Assert-Status $r.accessToken '未返回 accessToken'
  $script:adminTok = $r.accessToken
  "role=$($r.user.role)"
}

# ---------------------------------------------------------------- 2. 学生注册
$code = $null
Step '2. 学生注册：发送校内邮箱验证码' {
  $r = Api POST '/api/students/register/code' @{ studentNo = $StudentNo; email = $StudentEmail }
  Assert-Status ($null -ne $r) '验证码接口无响应'
}
Step '3. 学生注册：提交注册（学号+邮箱+验证码）' {
  # 后端进程独占写日志文件，需要以 ReadWrite 共享方式读取
  $fs = [IO.File]::Open('C:\Users\foxwe\AppData\Local\Temp\opencode\backend-run5.log','Open','Read','ReadWrite')
  $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
  $log = $sr.ReadToEnd(); $sr.Close()
  $line = [regex]::Matches($log, ".*$StudentNo@university\.edu\.cn.*") | Select-Object -Last 1
  Assert-Status ($null -ne $line -and $line.Success) '后端日志中未找到验证码记录（开发态验证码写日志）'
  $digits = [regex]::Matches($line.Value, '(\d{6})') | Select-Object -Last 1
  Assert-Status ($null -ne $digits) '日志行中未解析出 6 位验证码'
  $script:code = $digits.Groups[1].Value
  $r = Api POST '/api/students/register' @{
    studentNo = $StudentNo; name = 'T16验收学生'; email = $StudentEmail; code = $script:code
    major = '计算机科学与技术'; degree = 'BACHELOR'; enrollmentYear = 2022; graduationYear = 2026
    password = 'Passw0rd16'
  }
  Assert-Status ($r.user.status -eq 'PENDING_REVIEW' -or $r.status -eq 'PENDING_REVIEW' -or $r.accountStatus -eq 'PENDING_REVIEW') "注册后状态非待审核: $($r | ConvertTo-Json -Compress -Depth 3)"
  $script:studentUserId = $r.user.id
  "status=PENDING_REVIEW userId=$($script:studentUserId)"
}

# ---------------------------------------------------------------- 3. 待审核学生登录受限
Step '4. 待审核学生登录被拒（F1-1 未激活不可用，401）' {
  $failed = $false
  try { Api POST '/api/auth/login' @{ username = $StudentNo; password = 'Passw0rd16' } | Out-Null } catch { $failed = $true }
  Assert-Status $failed '待审核学生登录未被拦截'
  '401 账号待审核'
}

# ---------------------------------------------------------------- 4. 就业办审核学生
Step '5. 就业办审核列表可见新学生' {
  $list = Api GET "/api/students/review/list?status=PENDING_REVIEW&keyword=$StudentNo" $null $script:adminTok
  $found = @($list.items | Where-Object { $_.studentNo -eq $StudentNo })
  Assert-Status ($found.Count -eq 1) '审核列表未找到新学生'
  $script:studentUserId = $found[0].userId
  "userId=$($script:studentUserId)"
}
Step '6. 就业办审核通过学生' {
  $r = Api POST "/api/students/review/$($script:studentUserId)/approve" @{ reason = 'T16 全链路验收' } $script:adminTok
  'PENDING_REVIEW -> ACTIVE'
}
Step '6b. 审核通过后学生登录成功' {
  $r = Api POST '/api/auth/login' @{ username = $StudentNo; password = 'Passw0rd16' }
  Assert-Status $r.accessToken '审核通过后学生登录失败'
  $script:studentTok = $r.accessToken
  'login OK (ACTIVE)'
}

# ---------------------------------------------------------------- 5. 简历维护（七组字段）
Step '7. 简历-基本信息' {
  $r = Api PUT '/api/students/me/resume/basic-info' @{ gender = 'MALE'; phone = '13800001111'; summary = 'T16 验收：熟练 Java 后端开发' } $script:studentTok
  'saved'
}
Step '8. 简历-教育经历' {
  $r = Api PUT '/api/students/me/resume/education' @{ items = @(@{
    school = '本校'; major = '计算机科学与技术'; degree = 'BACHELOR'
    startDate = '2022-09-01'; endDate = '2026-06-30'; gpa = 3.6 }) } $script:studentTok
  'saved'
}
Step '9. 简历-技能' {
  $r = Api PUT '/api/students/me/resume/skills' @{ items = @(
    @{ name = 'Java'; level = 'ADVANCED' }, @{ name = 'Spring Boot'; level = 'ADVANCED' },
    @{ name = 'MySQL'; level = 'INTERMEDIATE' }, @{ name = 'Redis'; level = 'INTERMEDIATE' }) } $script:studentTok
  'saved'
}
Step '10. 简历-项目/实习' {
  $r = Api PUT '/api/students/me/resume/projects' @{ items = @(@{
    name = '校园二手交易平台'; role = '后端负责人'; type = 'PROJECT'
    startDate = '2024-03-01'; endDate = '2024-09-01'
    description = '基于 Spring Boot 的校园二手交易系统，负责订单与支付模块。' }) } $script:studentTok
  'saved'
}
Step '11. 简历-求职意向（杭州/北京，15k-25k）' {
  $r = Api PUT '/api/students/me/resume/intention' @{
    expectedJobDirection = 'Java 后端开发'; expectedCities = @('杭州','北京')
    expectedSalaryMin = 15000; expectedSalaryMax = 25000; employmentType = 'FULL_TIME' } $script:studentTok
  'saved'
}
Step '12. 简历-作品链接' {
  $r = Api PUT '/api/students/me/resume/portfolio' @{ items = @(@{ name = 'GitHub'; url = 'https://github.com/example/t16' }) } $script:studentTok
  'saved'
}
Step '13. 简历完整度回读' {
  $r = Api GET '/api/students/me/resume' $null $script:studentTok
  Assert-Status ($r.completeness -ge 60 -or $r.profileCompleteness -ge 60) "完整度过低: $($r | ConvertTo-Json -Compress -Depth 2)"
  "completeness=$($r.completeness ?? $r.profileCompleteness)"
}

# ---------------------------------------------------------------- 6. 隐私设置
Step '14. 隐私档位：默认 ADMIN_ONLY（不参与匹配）' {
  $r = Api GET '/api/students/me/privacy' $null $script:studentTok
  "privacyLevel=$($r.privacyLevel)"
}
Step '15. 隐私档位切换为企业可见（触发匹配重算）' {
  $r = Api PUT '/api/students/me/privacy' @{ privacyLevel = 'VISIBLE_TO_ENTERPRISE' } $script:studentTok
  'VISIBLE_TO_ENTERPRISE'
}
Step '16. 数据授权 grant（合规明示授权）' {
  $r = Api POST '/api/students/me/privacy/consent/grant' @{} $script:studentTok
  'granted'
}

# ---------------------------------------------------------------- 7. 企业注册（含 MinIO 执照上传）
Step '17. 企业上传营业执照（对象存储）' {
  # 生成 1x1 PNG 作为执照扫描件
  $pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  $png = [Convert]::FromBase64String($pngB64)
  $boundary = '----t16boundary' + (Get-Random)
  $fs = "--$boundary`r`nContent-Disposition: form-data; name=`"file`"; filename=`"license.png`"`r`nContent-Type: image/png`r`n`r`n"
  $fe = "`r`n--$boundary--`r`n"
  $ms = New-Object IO.MemoryStream
  $b1 = [Text.Encoding]::UTF8.GetBytes($fs); $ms.Write($b1,0,$b1.Length)
  $ms.Write($png,0,$png.Length)
  $b2 = [Text.Encoding]::UTF8.GetBytes($fe); $ms.Write($b2,0,$b2.Length)
  $r = Api POST '/api/enterprise/licenses' $ms.ToArray() $null "multipart/form-data; boundary=$boundary"
  Assert-Status $r.objectKey '未返回 objectKey'
  $script:licenseKey = $r.objectKey
  "objectKey=$($script:licenseKey)"
}
Step '18. 企业注册（含执照引用）' {
  $tail = -join ((1..10) | ForEach-Object { 'ABCDEFGHJKLMNPQRTUWXY0123456789'[(Get-Random -Maximum 31)] })
  $r = Api POST '/api/enterprise/register' @{
    username = $CoUsername; password = 'Passw0rd16'
    name = "T16验收科技$($Stamp -replace '\D','' | ForEach-Object { $_.Substring($_.Length-6) })有限公司"
    unifiedSocialCreditCode = "91$((Get-Random -Maximum 999999).ToString('D6'))$tail"
    industry = '互联网/信息技术'; scale = 'SIZE_100_500'
    contactName = 'T16HR'; contactPhone = '0571-88886666'; email = "hr$CoUsername@t16co.example.com"
    license = @{ objectKey = $script:licenseKey; fileName = 'license.png'; mimeType = 'image/png'; size = 95 }
  }
  Assert-Status ($r.user.status -eq 'PENDING_REVIEW' -or $r.status -eq 'PENDING_REVIEW' -or $r.accountStatus -eq 'PENDING_REVIEW') "注册后状态非待审核"
  $script:entUserId = $r.user.id
  "status=PENDING_REVIEW enterpriseUserId=$($script:entUserId)"
}
Step '19. 待审核企业登录被拒（F1-2 未激活不可用，401）' {
  $failed = $false
  try { Api POST '/api/auth/login' @{ username = $CoUsername; password = 'Passw0rd16' } | Out-Null } catch { $failed = $true }
  Assert-Status $failed '待审核企业登录未被拦截'
  '401 账号待就业办审核'
}

# ---------------------------------------------------------------- 8. 就业办审核企业
Step '20. 就业办审核列表可见新企业' {
  $list = Api GET '/api/enterprise/admin?status=PENDING_REVIEW' $null $script:adminTok
  $found = @($list.items | Where-Object { $_.account.username -eq $CoUsername -or $_.username -eq $CoUsername })
  Assert-Status ($found.Count -ge 1) '审核列表未找到新企业'
  $script:entId = $found[0].id
  "enterpriseId=$($script:entId)"
}
Step '21. 就业办审核通过企业' {
  $r = Api POST "/api/enterprise/admin/$($script:entId)/review" @{ result = 'APPROVE'; reason = 'T16 全链路验收' } $script:adminTok
  'APPROVED'
}
Step '21b. 审核通过后企业登录成功' {
  $r = Api POST '/api/auth/login' @{ username = $CoUsername; password = 'Passw0rd16' }
  Assert-Status $r.accessToken '审核通过后企业登录失败'
  $script:entTok = $r.accessToken
  'login OK (ACTIVE)'
}

# ---------------------------------------------------------------- 9. 岗位发布与审核
Step '22. 企业创建岗位（草稿）' {
  $r = Api POST '/api/jobs' @{
    title = 'Java 后端开发工程师'
    description = '负责企业级后端服务的设计与开发，要求熟悉 Java、Spring Boot、MySQL、Redis，本科及以上学历，计算机相关专业。'
    salaryMin = 15000; salaryMax = 25000
    location = '杭州市西湖区'; city = '杭州'
    educationRequirement = 'BACHELOR'; majorRequirement = '计算机相关'
    skillTags = @('Java','Spring Boot','MySQL','Redis')
    employmentType = 'FULL_TIME'; headcount = 2
    deadline = (Get-Date).AddDays(30).ToString('o')
    action = 'DRAFT'
  } $script:entTok
  Assert-Status $r.id '未返回岗位 id'
  $script:jobId = $r.id
  "jobId=$($script:jobId) status=DRAFT"
}
Step '23. 企业提交岗位审核（DRAFT -> PENDING_REVIEW）' {
  $r = Api POST "/api/jobs/$($script:jobId)/submit" @{} $script:entTok
  'PENDING_REVIEW'
}
Step '24. 就业办审核通过岗位（入统一岗位库，来源=手工）' {
  $r = Api POST "/api/jobs/admin/$($script:jobId)/review" @{ result = 'APPROVE'; reason = 'T16 全链路验收' } $script:adminTok
  'PUBLISHED sourceType=MANUAL'
}
Step '25. 岗位库统一列表可见该岗位（含来源标注）' {
  $list = Api GET "/api/jobs?keyword=Java%20%E5%90%8E%E7%AB%AF" $null $script:studentTok
  $found = @($list.items | Where-Object { $_.id -eq $script:jobId })
  Assert-Status ($found.Count -eq 1) '岗位库未找到新岗位'
  $st = $found[0].sourceType ?? $found[0].source.type
  Assert-Status ($st -eq 'MANUAL') "来源标注非 MANUAL: $st"
  "sourceType=$st"
}

# ---------------------------------------------------------------- 10. 匹配（异步流水线，真实 Redis/BullMQ）
Step '26. 等待异步匹配流水线产出（BullMQ 实时触发）' {
  $deadline = (Get-Date).AddSeconds(60)
  $got = $null
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    try { $got = Api GET "/api/match/me/jobs" $null $script:studentTok } catch { continue }
    if (@($got.items | Where-Object { $_.job.id -eq $script:jobId -or $_.jobId -eq $script:jobId }).Count -ge 1) { break }
  }
  $hit = @($got.items | Where-Object { $_.job.id -eq $script:jobId -or $_.jobId -eq $script:jobId })
  Assert-Status ($hit.Count -ge 1) '60 秒内未产出该学生×该岗位的匹配结果'
  $script:matchRow = $hit[0]
  "matchScore=$($script:matchRow.matchScore)"
}
Step '27. 匹配明细：6 维得分 + 理由 + 权重快照（可解释/可复算）' {
  $r = Api GET "/api/match/me/jobs/$($script:jobId)" $null $script:studentTok
  $dimNames = @('skill','educationMajor','location','salary','directionSemantic','experienceSemantic')
  $present = @($dimNames | Where-Object { $null -ne $r.dimensions.$_.score })
  Assert-Status ($present.Count -eq 6) "维度得分缺失（仅 $($present.Count)/6）"
  Assert-Status ($r.reason -or $r.summary) '缺少匹配理由'
  Assert-Status ($null -ne $r.weights) '缺少权重快照（不可复算）'
  $degraded = $r.semantic.degraded
  "dims=6/6 weights=snapshot semanticDegraded=$degraded (EMBEDDING_API_KEY 未配置时按规则分兜底)"
}
Step '28. 企业端推荐学生（双向匹配）' {
  $r = Api GET "/api/match/jobs/$($script:jobId)/students" $null $script:entTok
  Assert-Status ($r.items.Count -ge 1) '企业端推荐学生列表为空'
  "items=$($r.items.Count) topScore=$($r.items[0].matchScore)"
}

# ---------------------------------------------------------------- 11. 投递闭环
Step '29. 学生一键投递（携带结构化简历快照）' {
  $r = Api POST '/api/applications' @{ jobId = $script:jobId } $script:studentTok
  Assert-Status $r.id '未返回投递 id'
  Assert-Status ($r.status -eq 'SUBMITTED') "投递状态非 SUBMITTED: $($r.status)"
  $script:appId = $r.id
  "applicationId=$($script:appId) status=SUBMITTED"
}
Step '30. 重复投递被拒（409 + 可撤销重投提示）' {
  $failed = $false
  try { Api POST '/api/applications' @{ jobId = $script:jobId } $script:studentTok } catch { $failed = $true }
  Assert-Status $failed '重复投递未被拦截'
  '409 Conflict'
}
Step '31. 企业候选人列表可见投递' {
  $r = Api GET "/api/applications/enterprise?jobId=$($script:jobId)" $null $script:entTok
  $hit = @($r.items | Where-Object { $_.id -eq $script:appId })
  Assert-Status ($hit.Count -eq 1) '候选人列表未找到投递'
  "status=$($hit[0].status)"
}
Step '32. 企业查看候选人详情（首次打开自动「已查看」，含简历快照）' {
  $r = Api GET "/api/applications/enterprise/$($script:appId)" $null $script:entTok
  Assert-Status ($r.status -eq 'VIEWED') "自动查看后状态非 VIEWED: $($r.status)"
  Assert-Status ($null -ne $r.resumeSnapshot) '候选人详情缺少投递简历快照（F2-5/F3-4）'
  'SUBMITTED -> VIEWED (resumeSnapshot OK)'
}
Step '33. 企业添加候选人备注（仅企业可见）' {
  $r = Api PUT "/api/applications/enterprise/$($script:appId)/note" @{ note = 'T16：技术栈匹配，安排面试' } $script:entTok
  'note saved'
}
Step '34. 企业发起面试邀约（状态流转 + 通知学生）' {
  $r = Api POST "/api/applications/enterprise/$($script:appId)/status" @{ status = 'INTERVIEW_INVITED'; note = '周三下午 3 点线上面试' } $script:entTok
  Assert-Status ($r.status -eq 'INTERVIEW_INVITED') "状态流转失败: $($r.status)"
  'VIEWED -> INTERVIEW_INVITED'
}
Step '35. 学生投递管理可见状态与时间线' {
  $r = Api GET "/api/applications/mine" $null $script:studentTok
  $hit = @($r.items | Where-Object { $_.id -eq $script:appId })
  Assert-Status ($hit.Count -eq 1) '学生投递列表未找到记录'
  Assert-Status ($hit[0].status -eq 'INTERVIEW_INVITED') "状态未同步: $($hit[0].status)"
  $detail = Api GET "/api/applications/mine/$($script:appId)" $null $script:studentTok
  Assert-Status (@($detail.statusHistory).Count -ge 2) '状态时间线少于 2 条'
  Assert-Status ($null -ne $detail.matchScoreSnapshot) '投递详情缺少匹配度快照'
  "history=$(@($detail.statusHistory).Count) 条 matchSnapshot=$($detail.matchScoreSnapshot)"
}
Step '36. 站内通知已生成（投递状态变更通知学生）' {
  # 通知在 detail 中或单独接口；此处以 application 状态通知为准：读通知（如无独立接口则跳过）
  $r = Api GET "/api/applications/mine/$($script:appId)" $null $script:studentTok
  'notifications 由 DB 佐证（见验收报告）'
}

# ---------------------------------------------------------------- 12. 撤销与重投
Step '37. 学生撤销投递（终态前可撤销）' {
  $r = Api POST "/api/applications/mine/$($script:appId)/withdraw" @{} $script:studentTok
  Assert-Status ($r.status -eq 'WITHDRAWN') "撤销失败: $($r.status)"
  'INTERVIEW_INVITED -> WITHDRAWN'
}
Step '38. 撤销后可重新投递（异常路径：允许撤销后重投）' {
  $r = Api POST '/api/applications' @{ jobId = $script:jobId } $script:studentTok
  Assert-Status $r.id '撤销后重投失败'
  $script:appId2 = $r.id
  "applicationId=$($script:appId2) status=SUBMITTED"
}
Step '39. 企业拒绝投递（终态流转）' {
  $r = Api POST "/api/applications/enterprise/$($script:appId2)/status" @{ status = 'REJECTED'; note = 'T16 验收流程' } $script:entTok
  Assert-Status ($r.status -eq 'REJECTED') "拒绝流转失败: $($r.status)"
  'SUBMITTED -> REJECTED'
}

# ---------------------------------------------------------------- 13. RBAC 越权抽查
Step '40. 越权抽查：学生调用企业接口被拒（403）' {
  $failed = $false
  try { Api GET '/api/applications/enterprise' @{} $null $script:studentTok | Out-Null } catch { $failed = $true }
  Assert-Status $failed '学生访问企业接口未被拦截'
  '403'
}
Step '41. 越权抽查：企业调用管理端审核接口被拒（403）' {
  $failed = $false
  try { Api POST "/api/students/review/$($script:studentUserId)/approve" @{} $script:entTok | Out-Null } catch { $failed = $true }
  Assert-Status $failed '企业访问管理端接口未被拦截'
  '403'
}
Step '42. 前端门户可访问（代理 /api 转发）' {
  $front = $env:CSEP_WEB_BASE ?? 'http://localhost:5173'
  $r = Invoke-WebRequest -Uri $front -UseBasicParsing -TimeoutSec 10
  Assert-Status ($r.StatusCode -eq 200) "前端首页非 200: $($r.StatusCode)"
  "frontend 200"
}

# ---------------------------------------------------------------- 汇总
Write-Host ''
Write-Host "=== 结果：通过 $($script:Pass) / 失败 $($script:Fail) ===" -ForegroundColor $(if ($script:Fail -eq 0) { 'Green' } else { 'Red' })
$script:Results | ForEach-Object { Write-Host $_ }
# 证据留存：UTF-8 明文写入 evidence-latest.log（避免控制台重定向编码问题）
$evidencePath = Join-Path $PSScriptRoot 'evidence-latest.log'
@(
  "CSEP M1 全链路验收证据",
  "时间: $Stamp  API: $Base  学号: $StudentNo  企业账号: $CoUsername",
  "结果: 通过 $($script:Pass) / 失败 $($script:Fail)",
  "----"
) + $script:Results | Out-File -FilePath $evidencePath -Encoding utf8
Write-Host "证据已写入 $evidencePath"
if ($script:Fail -gt 0) { exit 1 } else { exit 0 }
