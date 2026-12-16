# 推荐码点击统计 Worker

这是一个可选的 Cloudflare Worker，用来统计个人简介页里两个按钮的点击：

- 「复制推荐码」→ `copy`
- 「注册按钮」→ `enlist`

前台只向 `POST /api/track` 静默上报事件；后台页面在 `GET /stats`，需要口令才能看到数据。数据存在一个 SQLite-backed Durable Object 里，不使用第三方统计服务。

## 指标口径

- **点击次数**：每次点击 +1，同一人重复点击也会累加。
- **独立访客**：按浏览器本地的匿名随机 ID 去重；清理浏览器数据后会成为新访客。
- 不记录 IP、账号、姓名等个人信息。
- 每个按钮最多记录 1000 个匿名访客 ID 用于去重，点击次数不受这个上限影响。

## 部署

需要：

- Cloudflare 账号
- `lapernum.site` 这个 zone 在同一个 Cloudflare 账号下
- Node.js 18+（Wrangler 最新版要求 Node 22.19+；如果本机是 Node 18/20，用下面的 `wrangler@3.114.0` 命令）

在项目根目录执行（Node 18/20）：

```bash
cd worker
npx wrangler@3.114.0 login
npx wrangler@3.114.0 deploy
npx wrangler@3.114.0 secret put STATS_TOKEN --config wrangler.toml
```

如果本机是 Node 22.19+，把上面的 `wrangler@3.114.0` 换成 `wrangler` 即可。

> 先 `deploy` 是为了让 Worker 和 Durable Object 创建出来；随后 `secret put` 会重新上版本并写入口令。口令请用长随机字符串，例如 `openssl rand -hex 32`。

打开：

```text
https://lapernum.site/stats
```

输入刚才设置的 `STATS_TOKEN` 即可看到两个按钮的点击次数和独立访客数。

`wrangler.toml` 里已经配置好两条路由：

```text
lapernum.site/api/*
lapernum.site/stats
```

它们只接管统计接口和后台页面，其余路径仍然由 GitHub Pages 提供。如果部署时 Cloudflare 提示找不到 zone 或路由，可以清空 `routes` 后手动在 Cloudflare 控制台给 Worker 添加这两条路由。

## 验证

设置好口令后可以在命令行检查：

```bash
curl -X POST https://lapernum.site/api/track \
  -H "Content-Type: application/json" \
  -d '{"event":"copy","visitor":"test-visitor-12345678"}'

curl -H "Authorization: Bearer YOUR_STATS_TOKEN" \
  https://lapernum.site/api/stats
```

注意这两条 curl 会真的增加计数；正式站上测试后如果需要清空，可以调用需要口令的重置接口：

```bash
curl -X POST -H "Authorization: Bearer YOUR_STATS_TOKEN" \
  https://lapernum.site/api/reset
```

重置后点击次数和独立访客都会回到 0。

## 本地开发

在 `worker/` 下新建 `.dev.vars`（已 gitignore）：

```text
STATS_TOKEN=local-test-token
```

然后：

```bash
npx wrangler dev --config wrangler.toml
```

Worker 上的 `GET /stats` 页面本身不含任何数字；所有数字都要通过口令请求 `/api/stats` 才会返回。

## 数据存储

- Durable Object 类：`Counter`
- 实例名：`main`
- 存储键：`state`

当前没有后台「清空统计」按钮。需要清零时，可以删除对应 Durable Object 的存储，或在 Worker 里加一个带口令的重置接口。

## 参考

- [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
- [Workers routes](https://developers.cloudflare.com/workers/configuration/routing/routes/)
- [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
