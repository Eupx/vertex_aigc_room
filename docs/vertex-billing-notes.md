# Vertex AI 与计费核查

## 已落地到项目里的结论

- 图片和视频生成都统一封装成 `ModelGateway` 思路，由后端用统一任务格式提交。
- 一期内置模型选项：
  - `nanobanana2`
  - `imagen4`
  - `veo31-fast`
  - `veo31`
- `nanobanana2` 在代码里按“可映射的图片模型别名”处理，默认映射到 `gemini-2.5-flash-image`。如果你的 Vertex 项目里使用的是别的正式模型 ID，可以只改模型映射，不改前端交互。
- 图片/视频任务都进入统一队列，视频明确异步执行。

## 参考的 Google 官方规则

- Vertex 图像生成与编辑总览：
  - `Imagen` 可通过 `publishers/google/models/{model}:predict` 调用。
  - 本地开发推荐 `ADC`，即 `gcloud auth application-default login`。
- Veo 视频生成：
  - 走 `predict` 风格模型调用。
  - 发布方模型路径格式是 `projects/{project}/locations/{location}/publishers/google/models/{model}`。
- 配额：
  - Vertex 存在项目级、区域级、模型级 quota。
  - 429 更可能是临时争用或当前额度不足，不应直接按“固定分钟限额”理解。
- 账单：
  - Cloud Billing / Budget API 更适合读预算与花费。
  - Google 赠金“剩余值”通常不是一个稳定、直接的 API 字段。

## 文件大小策略

- 结合官方文档，一期采用：
  - 小文件优先本地保存。
  - 图片类直传/内联输入超过 `7MB` 时，优先转成 GCS URI。
  - 对 Gemini 图像相关能力，控制台直传常见单文件上限是 `7MB`，Cloud Storage 路径通常可放宽到 `30MB`。
- 因此项目代码把存储设计成：
  - 默认落本地挂载目录。
  - 需要时再同步到 GCS。

## 费用估算策略

- 图片：
  - `imagen4` 先按每张图近似估算。
  - `nanobanana2` 先按 token 型图片模型做近似估算。
- 视频：
  - `veo31-fast` 近似按秒计费。
  - `veo31` 区分是否带音频。
- 界面明确区分：
  - 应用侧预估值
  - 账单侧可观测值

## 赠金与预算展示

- 当前实现：
  - `GET /api/usage/today` 汇总应用内估算花费。
  - `GET /api/billing/summary` 返回预算配置状态与说明。
- 推荐后续增强：
  - 接 Cloud Billing Budget API 拉预算已用金额。
  - 如你启用了 Billing Export，再接 BigQuery 读接近实际结算的数据。
  - 把“赠金剩余”展示成“预算剩余 + 说明”，避免误导为绝对精确余额。
