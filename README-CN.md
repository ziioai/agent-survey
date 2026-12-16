# agent-survey

![agent-survey · 根据上一题的回答，决定下一题问什么](./.github/assets/readme-zh-CN.jpg)

- [English](README.md)
- 一个 TypeScript 优先的问卷引擎。
- 问卷可以使用 TypeScript、JavaScript 或 JSON 定义。
- 核心包不假设模型、provider、CLI、控制台或文件系统。

## 安装

```sh
pnpm add agent-survey
```

Node.js 22.19 或更高版本也可以直接运行仓库中的 TypeScript 源码。

## 核心 API

`Survey` 只描述问卷。调用方把 `Answerer` 和运行策略传给 `runSurvey`：

```ts
import { runSurvey, type Survey } from 'agent-survey';

const survey: Survey = {
  name: '改进建议',
  instructions: '请简洁作答。',
  initialStep: 'question',
  steps: [{
    id: 'question',
    prompt: '我们最应该改善什么？',
    validateFn: answer => answer.length >= 2,
    saveAs: 'suggestion',
  }],
};

const result = await runSurvey(survey, {
  answerer: {
    name: 'my-answerer',
    answer: async request => getAnswer(request.prompt),
  },
  maxSteps: 50,
  maxRetries: 3,
  rememberHistory: true,
});
```

`rememberHistory` 默认为 `true`。设为 `false` 后，Answerer 每次只能看到当前
prompt 和一个空的 context 视图；运行器内部仍保留完整状态，用于校验、路由和结果汇总。

模型选择、provider 凭据、超时、最大步骤数、重试次数、日志和进程行为都不是
Survey 字段。

## 可选适配器

pi-ai 适配器通过独立子路径导入：

```ts
import { createPiAnswerer } from 'agent-survey/pi';

const answerer = createPiAnswerer({
  provider: 'anthropic',
  model: 'deepseek-v4-flash',
  baseUrl: 'https://example.test',
  thinking: true,
});
```

Node transcript 工具也与核心分离：

```ts
import { createTranscriptWriter } from 'agent-survey/node';

const transcript = createTranscriptWriter('./survey.ts');
await runSurvey(survey, {
  answerer,
  onAnswerStream(event) {
    if (event.type === 'thinkingDelta') process.stdout.write(event.delta);
    if (event.type === 'textDelta') process.stdout.write(event.delta);
  },
  onEvent: event => transcript.write(event),
});
```

## 问卷来源

`loadSurvey(path)` 直接返回一个完整 `Survey`。传入目录时按以下顺序发现：

1. `survey.ts`
2. `survey.js`
3. `survey.mjs`
4. `survey.mts`
5. `flow.json`

TypeScript 和 JavaScript 可以把真实函数直接放进 `jumpFn`、`validateFn`。
JSON 使用 `jumpFnName`、`validateFnName`，并可通过同目录的
`functions.ts` 或 `functions.js` 提供 `Survey.functionDict`。

步骤可通过 `answerFormat` 要求带字段类型的 JSON5 回答，也可声明 `options`，
配置显示编号和是否洗牌。显示编号会通过 `context.optionMappings` 映射回稳定语义值。

完整约定见 [Survey 格式](FLOW_FORMAT.md)。

## CLI

CLI 只是便利封装，负责组合核心、pi-ai Answerer、环境配置、终端输出和 transcript：

```sh
pnpm start flows/survey
pnpm start flows/adaptive-planner --model deepseek-v4-flash
pnpm start flows/configurable-survey --var topic=狗
pnpm start flows/configurable-survey --config flows/configurable-survey/inputs.shopping.json
pnpm start flows/poem-memory --no-history
pnpm start flows/proposition-judgment --var 'proposition=所有质数都是奇数。'
pnpm start flows/proposition-judgment --var 'proposition=所有质数都是奇数。' --no-thinking
pnpm start flows/fantasy-character --var 'characterDescription=一位守护古林、使用月光剑术的精灵咒剑士'
```

`flows/fantasy-character` 会先按题面给出的 Schema 生成角色，再检查
`flows/fantasy-character/catalog.jsonl`。只有角色引用的种族或职业尚未缓存时，
才会继续生成对应实体。完整且互相引用一致的数据保存在运行结果的
`context.variables.bundle`；新种族和职业会在全部校验通过后写入缓存。

CLI 会把思考和回答分别流式输出到终端。思考默认开启；使用 `--no-thinking`
关闭，或使用 `--thinking` 显式开启。开关只配置 pi-ai Answerer，不是 Survey 字段。

CLI 从 `ANTHROPIC_API_KEY` 和 `~/.pi/agent/models.json` 读取 provider 配置。
这些配置属于 CLI/Answerer，不属于 Survey。

如果 Answerer 在 opaque `SurveyAnswer.raw` 中返回 thinking，Markdown transcript
会将模型思考内容记录在可展开区域中。流式增量不会重复写入 transcript，最终响应
只记录一次。

## 仓库开发

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm check
```

发布包从 `dist/` 提供 ESM JavaScript 和类型声明，包含根入口、`./pi`、`./node`
子路径以及 `agent-survey` CLI。
