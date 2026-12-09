# 拾技公开体验版

本站由 GitHub Pages 发布，GitHub Actions 定时采样 GitHub 仓库。

## 采集与发布

- 每小时第 13、43 分主采样，第 28、58 分补跑。补跑先检查公开快照，已发布则跳过。未发布的快照仍是最新版本时，可在原时段开始后的 90 分钟内重发。新采样须在原 30 分钟时段内启动。
- 采集保存待查路径和失败队列，后续继续处理。页面保留最近一次结果，距上次采样达到 90 分钟时显示延迟。
- 采集后将数据发布到 Pages，再从公开地址读回，按快照 ID 确认发布。发布前核对产物仍对应 main 最新提交。代码推送直接用已有快照发布页面，采集由定时或手动触发。

## 榜单与收录

- 「发现 Skill」包含目录、近期涨星和 GitHub 高星。涨星榜优先按实际采样窗口内的每小时净增排序，较长窗口的观测另标日期。高星榜按仓库累计 Star 排序，同一仓库展示一个代表 Skill。
- 每个仓库展示一个代表 Skill。候选链接指向固定提交中的 `SKILL.md`，并核对用途和许可证。卡片展示有依据的用途标签，详情提供使用条件、依赖和示例。PPT Master 的详情提供单页 SVG 和导出的 PPTX。
- 搜索支持按行业和用途筛选，选择用途后可按任务细分。手动查找 GitHub 的结果在「手动发现记录」中标为候选。
- 「我的 Skill 库」可导出 JSON 备份并在另一设备导入。恢复完整备份会替换当前收藏、上传、分组、备注和工作流。导入分享文件会新增对应的分组或工作流。个人库数据保存在当前浏览器。

## 批量补卡片文案

运行 `node scripts/enrich-card-copy.mjs --report --json` 可列出目录中尚无完整文案的条目和来源。核对用途和可交付物后，将条目写成包含 `id`、`title`、`input`、`output`、`prompt` 的 JSON 数组。可填 `inputTags`、`outputTags` 和 `role` 明确工作流衔接，再通过 `node scripts/enrich-card-copy.mjs --import copy.json` 写入卡片数据。标题 8–12 字，输入与产出各最多 15 字。口令只写可复制的具体任务。只确认了用途、暂时没有可展示口令时，将 `prompt` 设为 `null`。

导入默认保留已补的条目。需要替换时加 `--replace`。运行 `node scripts/enrich-card-copy.mjs --check` 可检查整批文案格式。运行 `node scripts/enrich-card-copy.mjs --infer` 可导出目录里每个 Skill 的输入、产出、类型和角色推断，供下一轮补文案使用。带「以原文为准」的内容来自分类推断，审核会提示核对。

## 48 小时验收

连续 96 个已关闭的 30 分钟时段均须有新采样，并在各自时段开始后的 90 分钟内从 Pages 读回对应快照。验收 GitHub 定时采集时，每个时段须由 GitHub 主采或补跑覆盖。部分成功的时段计入发布覆盖，并单列数量。结合 Actions 和页面采样时间核对主采、GitHub 补跑、独立补采及缺口，再检查失败队列恢复记录。窗口内没有发生失败时，单独记录故障回归结果。

GitHub 主采样及补跑持续出现缺口时，可启用独立的 Cloudflare Worker。它在每小时第 03、33 分检查当期时段，缺少结果时触发 GitHub Actions。GitHub 需在时段结束前开始新采样，晚到的任务只尝试补发已保存的该时段快照。启用前须发布支持 `external_slot` 的工作流，具备部署 Worker 和设置 Secret 的权限，并准备仅限本仓库且有 Actions 读写权限的 GitHub token。部署步骤见 [独立补采说明](fallback/README.md)。

[公开 Actions 运行记录](https://github.com/Hans576/shiji-skill-scout-pages/actions/workflows/publish.yml) · [GitHub 定时任务说明](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
