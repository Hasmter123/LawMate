# ADR 0008 · 时间与索引约定

- 状态：已采纳
- 决策：时间一律存 epoch 毫秒；需要筛选的状态用字符串枚举，不用 boolean。

## 背景（踩过的坑）

IndexedDB 的合法键类型只有 number / string / Date / 二进制 / 数组。给 boolean 字段建索引不会在编译期报错，而是在**运行时写入失败**（`DataError`），表现为"保存不了、控制台没明显错误"。

## 结论

1. `wrongItems.resolved` → 改为 `status: 'open' | 'mastered' | 'ignored'`。
2. `cards.suspended` → 并入 `state: '... | suspended'`。
3. `attempts.isCorrect` 保留为派生字段但**不建索引**；统计以 `verdict` 字符串为准，另建 `[questionId+createdAt]` 与 `[sessionId]`。
4. 所有时间字段用 epoch 毫秒（number），不用 Date：排序与算术直接可用，导出 JSON 无时区歧义。
5. 日期型业务字段（法条生效/失效日）用 `YYYY-MM-DD` 字符串：它表达的是"日历日"，不是时刻。

## 影响

- 新增表时先问一句：这个字段要建索引吗？要建，就不能是 boolean/undefined。
- 展示层统一用 `formatDateTime`/`formatDayKey` 转换，不在数据层存格式化字符串。
