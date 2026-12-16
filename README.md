# LawMate · 法研

[![License: MIT](https://img.shields.io/badge/License-MIT-7b2427.svg)](./LICENSE)
[![React 18](https://img.shields.io/badge/React-18-149eca.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg)](https://www.typescriptlang.org/)
[![Capacitor 8](https://img.shields.io/badge/Capacitor-8-119eff.svg)](https://capacitorjs.com/)
[![Local-First](https://img.shields.io/badge/Storage-IndexedDB%20Local--First-2e5c34.svg)](#数据主权与隐私)

**面向法学学生与法考备考者的本地优先（Local-First）法学学习系统。**  
离线可用、数据完全留在本机、可追溯至条文与来源，覆盖 Web / PWA、Android APK 与 iOS（GitHub Actions IPA 构建）。

---

## 核心特性

### 1. 专为法学阅读与移动端打磨的刷题体验
- **100dvh 三段式视口锁定**：顶部 48px 固定状态栏（题号、细进度条、`Aa` 字号密度、人物标色开关、胶囊「交卷」）+ 中间独立滚动题卡 + 贴底单手操作栏（答题卡、不确定标记、单选即选即交、确认提交/下一题原地平滑切换）。
- **跟手物理滑动切题与触觉反馈**：支持左右拖拽跟手位移与微倾角动画、越过阈值震动提醒、首/末题 0.3 倍阻尼回弹与顶部轻量 Toast；答对徽章弹跳变对勾、连续答对 ≥ 3 题浮现「N 连斩」徽章、答错选项微抖动与双震反馈、交卷播放红色「已交卷」法务印章落定动画。
- **法学题干智能结构化阅读**：
  - 自动剥离末尾设问句并高亮强调；超 140 字无换行长案情自动语义分段。
  - 「人物标色」一键为案情中的**甲、乙、丙、丁**渲染区分色轻量胶囊底纹。
  - 选项最右侧支持「排除法划掉」，支持标记「不确定（蒙题）」——即使蒙对也会强制归入错题重刷池并生成记忆卡。
  - 提交后解析区折叠为「核心考点」「法条依据」「逐项解析」三 Tab，支持 `Aa` 三档阅读密度持久化；桌面端亦支持 `A-F` / `1-6`、`Enter/Space`、`←/→`、`S` 查法条、`X` 标疑全键盘流。

### 2. 本地题库分库管理与精准刷题范围
- **IndexedDB v4 分库存储**：支持 JSON / Markdown 题库导入，自动记录题库名称、科目、导入时间与已刷进度，兼容旧版存量题库无缝迁移。
- **灵活管理**：支持单库重命名、级联删除（删除时可选择同步清理或解绑保留关联 SM-2 记忆卡），内置多科种子题库亦支持一键移除与按需恢复。
- **多维刷题范围筛选**：支持锁定「最近导入题库」、按需多选指定题库、全部本地题库，并可叠加「仅练未刷新题」过滤。

### 3. 「错题重刷」×「原子化 SM-2 记忆卡」双轨复习
- **错题重刷独立模式**：自动乱序打乱客观题选项顺序（同步映射正确索引，防止机械背选项字母）；默认连续答对 2 次自动标记为「已攻克」移出活跃错题池，支持手动重置。
- **原子化 SM-2 间隔重复记忆卡**：遵循最小信息原则，将错题抽象为「正面设问（`frontTitle`）+ 背面规范要件（`backRule`）+ 踩坑提示（`pitfallNote`）」，卡片背面可一键弹出「查看关联原题」抽屉回溯完整语境。
- **零前端密钥 AI 提炼闭环**：内置法学教研提炼 Prompt，一键复制给任意外部大模型后粘贴返回 JSON 即可直接入库，完全不内置或上传任何 API Key。

### 4. 考场法典速查与主观题三段论自评
- **点击法条直查**：题干、解析与法条依据中识别到的《法典》条文引用可直接点击，在当前页侧边/底部抽屉内秒查本地法典条文原文，不打断刷题心流。
- **法典与案例一键转记忆卡**：浏览法条或案例时一键生成 SM-2 记忆卡。
- **主观题与法条背诵**：支持长案情材料折叠对照区、逐点三段论采分点自评、学说争议口径改判留痕，以及将未满分段落一键拆卡。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 前端框架 | React 18 + TypeScript 5.8 + React Router 7 |
| 构建与样式 | Vite 6（分包 + 路由懒加载）+ Tailwind CSS 4 + `vite-plugin-pwa` |
| 本地存储与校验 | Dexie 4（IndexedDB）+ Zod（所有实体与导入数据运行期校验） |
| 移动端原生壳 | Capacitor 8（Android APK / iOS IPA） |
| 测试体系 | Vitest + Testing Library + `fake-indexeddb`（34 组测试 / 250 用例） |

---

## 目录结构

```text
LawMate/
├── src/
│   ├── schemas/       # Zod 实体定义与题库 JSON 规范（单一真相源）
│   ├── db/            # Dexie 数据库实例、版本迁移（v1–v4）与仓储层
│   ├── domain/        # 纯领域逻辑（法考口径判分、SM-2 调度、抽题、题干结构化、滑动物理、触觉封装）
│   ├── importers/     # JSON / Markdown 题库导入与预检
│   ├── useCases/      # 刷题、错题、记忆复习、主观题拆卡与数据备份用例
│   ├── pages/         # 今日研习、法典、刷题、复习、数据管理等路由页面
│   ├── components/    # 通用 UI 套件、题库管理、法典抽屉、解析三 Tab、交卷印章等
│   └── styles/        # 暖纸白 / 深墨夜双主题设计令牌与交互动效
├── shared/            # 共享科目、题型与默认配置常量
├── seed/              # 内置多科法学题库与法条种子包（含 manifest 索引）
├── tests/             # 单元测试与 IndexedDB / 页面集成测试
├── android/           # Capacitor Android 工程
├── ios/               # Capacitor iOS 工程
├── .github/workflows/ # GitHub Actions 自动化构建（含 iOS 无签名 IPA 工作流）
└── docs/              # PRD、架构设计、数据字典、评分规则、APK 构建指南与 ADR
```

---

## 快速开始

### 环境要求
- **Node.js** `>= 20`（推荐 22 LTS）与 **npm** `>= 10`
- 如需本地构建 Android APK：需 **JDK 21** 与 **Android SDK**（`platforms;android-36`、`build-tools;36.0.0`）

### 1. Web / PWA 本地运行

```bash
git clone https://github.com/Hasmter123/LawMate.git
cd LawMate
npm install
npm run dev       # 本地开发服务器 http://localhost:5173
```

### 2. 全量验证（提交前必跑）

```bash
npm run check     # 依次执行 eslint(--max-warnings=0) + tsc --noEmit + vitest run + vite build
```

### 3. 构建 Android APK

```bash
npm run build
npx cap sync android
cd android
./gradlew assembleDebug    # Windows PowerShell 使用 .\gradlew.bat assembleDebug
```

产物位于 `android/app/build/outputs/apk/debug/app-debug.apk`。详细配置与签名说明见 [docs/10-APK构建.md](./docs/10-APK构建.md)。

### 4. 构建 iOS IPA（GitHub Actions）

仓库已内置 [`.github/workflows/build-ios.yml`](./.github/workflows/build-ios.yml)：在 GitHub 仓库的 **Actions** 页手动触发 `workflow_dispatch`，或推送 `v*` 版本标签（如 `git tag v0.1.0 && git push origin v0.1.0`），即可在 macOS runner 上自动构建无签名 `.ipa` 供自签安装。

---

## 数据主权与隐私

- **完全离线运行**：所有题库、作答历史、错题池与 SM-2 复习进度全部保存在浏览器/App 本地的 IndexedDB 中，不向任何第三方服务器上传个人学习数据。
- **随时可迁移**：支持在「设置 → 数据与备份」中一键导出与恢复完整本地 JSON 备份。
- **零密钥入库**：前端代码不内置任何 AI 服务商密钥。

---

## 法律学习与内容免责声明

1. 本项目定位为个人法学学习辅助工具，**不构成任何形式的法律意见或执业建议**。
2. `seed/` 目录下附带的模拟题、课程整理题库及 AI 起草案例均在元数据中明确标注来源类型（如 `ai_generated`）及「需核对」提示；法律法规及司法解释处于持续修订中，具体条文效力与考试口径请以全国人大、最高人民法院、最高人民检察院及司法部发布的现行官方文本为准。
3. 本项目按 MIT 协议开源，欢迎基于自有合法题库导入使用，请勿利用本工具传播侵权或受版权限制的商业出版物内容。

---

## 延伸文档

- [产品需求与边界（docs/01-PRD.md）](./docs/01-PRD.md)
- [系统架构说明（docs/02-架构.md）](./docs/02-架构.md)
- [数据字典与索引（docs/03-数据字典.md）](./docs/03-数据字典.md)
- [法考判分规则契约（docs/04-评分规则.md）](./docs/04-评分规则.md)
- [Android APK 构建指南（docs/10-APK构建.md）](./docs/10-APK构建.md)
- [架构决策记录（docs/adr/）](./docs/adr/)

---

## License

本项目基于 [MIT License](./LICENSE) 开源。
