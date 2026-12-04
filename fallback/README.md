# Cloudflare Workers 独立补触发

以 UTC 调度。每小时第 03、33 分检查前 20 分钟应该完成的采样。Cloudflare 延迟触发时，仍按对应的 03 或 33 分计算目标时段。Pages 已发布该时段的 ok 或 partial 数据，或已进入更晚的时段时，跳过。Worker 在下一次主采样开始时停止补触发旧时段。

Pages 读取失败会短暂重试。两次均失败且时段仍有效时，记录读取失败并提交补触发。每次执行最多发送一次 GitHub POST。GitHub 工作流在串行队列内跳过已完成的时段。未发布的当前快照在 90 分钟内可以重放，过期时段不会重新采样。

## 激活

需要有权限部署 Worker 和设置 Secret 的 Cloudflare 账号。API 凭证至少需要目标账号的 Workers Scripts 写权限。GitHub 使用仅限 Hans576/shiji-skill-scout-pages 的 fine-grained token，授予仓库 Actions 读写权限。如果仓库所有者要求审批，先完成 token 审批。确认 main 上的 publish.yml 声明了 workflow_dispatch.inputs.external_slot，再在本目录执行：

```sh
npx wrangler login
npx wrangler deploy
npx wrangler secret put GITHUB_DISPATCH_TOKEN
```

输入 token 后将其留在 Worker Secret 中。Cron 配置更新最多需要 15 分钟分发。激活后在 Cloudflare 的 Worker 执行记录和 GitHub Actions 对照检查同一槽位。

[Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [GitHub 工作流触发 API](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
