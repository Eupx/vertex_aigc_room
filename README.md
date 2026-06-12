# AIGC Room

AIGC Room 是一个基于 React Flow 的多模态无限画布工作流应用，面向 Google Vertex AI 的文本、图片、视频生成与编辑场景。

项目把传统右侧表单生成器改造成了真实的节点式工作流：文本、图片、视频节点通过连线建立真实数据依赖，上游结果会作为下游输入参与生成、编辑、扩展和引用。

## 当前版本状态

### v0.1.1 (最新发布)
- **网格图像智能拆分**: 新增支持对 2x2、3x3、4x4 网格生成图像进行切割分离导出。
- **本地图像超分放大**: 引入基础的图像高清增强，支持 Lanczos3 算法的 2x 和 4x 无损放大。
- **一键项目导出**: 新增支持将整个项目及生成素材打包导出为 `.zip`。
- **专属路由分离**: 将 Script 与 Grid 节点分离到专属路由，防止阻塞通用队列。
- **开源安全加固**: 彻底清除了本地开发测试密钥、几十 MB 的测试视频/图片素材，确保仓库绝对纯净。

### 历史版本 (2026-04-23)

截至 2026-04-23，项目已经恢复为多模型、多能力目录状态，并完成了一轮真实 Vertex 回归：
- 文生图：`image4fast` 成功
- 图生图：`imagen-3.0-capability-001` 成功
- 图生视频：`veo3.1lite` 成功
- 首尾帧视频：`veo3.1lite` 成功
- 同节点先失败后成功：节点失败状态已正确清除

测试结果文件：
- `output/test-runtime/vertex-smoke-results.json`

## 架构

```text
AIGC_room/
  apps/
    web/                 Next.js 画布前端
    api/                 Fastify API，负责项目/节点/边/上传/生成入口
    worker/              BullMQ worker，负责 Vertex 执行、落盘、状态回写
  packages/
    shared/              共享 schema、模型目录、别名映射、能力定义
  prisma/                Prisma schema
  scripts/               启动脚本与辅助脚本
  data/                  运行时数据、按项目归档的素材/日志/生成结果
  output/                测试输出与临时调试产物
```

## 核心交互

### 画布与节点
- 三类基础节点：`text`、`image`、`video`
- 节点之间通过真实后端 `edges` 建立依赖，不是纯前端装饰连线
- 右键空白画布创建节点
- 左侧工具栏创建节点
- 本地图片/视频拖进网页后自动上传并生成素材节点
- 从节点输出句柄拖到空白处，可直接新建下游节点并自动连线
- `Delete` 删除节点或连线时，会同步删除真实后端关系
- `Ctrl+Z / Ctrl+Y` 支持撤回和重做

### 生成控制面板
- 双击节点打开悬浮生成控制面板
- 控制面板由主输入框和底部工具栏组成
- 参数面板向上展开，并按模型能力自适应显示
- 右侧“历史与日志”显示本项目累计估算费用：`本项目已使用 $xx.xx`

### 图片预览与原图策略
- 画布上的图片节点会优先使用媒体原图地址渲染，而不是 480px 缩略图
- 点击节点右上角放大时，进入全屏查看的也是原图
- 图生图、图生视频、首尾帧、视频延长等下游生成链路，worker 读取的是媒体原始文件 `localPath`，不会把缩略图当输入素材

### 画布视图
- 进入项目时自动展示整个项目节点
- 自动取景有上限，避免少量节点被放大到铺满屏幕
- `Ctrl/Cmd + 鼠标滚轮` 只缩放画布，不缩放浏览器页面
- 缩放锚点跟随指针位置

## Vertex 模型目录

模型目录定义在：
- `packages/shared/src/index.ts`
- `apps/web/src/lib/models.ts`

### 文本模型
- `gemini-3-flash-preview`

### 图片模型
- `imagen4-fast`
- `imagen4`
- `imagen4-ultra`
- `imagen3`
- `imagen3-001`
- `imagen3-fast`
- `imagen3-capability`（`imagen-3.0-capability-001`）
- `virtual-try-on`
- `nanobanana2`（`gemini-2.5-flash-image`）
- `nanobananapro`（`gemini-3-pro-image-preview`）

### 视频模型
- `veo31-lite`
- `veo31-fast`
- `veo31`
- `veo31-preview`
- `veo31-fast-preview`
- `veo30`
- `veo30-fast`
- `veo20`
- `veo20-exp`
- `veo20-preview`

## 当前已还原的图片能力

### Imagen 4
- `text_to_image`

### Imagen 3 Capability 001
- `image_edit`
- `edit_add`
- `edit_remove`
- `edit_outpaint`
- `edit_product_background`
- `edit_mask_free`

### Virtual Try-On
- `virtual_try_on`
- 需要 2 张输入图片：人物图 + 服装图

### Nano Banana
- `nanobanana2`
  - `text_to_image`
  - `image_edit`
  - `edit_mask_free`
  - 单次固定 1 张
- `nanobananapro`
  - `text_to_image`
  - `image_edit`
  - `edit_mask_free`
  - 单次固定 1 张
  - 默认思考等级：`high`

## 当前已还原的视频能力

### Veo 3.1 Lite
- `text_to_video`
- `image_to_video`
- `video_extension`
- `first_last_frames`

### Veo 3.1 Fast
- `text_to_video`
- `image_to_video`
- `first_last_frames`

### Veo 3.1
- `text_to_video`
- `image_to_video`
- `video_extension`
- `first_last_frames`
- `reference_subject`

### Veo 2 / 3 Preview 系列
项目目录中保留了更重的预览/实验模型通道，并按官方文档恢复了相应能力映射，用于控制台能力适配与后端校验。

## 按模型自适应的参数

控制台不会把所有模型当成同一种“万能生成器”。参数会按官方能力自动过滤。

### 图片参数
- 模型
- 比例
- 分辨率
- 数量
- 思考等级（仅支持的模型显示）
- 特定编辑模式所需的输入图片、遮罩图、人物图、服装图

### 遮罩画笔
- `添加元素 / 移除元素 / 扩图` 三种模式支持画布内遮罩画笔
- 保存后会自动上传遮罩图，并创建或更新 `遮罩图片` 节点
- 白色区域表示允许编辑，黑色区域表示保持不变
- 遮罩会与目标图片编辑节点自动建立连线

### 视频参数
- 模型
- 比例
- 清晰度 / 分辨率
- 时长
- 数量
- 音频开关
- 图像输入 / 视频输入 / 首尾帧 / 主体参考等所需素材

## 运行时数据目录

项目运行时数据已经按项目归档，不再混在根目录。

### 目录规则
- 根目录：`data/projects/`
- 单项目目录：`YYYYMMDD-HHmmss_project(n)`

示例：
- `data/projects/20260423-223716_project(5)/`

### 单项目目录结构
```text
data/projects/20260423-223716_project(5)/
  uploads/        上传素材
  generated/      生成结果
  thumbnails/     缩略图
  logs/           项目级日志
```

### 索引文件
- `data/projects/registry.json`

该索引负责把数据库里的 `projectId` 映射到项目数据目录。

### 日志
- 全局日志：`data/logs/generation.log`
- 项目日志：`data/projects/<project-folder>/logs/generation.log`

## 启动方式

### `start.cmd` 是什么
根目录的 `start.cmd` 不是垃圾文件，它是 Windows 一键启动入口。

内容很简单：
- 切到仓库根目录
- 调用 `scripts/start-one-click.ps1`

### `scripts/start-one-click.ps1` 做什么
它会自动处理本地开发环境需要的关键步骤：
- 检查 `.env`
- 检查 PostgreSQL
- 检查 Redis / Memurai
- 安装依赖（如缺失）
- `prisma generate`
- `prisma db push`
- 启动 web / api / worker

### 常用命令
```bash
npm install
npm run dev
npm run lint
npm run test
npm run build
```

默认地址：
- Web: `http://localhost:3000`
- API: `http://localhost:4100`

## 队列后端

默认情况下，项目使用 `BullMQ + Redis-compatible server` 作为生成任务队列。

### 推荐模式
- `QUEUE_BACKEND=redis`
  - 企业级默认值
  - 强制要求 `REDIS_URL` 指向 `Redis >= 5` 或兼容服务
  - 这是当前推荐配置，也是性能最优路径

### 可选模式
- `QUEUE_BACKEND=auto`
  - 先尝试 BullMQ
  - 如果 Redis 不可用，再退化到数据库轮询队列
  - 适合本地调试，不建议作为正式部署默认值
- `QUEUE_BACKEND=database`
  - 直接使用数据库轮询队列
  - 仅用于临时调试或极简环境

### 本地 Windows 推荐
- 优先使用 `Memurai`
- `scripts/start-one-click.ps1` 现在会：
  - 检查 `localhost:6379`
  - 校验 Redis 兼容版本是否 `>= 5.0.0`
  - 如果发现旧版 Windows Redis 3.x，会优先停掉它并尝试启动 `Memurai`

### 健康检查
- `GET /health`
- 返回中包含当前队列配置与活动后端，便于确认是否真的运行在 BullMQ 通道上

## 关键代码文件

### 前端
- `apps/web/src/components/workspace-shell.tsx`
  - 画布状态、缩放、连线、撤回重做、节点创建、生成 payload 组装
- `apps/web/src/components/nodes/WorkspaceNodeView.tsx`
  - 节点本体、媒体预览、句柄、节点内操作
- `apps/web/src/components/panels/NodeActionPanel.tsx`
  - 悬浮生成控制面板
- `apps/web/src/components/panels/HistorySidebar.tsx`
  - 历史与日志侧栏、项目累计费用展示
- `apps/web/src/lib/models.ts`
  - 前端模型能力和参数映射

### 后端
- `apps/api/src/server.ts`
  - 项目 / 节点 / 边 / 上传 / 生成 / 恢复 / 日志 / 设置
- `apps/api/src/storage.ts`
  - 项目级数据目录与日志目录
- `apps/api/src/costs.ts`
  - 成本估算

### Worker
- `apps/worker/src/worker.ts`
  - Vertex 请求发送、结果轮询、输出下载、资产落盘、节点状态回写
- `apps/worker/src/vertex-utils.ts`
  - Veo / Imagen 输出解析、模式规划、错误提取

### 共享层
- `packages/shared/src/index.ts`
  - 模型目录、别名、schema、能力矩阵
- `prisma/schema.prisma`
  - 数据库结构

## 本轮修复的重点问题
- 修复了 `imagen-3.0-capability-001` 图生图请求体格式错误
- 修复了 Veo 图生视频 `no downloadable video output` 问题
- 修复了同节点先失败、再成功后仍显示失败的问题
- 修复了本地上传图片 MIME 被错误记成 `application/octet-stream` 导致的多模态兼容问题
- 恢复了项目级日志与项目级费用统计

## 开发注意事项
- Windows 上 BullMQ 需要 Redis 5+；推荐 Memurai
- 真机测试依赖有效的 Vertex 权限、项目、区域、GCS bucket
- 根目录不建议长期堆放日志；调试产物应放在 `output/` 或项目级 `data/projects/.../logs/`
- `.env`、`secrets/` 不应提交到公开仓库

## 官方参考
- [Imagen 4](https://cloud.google.com/vertex-ai/generative-ai/docs/models/imagen/4-0-generate)
- [Imagen 编辑 API / Capability 001](https://cloud.google.com/vertex-ai/generative-ai/docs/model-reference/imagen-api-edit)
- [Virtual Try-On API](https://cloud.google.com/vertex-ai/generative-ai/docs/model-reference/virtual-try-on-api)
- [Gemini 2.5 Flash Image](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/2-5-flash-image)
- [Gemini 3 Pro Image](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-pro-image)
- [Veo Video Generation API](https://cloud.google.com/vertex-ai/generative-ai/docs/model-reference/veo-video-generation)
- [Veo First / Last Frames](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/video/generate-videos-from-first-and-last-frames)

## License
当前仓库按内部项目协作维护。
