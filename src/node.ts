import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { SurveyEvent } from './types.ts';

function codeBlock(value: unknown, language = 'text'): string {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  const content = serialized ?? '';
  const longestFence = Math.max(0, ...(content.match(/`+/g) || []).map(match => match.length));
  const fence = '`'.repeat(Math.max(3, longestFence + 1));
  return `${fence}${language}\n${content}\n${fence}`;
}

function extractThinking(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const content = (raw as { content?: unknown }).content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part && typeof part === 'object' && (part as any).type === 'thinking')
    .map(part => String((part as any).thinking || ''))
    .filter(Boolean)
    .join('\n\n');
}

export function formatMarkdownEvent(event: SurveyEvent): string {
  switch (event.type) {
    case 'runStart':
      return [
        `# ${(event.survey as any)?.name || '未命名问卷'}`,
        '',
        `- 开始时间: ${event.timestamp}`,
        `- Answerer: \`${event.answerer || '(未命名)'}\``,
        `- 历史记忆: ${event.rememberHistory === false ? '关闭' : '开启'}`,
        '',
        '## 初始变量',
        '',
        codeBlock(event.initialVariables, 'json'),
      ].join('\n');
    case 'stepStart':
      return [
        `## 第 ${event.stepNumber} 步: ${event.stepId}`,
        '',
        `访问次数: ${event.visit}`,
        '',
        '### 提问',
        '',
        codeBlock(event.prompt),
      ].join('\n');
    case 'answer': {
      const thinking = extractThinking(event.raw);
      const lines = [
        `### 回答${event.attempt ? `（重试 ${event.attempt}）` : ''}`,
        '',
        codeBlock(event.text),
      ];
      if (thinking) {
        lines.push(
          '',
          '<details><summary>模型思考</summary>',
          '',
          codeBlock(thinking),
          '',
          '</details>',
        );
      }
      return lines.join('\n');
    }
    case 'validationFailed':
      return `> 回答校验失败（第 ${event.attempt} 次回答）：${event.functionName || event.pattern || event.validator}`;
    case 'retryPrompt':
      return [`### 重试提示 ${event.attempt}`, '', codeBlock(event.prompt)].join('\n');
    case 'answerAccepted':
      return [
        `**接受答案（重试 ${event.retries} 次）：**`,
        '',
        codeBlock(event.answer),
        '',
        codeBlock(event.context, 'json'),
      ].join('\n');
    case 'route':
      return `**路由（${event.router || '结束'}）：** \`${event.stepId}\` → \`${event.target ?? '(结束)'}\``;
    case 'error':
      return [`## 错误: ${event.stage}`, '', codeBlock(event.message)].join('\n');
    case 'runEnd':
      return [
        `## 问卷${event.status === 'completed' ? '完成' : '失败'}`,
        '',
        `- 结束时间: ${event.timestamp}`,
        `- 执行步骤: ${event.stepCount}`,
        '',
        codeBlock(event.context, 'json'),
      ].join('\n');
    default:
      return codeBlock(event, 'json');
  }
}

export interface TranscriptWriter {
  jsonlPath: string;
  markdownPath: string;
  write(event: SurveyEvent): void;
}

export function createTranscriptWriter(
  sourcePath: string,
  runsDir = path.join(process.cwd(), 'runs'),
): TranscriptWriter {
  mkdirSync(runsDir, { recursive: true });
  const startedAt = new Date();
  const runId = `${startedAt.toISOString().replace(/[:.]/g, '-')}-${process.pid}`;
  const sourceName = path.extname(sourcePath) ? path.basename(path.dirname(sourcePath)) : path.basename(sourcePath);
  const surveyId = sourceName.replace(/[^A-Za-z0-9_-]/g, '_') || 'survey';
  const basePath = path.join(runsDir, `${surveyId}-${runId}`);
  const jsonlPath = `${basePath}.jsonl`;
  const markdownPath = `${basePath}.md`;
  let index = 0;

  return {
    jsonlPath,
    markdownPath,
    write(event) {
      const recorded = { timestamp: new Date().toISOString(), index: index++, ...event };
      appendFileSync(jsonlPath, `${JSON.stringify(recorded)}\n`, 'utf-8');
      appendFileSync(markdownPath, `${formatMarkdownEvent(recorded)}\n\n`, 'utf-8');
    },
  };
}
