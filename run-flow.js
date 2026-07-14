#!/usr/bin/env node
/**
 * run-flow.js — 用 pi-ai 驱动问卷流程
 *
 * 用法:
 *   node run-flow.js <flow-directory>
 *
 * flow 目录必须包含:
 *   flow.json   — 流程定义 (步骤、跳转条件、格式要求)
 * 可选包含:
 *   flow.js     — jumpFn 和 validateFn 引用的函数 (ESM 导出)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { completeSimple } from '@earendil-works/pi-ai/compat';

/** @typedef {{ pattern: string, flags: string, target: string }[]} JumpRegexRouter */

// ─── 配置 ────────────────────────────────────────────────
const ENV_FILE = path.join(process.cwd(), '.env');

// 从 models.json 读自定义 baseUrl
function loadCustomBaseUrl() {
  const modelsJsonPath = path.join(
    process.env.HOME || '~', '.pi', 'agent', 'models.json'
  );
  try {
    const m = JSON.parse(readFileSync(modelsJsonPath, 'utf-8'));
    return m?.providers?.anthropic?.baseUrl || '';
  } catch {
    return '';
  }
}

// ─── 工具函数 ────────────────────────────────────────────

function loadEnv(filePath) {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    let key = trimmed.slice(0, eqIndex).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (key && value) process.env[key] = value;
  }
}

function getTemplateValue(context, key) {
  const root = {
    ...context.variables,
    answers: context.answers,
    answerHistory: context.answerHistory,
    visits: context.visits,
  };
  return key.split('.').reduce((value, part) => value?.[part], root);
}

function formatTemplateValue(value) {
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) {
    return '(无)';
  }
  if (Array.isArray(value)) return value.join('；');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function renderTemplate(template, context) {
  if (!template) return '';
  return template.replace(/{{\s*([A-Za-z_]\w*(?:\.[A-Za-z0-9_]+)*)\s*}}/g, (_, key) => {
    const value = getTemplateValue(context, key);
    if (value === undefined) throw new Error(`模板变量 "${key}" 未定义`);
    return formatTemplateValue(value);
  });
}

export function validateFlow(flow) {
  if (!Array.isArray(flow.steps) || flow.steps.length === 0) {
    throw new Error('flow.steps 必须是非空数组');
  }
  const ids = new Set();
  for (const step of flow.steps) {
    if (!step.id || ids.has(step.id)) throw new Error(`步骤 id 缺失或重复: ${step.id || '(空)'}`);
    ids.add(step.id);
    const routeFields = ['jumpRegexRouter', 'jumpFn'].filter(field => step[field] != null);
    const validationFields = ['validateRegex', 'validateFn'].filter(field => step[field] != null);
    if (step.jump != null) {
      throw new Error(`步骤 "${step.id}" 使用了旧字段 jump，请改为 jumpRegexRouter 或 jumpFn`);
    }
    if (step.validate != null || step.validate_flags != null) {
      throw new Error(`步骤 "${step.id}" 使用了旧校验字段，请改为 validateRegex 或 validateFn`);
    }
    if (routeFields.length > 1) {
      throw new Error(`步骤 "${step.id}" 不能同时设置 jumpRegexRouter 和 jumpFn`);
    }
    if (validationFields.length > 1) {
      throw new Error(`步骤 "${step.id}" 不能同时设置 validateRegex 和 validateFn`);
    }
    if (step.jumpRegexRouter != null) {
      if (!Array.isArray(step.jumpRegexRouter) || step.jumpRegexRouter.length === 0) {
        throw new Error(`步骤 "${step.id}" 的 jumpRegexRouter 必须是非空数组`);
      }
      for (const route of step.jumpRegexRouter) {
        if (typeof route.pattern !== 'string' || typeof route.flags !== 'string' || typeof route.target !== 'string') {
          throw new Error(`步骤 "${step.id}" 的 jumpRegexRouter 项必须包含 pattern、flags、target 字符串`);
        }
        new RegExp(route.pattern, route.flags);
      }
    }
    if (step.jumpFn != null && typeof step.jumpFn !== 'string') {
      throw new Error(`步骤 "${step.id}" 的 jumpFn 必须是 flow.js 导出函数名`);
    }
    if (step.validateRegex != null) {
      const validator = step.validateRegex;
      if (!validator || typeof validator !== 'object' || Array.isArray(validator)
        || typeof validator.pattern !== 'string' || typeof validator.flags !== 'string') {
        throw new Error(`步骤 "${step.id}" 的 validateRegex 必须包含 pattern、flags 字符串`);
      }
      new RegExp(validator.pattern, validator.flags);
    }
    if (step.validateFn != null && typeof step.validateFn !== 'string') {
      throw new Error(`步骤 "${step.id}" 的 validateFn 必须是 flow.js 导出函数名`);
    }
  }
  if (!ids.has(flow.initial_step)) throw new Error(`初始步骤 "${flow.initial_step}" 未定义`);
}

export async function validateAnswer(step, answer, context, flowJs) {
  if (step.validateRegex) {
    const pattern = renderTemplate(step.validateRegex.pattern, context);
    return new RegExp(pattern, step.validateRegex.flags).test(answer);
  }
  if (step.validateFn) {
    const validateFn = flowJs[step.validateFn];
    if (typeof validateFn !== 'function') {
      throw new Error(`校验函数 "${step.validateFn}" 未在 flow.js 中导出`);
    }
    const result = await validateFn(answer, context, step);
    if (typeof result !== 'boolean') {
      throw new Error(`校验函数 "${step.validateFn}" 必须返回 boolean`);
    }
    return result;
  }
  return true;
}

function describeValidation(step, context) {
  if (step.validateRegex) {
    return {
      validator: 'validateRegex',
      pattern: renderTemplate(step.validateRegex.pattern, context),
      flags: step.validateRegex.flags,
    };
  }
  if (step.validateFn) {
    return { validator: 'validateFn', functionName: step.validateFn };
  }
  return { validator: null };
}

export function saveAnswer(step, answer, context) {
  context.answers[step.id] = answer;
  (context.answerHistory[step.id] ??= []).push(answer);
  if (step.saveAs) context.variables[step.saveAs] = answer;
  if (step.appendAs) (context.variables[step.appendAs] ??= []).push(answer);
}

export async function resolveNextStep(step, answer, context, flowJs) {
  if (step.jumpRegexRouter) {
    for (const route of step.jumpRegexRouter) {
      const pattern = renderTemplate(route.pattern, context);
      if (new RegExp(pattern, route.flags).test(answer)) {
        return renderTemplate(route.target, context);
      }
    }
    throw new Error(`步骤 "${step.id}" 没有匹配回答 "${answer}" 的 jumpRegexRouter`);
  }
  if (step.jumpFn) {
    const jumpFn = flowJs[step.jumpFn];
    if (typeof jumpFn !== 'function') {
      throw new Error(`跳转函数 "${step.jumpFn}" 未在 flow.js 中导出`);
    }
    const target = await jumpFn(answer, context, step);
    if (target != null && typeof target !== 'string') {
      throw new Error(`跳转函数 "${step.jumpFn}" 必须返回 string 或 null`);
    }
    return target == null ? null : renderTemplate(target, context);
  }
  return null;
}

function parseCliValue(value) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function parseArgs(argv) {
  const [flowDir, ...args] = argv;
  if (!flowDir) return { flowDir: undefined, configPath: undefined, overrides: {} };
  let configPath;
  const overrides = {};

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--config') {
      configPath = args[++index];
      if (!configPath) throw new Error('--config 后必须提供 JSON 文件路径');
      continue;
    }
    if (arg === '--var') {
      const assignment = args[++index];
      if (!assignment) throw new Error('--var 后必须提供 key=value');
      const separator = assignment.indexOf('=');
      if (separator < 1) throw new Error(`无效的变量赋值: ${assignment}`);
      const key = assignment.slice(0, separator);
      if (!/^[A-Za-z_]\w*$/.test(key)) throw new Error(`无效的变量名: ${key}`);
      overrides[key] = parseCliValue(assignment.slice(separator + 1));
      continue;
    }
    throw new Error(`未知参数: ${arg}`);
  }

  return { flowDir, configPath, overrides };
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} 必须是 JSON 对象`);
  }
}

export function resolveInitialVariables(flow, configVariables = {}, cliOverrides = {}) {
  const inputs = flow.inputs || {};
  assertPlainObject(inputs, 'flow.inputs');
  assertPlainObject(configVariables, '外部配置');
  const declaredNames = new Set(Object.keys(inputs));
  const inputValues = {};

  for (const [name, definition] of Object.entries(inputs)) {
    if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error(`无效的输入变量名: ${name}`);
    assertPlainObject(definition, `输入变量 "${name}"`);
    if (Object.hasOwn(definition, 'default')) inputValues[name] = structuredClone(definition.default);
  }

  for (const [source, values] of [['外部配置', configVariables], ['命令行', cliOverrides]]) {
    for (const [name, value] of Object.entries(values)) {
      if (!declaredNames.has(name)) throw new Error(`${source}包含未声明的输入变量: ${name}`);
      inputValues[name] = value;
    }
  }

  for (const [name, definition] of Object.entries(inputs)) {
    if (definition.required && !Object.hasOwn(inputValues, name)) {
      throw new Error(`缺少必填输入变量: ${name}`);
    }
  }

  return { ...structuredClone(flow.variables || {}), ...inputValues };
}

function markdownCodeBlock(value, language = 'text') {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const content = serialized ?? '';
  const longestFence = Math.max(0, ...(content.match(/`+/g) || []).map(match => match.length));
  const fence = '`'.repeat(Math.max(3, longestFence + 1));
  return `${fence}${language}\n${content}\n${fence}`;
}

export function formatMarkdownEvent(event) {
  switch (event.type) {
    case 'run_start':
      return [
        `# ${event.flow.name || '未命名流程'}`,
        '',
        `- 开始时间: ${event.timestamp}`,
        `- Flow: \`${event.flow.path}\``,
        `- Model: \`${event.model.provider}/${event.model.id}\``,
        '',
        '## 初始变量',
        '',
        markdownCodeBlock(event.initialVariables, 'json'),
      ].join('\n');
    case 'step_start':
      return [
        `## 第 ${event.stepNumber} 步: ${event.stepId}`,
        '',
        `访问次数: ${event.visit}`,
        '',
        '### 提问',
        '',
        markdownCodeBlock(event.prompt),
        '',
        '<details><summary>System prompt</summary>',
        '',
        markdownCodeBlock(event.systemPrompt),
        '',
        '</details>',
      ].join('\n');
    case 'assistant_response': {
      const usage = event.response?.usage;
      const thinking = event.response?.content
        ?.filter(part => part.type === 'thinking')
        .map(part => part.thinking)
        .filter(Boolean)
        .join('\n\n');
      const lines = [
        `### 模型回答${event.attempt ? `（重试 ${event.attempt}）` : ''}`,
        '',
        markdownCodeBlock(event.text),
      ];
      if (thinking) {
        lines.push(
          '',
          '<details><summary>模型思考</summary>',
          '',
          markdownCodeBlock(thinking),
          '',
          '</details>'
        );
      }
      if (usage) lines.push('', `Token: input ${usage.input}, output ${usage.output}, total ${usage.totalTokens}`);
      return lines.join('\n');
    }
    case 'validation_failed':
      return event.validator === 'validateFn'
        ? `> 回答校验失败（第 ${event.attempt} 次回答）：函数 \`${event.functionName}\``
        : `> 回答校验失败（第 ${event.attempt} 次回答）：正则 \`${event.pattern}\`，flags \`${event.flags}\``;
    case 'retry_prompt':
      return [`### 重试提示 ${event.attempt}`, '', markdownCodeBlock(event.prompt)].join('\n');
    case 'answer_accepted':
      return [
        `**接受答案（重试 ${event.retries} 次）：**`,
        '',
        markdownCodeBlock(event.answer),
        '',
        '<details><summary>当前变量与答案</summary>',
        '',
        markdownCodeBlock(event.context, 'json'),
        '',
        '</details>',
      ].join('\n');
    case 'route':
      return `**路由（${event.router || '结束'}）：** \`${event.stepId}\` → \`${event.target ?? '(结束)'}\``;
    case 'error':
      return [`## 错误: ${event.stage}`, '', markdownCodeBlock(event.message)].join('\n');
    case 'run_end':
      return [
        `## 流程${event.status === 'completed' ? '完成' : '失败'}`,
        '',
        `- 结束时间: ${event.timestamp}`,
        `- 执行步骤: ${event.stepCount}`,
        '',
        '### 最终上下文',
        '',
        markdownCodeBlock(event.context, 'json'),
      ].join('\n');
    default:
      return markdownCodeBlock(event, 'json');
  }
}

export function createRunLogger(flowPath, runsDir = path.join(process.cwd(), 'runs')) {
  mkdirSync(runsDir, { recursive: true });
  const startedAt = new Date();
  const runId = `${startedAt.toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const flowId = path.basename(flowPath).replace(/[^A-Za-z0-9_-]/g, '_') || 'flow';
  const basePath = path.join(runsDir, `${flowId}-${runId}`);
  const jsonlPath = `${basePath}.jsonl`;
  const markdownPath = `${basePath}.md`;
  let eventIndex = 0;

  return {
    filePath: jsonlPath,
    jsonlPath,
    markdownPath,
    write(type, data = {}) {
      const event = {
        timestamp: new Date().toISOString(),
        index: eventIndex++,
        type,
        ...data,
      };
      appendFileSync(jsonlPath, `${JSON.stringify(event)}\n`, 'utf-8');
      appendFileSync(markdownPath, `${formatMarkdownEvent(event)}\n\n`, 'utf-8');
    },
  };
}

async function completeWithPi(model, systemPrompt, messages) {
  const response = await completeSimple(
    model,
    { systemPrompt, messages },
    { timeoutMs: 120_000, maxRetries: 0 }
  );
  if (response.stopReason === 'error' || response.stopReason === 'aborted') {
    const error = new Error(response.errorMessage || `pi 调用失败: ${response.stopReason}`);
    error.response = response;
    throw error;
  }
  const text = response.content
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('');
  if (!text) throw new Error('pi 响应中没有文本内容');
  return { response, text };
}

// ─── 主流程 ──────────────────────────────────────────────

async function main() {
  // ── 解析参数 ──
  const { flowDir, configPath, overrides } = parseArgs(process.argv.slice(2));
  if (!flowDir) {
    console.error('用法: node run-flow.js <flow-directory> [--config inputs.json] [--var key=value]');
    process.exit(1);
  }
  const flowPath = path.resolve(flowDir);
  if (!existsSync(flowPath)) {
    console.error(`找不到 flow 目录: ${flowPath}`);
    process.exit(1);
  }

  // ── 加载环境变量 ──
  loadEnv(ENV_FILE);

  // ── 加载 flow.json ──
  const flowJsonPath = path.join(flowPath, 'flow.json');
  if (!existsSync(flowJsonPath)) {
    console.error(`找不到 flow.json: ${flowJsonPath}`);
    process.exit(1);
  }
  const flowJson = JSON.parse(readFileSync(flowJsonPath, 'utf-8'));
  const flow = flowJson;
  validateFlow(flow);

  let configVariables = {};
  let resolvedConfigPath;
  if (configPath) {
    resolvedConfigPath = path.resolve(configPath);
    if (!existsSync(resolvedConfigPath)) throw new Error(`找不到输入配置文件: ${resolvedConfigPath}`);
    configVariables = JSON.parse(readFileSync(resolvedConfigPath, 'utf-8'));
  }
  const initialVariables = resolveInitialVariables(flow, configVariables, overrides);

  // ── 加载 flow.js ──
  let flowJs = {};
  const flowJsPath = path.join(flowPath, 'flow.js');
  if (existsSync(flowJsPath)) {
    try {
      flowJs = await import(path.resolve(flowJsPath));
    } catch (err) {
      console.error(`加载 flow.js 失败: ${err.message}`);
      process.exit(1);
    }
  }

  // ── 创建 Model ──
  const baseUrl = loadCustomBaseUrl();
  if (!baseUrl) {
    console.error('未找到 baseUrl 配置，请检查 ~/.pi/agent/models.json');
    process.exit(1);
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('未设置 ANTHROPIC_API_KEY');
    process.exit(1);
  }

  const model = {
    id: flow.model || 'deepseek-v4-flash',
    name: flow.model || 'deepseek-v4-flash',
    api: 'anthropic-messages',
    provider: 'anthropic',
    baseUrl: baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: flow.max_tokens || 4096,
  };

  // ── 初始化 ──
  const steps = new Map(flow.steps.map(s => [s.id, s]));
  const context = {
    answers: {},
    answerHistory: {},
    variables: initialVariables,
    visits: {},
  };
  const messages = [];
  const runLog = createRunLogger(flowPath);

  runLog.write('run_start', {
    flow: { name: flow.name, path: flowPath, initialStep: flow.initial_step },
    model: { provider: model.provider, id: model.id, api: model.api },
    inputConfigPath: resolvedConfigPath,
    cliOverrides: overrides,
    initialVariables: context.variables,
  });

  console.log(`\n📋 开始流程: ${flow.name || '未命名'}`);
  console.log(`   模型: ${model.id}`);
  console.log(`   步骤: ${flow.steps.length}\n`);
  console.log(`   JSONL: ${runLog.jsonlPath}`);
  console.log(`   Markdown: ${runLog.markdownPath}\n`);

  let currentStepId = flow.initial_step;
  let stepCount = 0;
  let completed = false;
  const maxSteps = flow.max_steps ?? 50;

  try {
    // ── 遍历步骤 ──
    while (currentStepId) {
      if (stepCount >= maxSteps) {
        const message = `已达到最大步骤数 ${maxSteps}，可能存在无限循环`;
        console.error(`\n❌ ${message}`);
        runLog.write('error', { stage: 'loop', message });
        break;
      }
      const step = steps.get(currentStepId);
      if (!step) {
        const message = `步骤 "${currentStepId}" 未定义`;
        console.error(`\n❌ ${message}`);
        runLog.write('error', { stage: 'step', message, stepId: currentStepId });
        break;
      }

      stepCount++;
      context.visits[step.id] = (context.visits[step.id] || 0) + 1;
      console.log(`─── 第 ${stepCount} 步: ${step.id} ───`);

      // 构建 prompt
      let prompt = renderTemplate(step.prompt, context);
      if (step.format_hint) {
        prompt += '\n\n' + renderTemplate(step.format_hint, context);
      }
      const systemPrompt = renderTemplate(flow.system_prompt, context);
      runLog.write('step_start', {
        stepNumber: stepCount,
        stepId: step.id,
        visit: context.visits[step.id],
        systemPrompt,
        prompt,
        context,
      });

      // 添加用户消息
      messages.push({ role: 'user', content: prompt, timestamp: Date.now() });

      // 调用模型
      console.log(`⏳ 发送中...`);
      let result;
      try {
        result = await completeWithPi(model, systemPrompt, messages);
      } catch (err) {
        console.error(`❌ 调用失败: ${err.message}`);
        runLog.write('error', {
          stage: 'model',
          stepId: step.id,
          attempt: 0,
          message: err.message,
          response: err.response,
        });
        break;
      }

      const responseText = result.text;
      console.log(`📥 回答: ${responseText}`);
      runLog.write('assistant_response', {
        stepId: step.id,
        attempt: 0,
        text: responseText,
        response: result.response,
      });

      // 把 assistant 回复加入历史
      messages.push(result.response);

      // ── 回答校验 & 重试 ──
      let currentResponse = responseText.trim();
      const validationDetails = describeValidation(step, context);
      let validationError;
      const checkAnswer = async value => {
        try {
          return await validateAnswer(step, value, context, flowJs);
        } catch (err) {
          validationError = err;
          return false;
        }
      };
      let isValid = await checkAnswer(currentResponse);
      let retries = 0;
      const maxRetries = step.max_retries ?? 3;

      while (!validationError && !isValid && retries < maxRetries) {
        runLog.write('validation_failed', {
          stepId: step.id,
          attempt: retries,
          answer: currentResponse,
          ...validationDetails,
        });
        retries++;
        console.log(`⚠️  回答未通过校验 (${retries}/${maxRetries})，重试中...`);

        const retryPrompt = renderTemplate(step.retry_prompt || '请按要求格式回答。', context);
        runLog.write('retry_prompt', { stepId: step.id, attempt: retries, prompt: retryPrompt });
        messages.push({ role: 'user', content: retryPrompt, timestamp: Date.now() });

        let retryResult;
        try {
          retryResult = await completeWithPi(model, systemPrompt, messages);
        } catch (err) {
          console.error(`❌ 重试调用失败: ${err.message}`);
          runLog.write('error', {
            stage: 'model',
            stepId: step.id,
            attempt: retries,
            message: err.message,
            response: err.response,
          });
          break;
        }

        const retryText = retryResult.text;
        console.log(`📥 重试回答: ${retryText}`);
        runLog.write('assistant_response', {
          stepId: step.id,
          attempt: retries,
          text: retryText,
          response: retryResult.response,
        });

        messages.push(retryResult.response);

        currentResponse = retryText.trim();
        isValid = await checkAnswer(currentResponse);
      }

      if (validationError) {
        console.error(`❌ 校验执行失败: ${validationError.message}`);
        runLog.write('error', {
          stage: 'validation',
          stepId: step.id,
          message: validationError.message,
          ...validationDetails,
        });
        break;
      }

      if (!isValid) {
        const message = `重试 ${maxRetries} 次仍未通过回答校验`;
        console.error(`❌ ${message}，跳过此步骤`);
        runLog.write('error', {
          stage: 'validation',
          stepId: step.id,
          message,
          answer: currentResponse,
          ...validationDetails,
        });
        break;
      }

      saveAnswer(step, currentResponse, context);
      runLog.write('answer_accepted', {
        stepId: step.id,
        answer: currentResponse,
        retries,
        context,
      });

      // ── 跳转路由 ──
      try {
        const sourceStepId = step.id;
        currentStepId = await resolveNextStep(step, currentResponse, context, flowJs);
        if (currentStepId && !steps.has(currentStepId)) {
          throw new Error(`下一步 "${currentStepId}" 未定义`);
        }
        runLog.write('route', {
          stepId: sourceStepId,
          router: step.jumpRegexRouter ? 'jumpRegexRouter' : step.jumpFn ? 'jumpFn' : null,
          target: currentStepId,
        });
        console.log(`➡️  下一步: ${currentStepId || '(结束)'}\n`);
      } catch (err) {
        console.error(`❌ 路由失败: ${err.message}`);
        runLog.write('error', { stage: 'route', stepId: step.id, message: err.message });
        break;
      }

      if (!currentStepId) completed = true;
    }
  } catch (err) {
    console.error(`❌ 流程异常: ${err.message}`);
    runLog.write('error', { stage: 'runner', stepId: currentStepId, message: err.message });
  }

  if (!completed) process.exitCode = 1;
  runLog.write('run_end', {
    status: completed ? 'completed' : 'failed',
    stepCount,
    context,
  });
  console.log(`\n${completed ? '✅ 流程完成' : '❌ 流程中止'}，共 ${stepCount} 步`);
  console.log(`📝 JSONL: ${runLog.jsonlPath}`);
  console.log(`📝 Markdown: ${runLog.markdownPath}`);
  if (Object.keys(context.answers).length > 0) {
    console.log('📊 回答汇总:', JSON.stringify(context.answers, null, 2));
  }
  if (Object.keys(context.variables).length > 0) {
    console.log('🧩 流程变量:', JSON.stringify(context.variables, null, 2));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('❌', err.message);
    process.exit(1);
  });
}
