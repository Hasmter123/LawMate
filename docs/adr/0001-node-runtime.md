# ADR 0001 · Node 运行时

- 状态：已采纳（2026-11-03）
- 决策：使用 Hermes 内置 Node 22.23.2 + npm 10.9.8 开发，依赖只装项目本地，**不做任何 `npm i -g`**。

## 背景

本机没有独立安装的 Node，Hermes 自带一份（`%LOCALAPPDATA%\hermes\node`），且 `npm config get prefix` 指向 Hermes 目录。若装全局包，会直接污染 Hermes 的运行环境。

## 选项

| 选项 | 利 | 弊 |
|---|---|---|
| A 沿用 Hermes Node | 零安装；版本满足 Vite/React 要求 | 全局安装会污染 Hermes；版本受 Hermes 升级影响 |
| B winget 装独立 Node 22 LTS | 环境隔离干净 | 多一套运行时，PATH 冲突需要处理 |

## 结论

选 A，并用 `.npmrc` 纪律约束：只用 `npm install`（项目本地），脚本通过 `npm run` 调用，杜绝 `npx -g`/`npm i -g`。

## 影响

- 升级 Hermes 时需回归一次 `npm run check`。
- 若将来需要固定 Node 版本，用 `volta`/`fnm` 而非全局 npm 包。
