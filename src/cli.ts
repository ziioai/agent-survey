#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadSurvey, resolveSurveyPath, runSurvey } from './index.ts';
import { createTranscriptWriter } from './node.ts';
import { createPiAnswerer } from './pi.ts';
import type { AnswerStreamEvent, SurveyEvent, SurveyVariables } from './types.ts';

interface CliArgs {
  surveyPath?: string;
  configPath?: string;
  variables: SurveyVariables;
  provider: string;
  model: string;
  maxSteps: number;
  maxRetries: number;
  rememberHistory: boolean;
  thinking: boolean;
}

function parseValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseArgs(argv: string[]): CliArgs {
  const [surveyPath, ...args] = argv;
  const parsed: CliArgs = {
    surveyPath,
    variables: {},
    provider: process.env.SURVEY_PROVIDER || 'anthropic',
    model: process.env.SURVEY_MODEL || 'deepseek-v4-flash',
    maxSteps: 50,
    maxRetries: 3,
    rememberHistory: true,
    thinking: true,
  };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const next = (): string => {
      const value = args[++index];
      if (!value) throw new Error(`${arg} 后缺少值`);
      return value;
    };
    if (arg === '--config') parsed.configPath = next();
    else if (arg === '--provider') parsed.provider = next();
    else if (arg === '--model') parsed.model = next();
    else if (arg === '--max-steps') parsed.maxSteps = Number(next());
    else if (arg === '--max-retries') parsed.maxRetries = Number(next());
    else if (arg === '--no-history') parsed.rememberHistory = false;
    else if (arg === '--history') parsed.rememberHistory = true;
    else if (arg === '--no-thinking') parsed.thinking = false;
    else if (arg === '--thinking') parsed.thinking = true;
    else if (arg === '--var') {
      const assignment = next();
      const separator = assignment.indexOf('=');
      if (separator < 1) throw new Error(`无效的变量赋值: ${assignment}`);
      parsed.variables[assignment.slice(0, separator)] = parseValue(assignment.slice(separator + 1));
    } else throw new Error(`未知参数: ${arg}`);
  }
  if (!Number.isInteger(parsed.maxSteps) || parsed.maxSteps < 1) throw new Error('--max-steps 必须是正整数');
  if (!Number.isInteger(parsed.maxRetries) || parsed.maxRetries < 0) throw new Error('--max-retries 必须是非负整数');
  return parsed;
}

function loadEnv(filePath: string): void {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, 'utf-8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).replace(/^export\s+/, '').trim();
    const value = trimmed.slice(separator + 1).trim();
    if (key && value) process.env[key] = value;
  }
}

function loadBaseUrl(provider: string): string {
  const configPath = path.join(process.env.HOME || '~', '.pi', 'agent', 'models.json');
  try {
    const models = JSON.parse(readFileSync(configPath, 'utf-8'));
    return models?.providers?.[provider]?.baseUrl || '';
  } catch {
    return '';
  }
}

function createTerminalPrinter(): {
  printEvent(event: SurveyEvent): void;
  printStream(event: AnswerStreamEvent): void;
} {
  let streamedText = false;
  let activeStream: 'thinking' | 'text' | null = null;
  const start = (kind: 'thinking' | 'text'): void => {
    if (activeStream) process.stdout.write('\n');
    process.stdout.write(kind === 'thinking' ? '🧠 思考:\n' : '💬 回答:\n');
    activeStream = kind;
  };
  const end = (kind: 'thinking' | 'text'): void => {
    if (activeStream === kind) process.stdout.write('\n');
    activeStream = null;
  };

  return {
    printStream(event) {
      if (event.type === 'thinkingStart') start('thinking');
      else if (event.type === 'thinkingDelta') process.stdout.write(event.delta);
      else if (event.type === 'thinkingEnd') end('thinking');
      else if (event.type === 'textStart') start('text');
      else if (event.type === 'textDelta') {
        streamedText = true;
        process.stdout.write(event.delta);
      } else if (event.type === 'textEnd') end('text');
    },
    printEvent(event) {
      if (event.type === 'stepStart') console.log(`─── 第 ${event.stepNumber} 步: ${event.stepId} ───`);
      else if (event.type === 'answer') {
        if (!streamedText) console.log(`💬 回答:\n${event.text}`);
        streamedText = false;
      } else if (event.type === 'retryPrompt') console.log(`⚠️  回答未通过校验，进行第 ${event.attempt} 次重试`);
      else if (event.type === 'route') console.log(`➡️  下一步: ${event.target || '(结束)'}\n`);
    },
  };
}

async function main(): Promise<void> {
  loadEnv(path.join(process.cwd(), '.env'));
  const args = parseArgs(process.argv.slice(2));
  if (!args.surveyPath) {
    console.error('用法: agent-survey <survey-path> [--config file] [--var key=value] [--model id] [--no-history] [--no-thinking]');
    process.exitCode = 1;
    return;
  }

  const sourcePath = resolveSurveyPath(args.surveyPath);
  const survey = await loadSurvey(sourcePath);
  let fileVariables: SurveyVariables = {};
  if (args.configPath) {
    const configPath = path.resolve(args.configPath);
    if (!existsSync(configPath)) throw new Error(`找不到输入配置文件: ${configPath}`);
    fileVariables = JSON.parse(readFileSync(configPath, 'utf-8'));
  }

  const baseUrl = loadBaseUrl(args.provider);
  if (!baseUrl) throw new Error(`未找到 provider "${args.provider}" 的 baseUrl 配置`);
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('未设置 ANTHROPIC_API_KEY');

  const transcript = createTranscriptWriter(sourcePath);
  const answerer = createPiAnswerer({
    provider: args.provider,
    model: args.model,
    baseUrl,
    thinking: args.thinking,
  });
  const terminal = createTerminalPrinter();
  console.log(`\n📋 开始问卷: ${survey.name || '未命名'}`);
  console.log(`   Answerer: ${answerer.name}`);
  console.log(`   思考: ${args.thinking ? '开启' : '关闭'}`);
  console.log(`   JSONL: ${transcript.jsonlPath}`);
  console.log(`   Markdown: ${transcript.markdownPath}\n`);

  const result = await runSurvey(survey, {
    answerer,
    inputValues: { ...fileVariables, ...args.variables },
    maxSteps: args.maxSteps,
    maxRetries: args.maxRetries,
    rememberHistory: args.rememberHistory,
    onAnswerStream: event => terminal.printStream(event),
    onEvent(event) {
      transcript.write(event);
      terminal.printEvent(event);
    },
  });
  console.log(result.completed ? `✅ 问卷完成，共 ${result.stepCount} 步` : `❌ 问卷中止: ${result.error?.message}`);
  if (!result.completed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error('❌', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
