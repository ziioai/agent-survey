import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createRunLogger,
  parseArgs,
  renderTemplate,
  resolveInitialVariables,
  resolveNextStep,
  saveAnswer,
  validateAnswer,
  validateFlow,
} from './run-flow.js';

function createContext() {
  return {
    answers: {},
    answerHistory: {},
    variables: { name: '林岚', focuses: [] },
    visits: { focus: 2 },
  };
}

test('renders variables, arrays, answers, and visit counts', () => {
  const context = createContext();
  context.answers.goal = 'A';
  context.variables.focuses.push('减少打断', '保证睡眠');

  assert.equal(
    renderTemplate('{{name}} / {{answers.goal}} / {{focuses}} / {{visits.focus}}', context),
    '林岚 / A / 减少打断；保证睡眠 / 2'
  );
});

test('rejects undefined template variables', () => {
  assert.throws(
    () => renderTemplate('你好，{{missing}}', createContext()),
    /模板变量 "missing" 未定义/
  );
});

test('saves latest answer, history, scalar, and accumulated variables', () => {
  const context = createContext();
  const step = { id: 'focus', saveAs: 'latestFocus', appendAs: 'focuses' };

  saveAnswer(step, '减少打断', context);
  saveAnswer(step, '保证睡眠', context);

  assert.equal(context.answers.focus, '保证睡眠');
  assert.deepEqual(context.answerHistory.focus, ['减少打断', '保证睡眠']);
  assert.equal(context.variables.latestFocus, '保证睡眠');
  assert.deepEqual(context.variables.focuses, ['减少打断', '保证睡眠']);
});

test('regex router uses the first matching route and supports flags', async () => {
  const step = {
    id: 'choice',
    jumpRegexRouter: [
      { pattern: '^a$', flags: 'i', target: 'first' },
      { pattern: '^[a-z]$', flags: 'i', target: 'second' },
    ],
  };

  assert.equal(await resolveNextStep(step, 'A', createContext(), {}), 'first');
});

test('function router receives context and supports async functions', async () => {
  const context = createContext();
  const flowJs = {
    async repeat(_answer, receivedContext) {
      assert.equal(receivedContext, context);
      return receivedContext.visits.focus < 3 ? 'focus' : 'finish';
    },
  };

  assert.equal(await resolveNextStep({ id: 'focus', jumpFn: 'repeat' }, 'x', context, flowJs), 'focus');
});

test('regex validator renders templates and supports flags', async () => {
  const context = createContext();
  context.variables.name = 'Alice';
  const step = {
    id: 'name',
    validateRegex: { pattern: '^{{name}}$', flags: 'iu' },
  };

  assert.equal(await validateAnswer(step, 'alice', context, {}), true);
  assert.equal(await validateAnswer(step, '其他名字', context, {}), false);
});

test('function validator receives context, supports async, and requires boolean', async () => {
  const context = createContext();
  const step = { id: 'focus', validateFn: 'isUnique' };
  const flowJs = {
    async isUnique(answer, receivedContext, receivedStep) {
      assert.equal(receivedContext, context);
      assert.equal(receivedStep, step);
      return !receivedContext.variables.focuses.includes(answer);
    },
  };

  assert.equal(await validateAnswer(step, '减少打断', context, flowJs), true);
  context.variables.focuses.push('减少打断');
  assert.equal(await validateAnswer(step, '减少打断', context, flowJs), false);
  await assert.rejects(
    validateAnswer({ id: 'bad', validateFn: 'bad' }, 'x', context, { bad: () => 'yes' }),
    /必须返回 boolean/
  );
});

test('flow validation rejects ambiguous and legacy routing or validation', () => {
  const base = { initial_step: 'q1', steps: [{ id: 'q1' }] };
  assert.doesNotThrow(() => validateFlow(base));
  assert.throws(
    () => validateFlow({
      ...base,
      steps: [{ id: 'q1', jumpFn: 'route', jumpRegexRouter: [{ pattern: '.', flags: '', target: 'q1' }] }],
    }),
    /不能同时设置/
  );
  assert.throws(
    () => validateFlow({ ...base, steps: [{ id: 'q1', jump: 'route' }] }),
    /使用了旧字段 jump/
  );
  assert.throws(
    () => validateFlow({
      ...base,
      steps: [{
        id: 'q1',
        validateFn: 'check',
        validateRegex: { pattern: '.', flags: '' },
      }],
    }),
    /不能同时设置 validateRegex 和 validateFn/
  );
  assert.throws(
    () => validateFlow({ ...base, steps: [{ id: 'q1', validate: '.' }] }),
    /使用了旧校验字段/
  );
  assert.throws(
    () => validateFlow({ ...base, steps: [{ id: 'q1', validateRegex: { pattern: '.' } }] }),
    /必须包含 pattern、flags 字符串/
  );
});

test('example flows use the current validation schema', () => {
  for (const flowPath of [
    'flows/survey/flow.json',
    'flows/adaptive-planner/flow.json',
    'flows/configurable-survey/flow.json',
  ]) {
    const flow = JSON.parse(readFileSync(flowPath, 'utf-8'));
    assert.doesNotThrow(() => validateFlow(flow), flowPath);
  }
});

test('example choice validation and routing agree on case handling', async () => {
  const flow = JSON.parse(readFileSync('flows/survey/flow.json', 'utf-8'));
  const step = flow.steps.find(candidate => candidate.id === 'q1');

  assert.equal(await validateAnswer(step, 'a', createContext(), {}), true);
  assert.equal(await resolveNextStep(step, 'a', createContext(), {}), 'q2');
});

test('parses external config and repeated CLI variable overrides', () => {
  assert.deepEqual(
    parseArgs(['flows/example', '--config', '/config/inputs.json', '--var', 'topic=狗', '--var', 'count=3']),
    {
      flowDir: 'flows/example',
      configPath: '/config/inputs.json',
      overrides: { topic: '狗', count: 3 },
    }
  );
});

test('initial inputs use default, config, and CLI precedence', () => {
  const flow = {
    variables: { internalState: 0 },
    inputs: {
      topic: { default: '猫' },
      style: { required: true },
    },
  };

  assert.deepEqual(
    resolveInitialVariables(flow, { style: '简洁' }),
    { internalState: 0, topic: '猫', style: '简洁' }
  );
  assert.deepEqual(
    resolveInitialVariables(flow, { topic: '狗', style: '简洁' }, { topic: '逛街' }),
    { internalState: 0, topic: '逛街', style: '简洁' }
  );
  assert.throws(() => resolveInitialVariables(flow), /缺少必填输入变量: style/);
  assert.throws(
    () => resolveInitialVariables(flow, { style: '简洁', typo: true }),
    /未声明的输入变量: typo/
  );
});

test('run logger appends ordered JSONL events and readable Markdown', () => {
  const runsDir = mkdtempSync(path.join(tmpdir(), 'agent-survey-runs-'));
  try {
    const logger = createRunLogger('/flows/example', runsDir);
    logger.write('run_start', {
      flow: { name: 'example', path: '/flows/example' },
      model: { provider: 'test', id: 'fake' },
      initialVariables: {},
    });
    logger.write('assistant_response', {
      stepId: 'question',
      attempt: 0,
      text: 'A',
      response: {
        content: [
          { type: 'thinking', thinking: '先分析问题约束。' },
          { type: 'text', text: 'A' },
        ],
        usage: { input: 10, output: 5, totalTokens: 15 },
      },
    });
    logger.write('run_end', { status: 'completed', stepCount: 0, context: {} });

    const events = readFileSync(logger.filePath, 'utf-8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.index), [0, 1, 2]);
    assert.deepEqual(events.map(event => event.type), ['run_start', 'assistant_response', 'run_end']);
    assert.equal(events[2].status, 'completed');

    const markdown = readFileSync(logger.markdownPath, 'utf-8');
    assert.match(markdown, /^# example/m);
    assert.match(markdown, /<summary>模型思考<\/summary>/);
    assert.match(markdown, /先分析问题约束。/);
    assert.match(markdown, /## 流程完成/);
  } finally {
    rmSync(runsDir, { recursive: true, force: true });
  }
});
