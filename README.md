# LawMate

个人法学学习系统。本地优先、可追溯、不依赖在线服务存活。

- 目标平台：Windows 浏览器、Android 浏览器 / PWA（APK 阶段 4 评估）
- 首期科目：刑法、民法、刑事诉讼法、宪法、行政法、法理学、中国法制史
- 当前状态：**阶段 1 完成**（基础刷题系统可用：导入 → 审核 → 练习/考试 → 成绩单 → 错题入库）。
  知识点、错题界面、记忆复习属于阶段 2，页面仍是占位。

## 快速开始

```bash
npm install        # 只装项目本地依赖，不要用 -g
npm run dev        # http://localhost:5173
npm run check      # lint + typecheck + test + build（阶段验收用这一条）
```

Node 使用 Hermes 内置的 v22.23.2；npm 10.9.8。

## 目录

```
src/
  schemas/       zod 实体与题库 JSON 规范（唯一真相）
  db/            Dexie 实例、索引声明、迁移表、repos
  domain/        （阶段 1 起）纯逻辑：判分、调度、抽题
  pages/         路由页面
  components/    布局、占位、图标
shared/          前后端共用常量（科目、默认设置、标签）
tests/           单测与 fake-indexeddb 集成测试
docs/            PRD、架构、数据字典、评分规则、ADR
```

## 重要约定

1. **不造假数据**：题库页在没有真实导入前保持为空，占位页明确标注"尚未实现"。
2. **写库只走 `writeAtomically()`**：跨表写入必须原子，失败整体回滚。
3. **统计以 `attempts.verdict` 为准**，冗余计数只用于排序。
4. **时间用 epoch 毫秒**；布尔字段不能建索引（见 `docs/adr/0008`）。
5. **AI Key 永不进前端**；阶段 3 走 Cloudflare Worker。

## 文档

- `docs/01-PRD.md` 产品需求与 MVP 边界
- `docs/02-架构.md` 技术栈、分层、与规划的差异
- `docs/03-数据字典.md` 表、索引、关联关系
- `docs/04-评分规则.md` 判分契约与边界用例
- `docs/adr/` 技术决策记录（含被否决的选项）
