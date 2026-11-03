# scripts/ —— 维护脚本

计划中的脚本（阶段 1 起逐个落地）：

| 脚本 | 作用 | 阶段 |
|---|---|---|
| `audit.ts` | 数据体检：悬挂外键、空 `answerKeys`、无来源题、重复 `contentHash` | 1 |
| `verify-backup.ts` | 校验备份文件：spec、schemaVersion、各表条数、字段合法性 | 3 |
| `import-bank.ts` | 命令行导入题库（复用前端 importers，避免两套逻辑） | 1 |

原则：脚本与前端共用 `src/schemas` 与 `src/domain`，不复制一份"脚本专用逻辑"，否则两边判定会漂移。
