# ADR 0003 · AI 代理托管方式

- 状态：**已废除（2026-11-25，由 ADR-0011 取代：不提供 AI 助教）**，保留供追溯
- 决策：Cloudflare Worker 作为唯一 AI 出口；DeepSeek Key 存 Worker Secret。

## 背景

硬约束：API Key 不得出现在浏览器前端。任何"把 Key 写进 `.env` 再由 Vite 注入"的方案都会被打进 bundle，等同于公开。

## 选项

| 选项 | 利 | 弊 |
|---|---|---|
| A 本地 Fastify 代理 | 零成本、审计全在本地 | 手机需同网段；电脑关机即不可用 |
| B Cloudflare Worker | 手机随时可用；免费额度够；无需运维 | Key 存在第三方平台；需 CF 账号 |
| C 前端直连 | 最简单 | 直接违反需求，否决 |

## 结论

选 B。前端只持有 Worker 域名；Worker 负责请求体校验、限流、超时重试、结构校验与审计字段返回。

## 影响

- 阶段 3 需要：CF 账号 + `wrangler` 部署；可选自有域名（否则用 `*.workers.dev`）。
- Worker 侧同样用 zod 校验，避免前端被绕过时污染数据。
- 每次调用记录 `aiJobs`（模型、token、状态），用于控成本。
