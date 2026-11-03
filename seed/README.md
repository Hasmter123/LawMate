# seed/ —— 真实题库种子

规则（见 `docs/adr/0009-question-provenance.md`）：

1. 一题一来源，`sourceIds` 不得为空；来源要有可核对的公开链接或教材页码。
2. 抓不到可靠来源的题不收录。宁可 30 题，不要 300 道编的。
3. 答案有学理争议的题标 `disputed: true`，并在 `disputedNote` 写清分歧点。
4. 文件格式遵循 `src/schemas/questionBank.ts`（`specVersion: 1`）。
5. 导入后先停留在 `reviewStatus=draft`，由本人逐题核对后才置 `reviewed`。

阶段 1 交付目标：≥50 道覆盖刑法/民法/刑诉/宪法的客观题。
