# agent-survey

- [English](README.md)
- 基于 `pi-ai` 的问卷与流程运行器。
- 支持分支、循环、模板、用户输入、校验、重试和完整运行记录。

## 环境要求

- Node.js 20 或更高版本。
- 在 `.env` 或环境变量中配置 `ANTHROPIC_API_KEY`。
- 在 `~/.pi/agent/models.json` 中配置 Anthropic 兼容的 `baseUrl`。

## 安装

- `pnpm install`

## 运行

- `npm start -- flows/survey`
- `npm start -- flows/adaptive-planner`
- `npm start -- flows/configurable-survey --var topic=狗`
- `npm start -- flows/configurable-survey --config /mounted/inputs.json`

## 用户输入变量

- 在 `flow.inputs` 中声明可配置输入。
- 按需配置 `default`、`required` 和 `description`。
- 使用 `--config` 挂载 JSON 配置文件。
- 使用可重复的 `--var key=value` 覆盖单个变量。
- 优先级：默认值、`--config`、`--var`。
- 未声明的输入变量会直接报错。

## 流程能力

- `validateRegex` 执行正则回答校验。
- `validateFn` 执行同步或异步 JavaScript 回答校验。
- `jumpRegexRouter` 按顺序执行正则路由。
- `jumpFn` 执行同步或异步 JavaScript 路由。
- `saveAs` 保存单值变量。
- `appendAs` 累积数组变量。
- 支持 `{{variable}}`、`{{answers.stepId}}`、`{{answerHistory.stepId}}` 和 `{{visits.stepId}}` 模板。
- 支持动态问题、正则校验规则、重试提示和路由目标。
- 使用 `max_steps` 防止无限循环。

## 运行记录

- `runs/<flow>-<timestamp>-<pid>.jsonl` 用于程序处理。
- `runs/<flow>-<timestamp>-<pid>.md` 用于阅读。
- Markdown 包含提问、回答、模型思考、Token、重试、路由、变量、错误和最终状态。
- JSONL 包含完整 pi 响应和上下文快照。

## 示例流程

- `flows/survey` 演示正则路由和函数路由。
- `flows/adaptive-planner` 演示正则/函数校验、循环、答案累积、综合生成和退回修订。
- `flows/configurable-survey` 演示默认输入和外部输入。

## 格式参考

- [Flow 格式](FLOW_FORMAT.md)

## 测试

- `npm test`
