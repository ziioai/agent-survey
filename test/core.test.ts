import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  loadSurvey,
  renderTemplate,
  resolveInitialVariables,
  resolveNextStep,
  resolveSurveyPath,
  runSurvey,
  saveAnswer,
  validateAnswer,
  validateSurvey,
  type Survey,
  type SurveyContext,
} from '../src/index.ts';
import { createTranscriptWriter } from '../src/node.ts';

function createContext(): SurveyContext {
  return {
    answers: {},
    answerHistory: {},
    variables: { name: '林岚', focuses: [] },
    visits: { focus: 2 },
  };
}

function oneStepSurvey(step: Survey['steps'][number]): Survey {
  return { initialStep: step.id, steps: [step] };
}

test('renders variables, arrays, answers, and visit counts', () => {
  const context = createContext();
  context.answers.goal = 'A';
  context.variables.focuses.push('减少打断', '保证睡眠');
  assert.equal(
    renderTemplate('{{name}} / {{answers.goal}} / {{focuses}} / {{visits.focus}}', context),
    '林岚 / A / 减少打断；保证睡眠 / 2',
  );
});

test('rejects undefined template variables', () => {
  assert.throws(() => renderTemplate('{{missing}}', createContext()), /模板变量 "missing" 未定义/);
});

test('saves current answer, history, scalar, and accumulated variables', () => {
  const context = createContext();
  const step = { id: 'focus', prompt: 'focus', saveAs: 'latest', appendAs: 'focuses' };
  saveAnswer(step, '减少打断', context);
  saveAnswer(step, '保证睡眠', context);
  assert.equal(context.answers.focus, '保证睡眠');
  assert.deepEqual(context.answerHistory.focus, ['减少打断', '保证睡眠']);
  assert.equal(context.variables.latest, '保证睡眠');
  assert.deepEqual(context.variables.focuses, ['减少打断', '保证睡眠']);
});

test('real jumpFn receives context and may be async', async () => {
  const context = createContext();
  const step = {
    id: 'focus',
    prompt: 'focus',
    jumpFn: async (_answer: string, received: SurveyContext) => {
      assert.equal(received, context);
      return 'finish';
    },
  };
  assert.equal(await resolveNextStep(oneStepSurvey(step), step, 'x', context), 'finish');
});

test('jumpFnName resolves only through Survey.functionDict', async () => {
  const step = { id: 'focus', prompt: 'focus', jumpFnName: 'repeat' };
  const survey: Survey = {
    initialStep: 'focus',
    steps: [step],
    functionDict: { repeat: () => 'focus' },
  };
  validateSurvey(survey);
  assert.equal(await resolveNextStep(survey, step, 'x', createContext()), 'focus');
});

test('regex and real function validators work', async () => {
  const context = createContext();
  context.variables.name = 'Alice';
  const regexStep = {
    id: 'name',
    prompt: 'name',
    validateRegex: { pattern: '^{{name}}$', flags: 'i' },
  };
  assert.equal(await validateAnswer(oneStepSurvey(regexStep), regexStep, 'alice', context), true);

  const fnStep = {
    id: 'focus',
    prompt: 'focus',
    validateFn: async (answer: string) => answer.length >= 2,
  };
  assert.equal(await validateAnswer(oneStepSurvey(fnStep), fnStep, '有效', context), true);
  assert.equal(await validateAnswer(oneStepSurvey(fnStep), fnStep, 'x', context), false);
});

test('validateFnName resolves through Survey.functionDict and enforces boolean', async () => {
  const step = { id: 'focus', prompt: 'focus', validateFnName: 'isValid' };
  const survey: Survey = {
    initialStep: 'focus',
    steps: [step],
    functionDict: { isValid: answer => answer === 'ok' },
  };
  assert.equal(await validateAnswer(survey, step, 'ok', createContext()), true);

  const badSurvey: Survey = {
    ...survey,
    functionDict: { isValid: () => 'yes' },
  };
  await assert.rejects(validateAnswer(badSurvey, step, 'ok', createContext()), /必须返回 boolean/);
});

test('Survey rejects infrastructure and legacy fields', () => {
  const base = { initialStep: 'q1', steps: [{ id: 'q1', prompt: 'q1' }] };
  assert.doesNotThrow(() => validateSurvey(base));
  assert.throws(() => validateSurvey({ ...base, model: 'x' } as any), /不得包含 model/);
  assert.throws(() => validateSurvey({ ...base, provider: 'x' } as any), /不得包含 provider/);
  assert.throws(() => validateSurvey({ ...base, maxSteps: 2 } as any), /不得包含 maxSteps/);
  assert.throws(() => validateSurvey({ ...base, initial_step: 'q1' } as any), /使用旧字段/);
  assert.throws(
    () => validateSurvey(oneStepSurvey({ id: 'q1', prompt: 'q1', format_hint: 'x' } as any)),
    /使用旧字段 format_hint/,
  );
});

test('direct functions and named functions are mutually exclusive', () => {
  assert.throws(
    () => validateSurvey({
      initialStep: 'q1',
      functionDict: { route: () => null },
      steps: [{ id: 'q1', prompt: 'q1', jumpFn: () => null, jumpFnName: 'route' }],
    }),
    /只能设置一种跳转方式/,
  );
  assert.throws(
    () => validateSurvey(oneStepSurvey({ id: 'q1', prompt: 'q1', validateFn: 'check' } as any)),
    /validateFn 必须是函数.*validateFnName/,
  );
});

test('loads JSON Survey and companion TypeScript functionDict', async () => {
  const survey = await loadSurvey('flows/survey');
  const step = survey.steps.find(candidate => candidate.id === 'q3');
  assert.equal(path.basename(resolveSurveyPath('flows/survey')), 'flow.json');
  assert.equal(typeof survey.functionDict?.routeQ3, 'function');
  assert.ok(step);
  assert.equal(await resolveNextStep(survey, step, 'A', createContext()), 'end_survey');
});

test('loads JavaScript and TypeScript Survey modules', async () => {
  const javascript = await loadSurvey('flows/configurable-survey');
  const typescript = await loadSurvey('flows/adaptive-planner');
  assert.equal(javascript.name, '可配置喜好问卷');
  assert.equal(path.basename(resolveSurveyPath('flows/configurable-survey')), 'survey.js');
  assert.equal(path.basename(resolveSurveyPath('flows/adaptive-planner')), 'survey.ts');
  assert.equal(typeof typescript.steps.find(step => step.id === 'focus')?.validateFn, 'function');
});

test('poem memory Survey never includes previous content in later prompts', async () => {
  const survey = await loadSurvey('flows/poem-memory');
  const scripted = ['静夜思', '床前明月光，', '疑是地上霜。', '举头望明月，', '低头思故乡。'];
  const seenPrompts: string[] = [];
  const result = await runSurvey(survey, {
    rememberHistory: false,
    answerer: {
      answer(request) {
        seenPrompts.push(request.prompt);
        assert.equal(request.messages.length, 1);
        assert.deepEqual(request.context.answers, {});
        assert.deepEqual(request.context.variables, {});
        return scripted.shift()!;
      },
    },
  });
  assert.equal(result.completed, true);
  assert.deepEqual(result.context.variables.lines, [
    '床前明月光，',
    '疑是地上霜。',
    '举头望明月，',
    '低头思故乡。',
  ]);
  for (const prompt of seenPrompts.slice(1)) {
    assert.doesNotMatch(prompt, /静夜思|床前明月光|疑是地上霜|举头望明月|低头思故乡/);
  }
});

test('adaptive planner accepts natural Chinese spacing in weekly hours', async () => {
  const survey = await loadSurvey('flows/adaptive-planner');
  const step = survey.steps.find(candidate => candidate.id === 'synthesis');
  assert.ok(step);
  const context: SurveyContext = {
    answers: {},
    answerHistory: {},
    visits: {},
    variables: {
      name: '小智',
      weeklyHours: '5',
      focuses: ['减少干扰', '任务分解', '集中注意力'],
    },
  };
  assert.equal(
    await validateAnswer(
      survey,
      step,
      '方案：小智每周5小时，通过减少干扰、任务分解和集中注意力提升专注度。',
      context,
    ),
    true,
  );
});

test('input defaults are overridden by explicit input values', () => {
  const survey: Survey = {
    initialStep: 'q1',
    steps: [{ id: 'q1', prompt: 'q1' }],
    initialVariables: { internalState: 0 },
    inputs: { topic: { default: '猫' }, style: { required: true } },
  };
  assert.deepEqual(
    resolveInitialVariables(survey, { topic: '狗', style: '简洁' }),
    { internalState: 0, topic: '狗', style: '简洁' },
  );
  assert.throws(() => resolveInitialVariables(survey), /缺少必填输入变量: style/);
  assert.throws(() => resolveInitialVariables(survey, { typo: true }), /未声明的输入变量: typo/);
});

test('runSurvey is driven entirely by an injected in-memory Answerer', async () => {
  const answers = ['invalid', 'A', 'done'];
  const events: string[] = [];
  const survey: Survey = {
    name: 'memory',
    instructions: 'Answer concisely.',
    initialStep: 'choice',
    steps: [
      {
        id: 'choice',
        prompt: 'Choose A.',
        retryPrompt: 'Only A.',
        validateRegex: { pattern: '^A$', flags: '' },
        saveAs: 'choice',
        jumpFn: () => 'finish',
      },
      { id: 'finish', prompt: 'Finish.' },
    ],
  };
  const result = await runSurvey(survey, {
    answerer: {
      name: 'scripted',
      answer(request) {
        assert.equal(request.instructions, 'Answer concisely.');
        return answers.shift()!;
      },
    },
    maxSteps: 4,
    maxRetries: 1,
    onEvent: event => events.push(event.type),
  });

  assert.equal(result.completed, true);
  assert.equal(result.stepCount, 2);
  assert.equal(result.context.variables.choice, 'A');
  assert.ok(events.includes('validationFailed'));
  assert.equal(events.at(-1), 'runEnd');
});

test('runSurvey keeps opaque Answerer responses in later message history', async () => {
  const raw = { providerSpecific: true };
  const survey: Survey = {
    initialStep: 'first',
    steps: [
      { id: 'first', prompt: 'first', jumpFn: () => 'second' },
      { id: 'second', prompt: 'second' },
    ],
  };
  let call = 0;
  const result = await runSurvey(survey, {
    answerer: {
      answer(request) {
        call++;
        if (call === 1) return { text: 'one', raw };
        assert.equal(request.messages.find(message => message.role === 'assistant')?.raw, raw);
        return 'two';
      },
    },
  });
  assert.equal(result.completed, true);
});

test('rememberHistory controls messages and context exposed to Answerer', async () => {
  const survey: Survey = {
    initialStep: 'first',
    initialVariables: { secret: 'state' },
    steps: [
      { id: 'first', prompt: 'first', saveAs: 'firstAnswer', jumpFn: () => 'second' },
      { id: 'second', prompt: 'second' },
    ],
  };

  let remembered = false;
  await runSurvey(survey, {
    answerer: {
      answer(request) {
        if (request.step.id === 'second') {
          remembered = request.messages.length === 3
            && request.context.answers.first === 'one'
            && request.context.variables.firstAnswer === 'one';
        }
        return request.step.id === 'first' ? 'one' : 'two';
      },
    },
  });
  assert.equal(remembered, true);

  let forgotten = false;
  await runSurvey(survey, {
    rememberHistory: false,
    answerer: {
      answer(request) {
        if (request.step.id === 'second') {
          forgotten = request.messages.length === 1
            && Object.keys(request.context.answers).length === 0
            && Object.keys(request.context.variables).length === 0;
        }
        return request.step.id === 'first' ? 'one' : 'two';
      },
    },
  });
  assert.equal(forgotten, true);
});

test('runtime limits belong to RunSurveyOptions', async () => {
  const survey: Survey = {
    initialStep: 'loop',
    steps: [{ id: 'loop', prompt: 'loop', jumpFn: () => 'loop' }],
  };
  const result = await runSurvey(survey, {
    answerer: { answer: () => 'ok' },
    maxSteps: 2,
  });
  assert.equal(result.completed, false);
  assert.match(result.error?.message || '', /最大步骤数 2/);
});

test('optional Node transcript writer records core events', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'agent-survey-'));
  try {
    const transcript = createTranscriptWriter('/surveys/example/survey.ts', directory);
    transcript.write({
      type: 'runStart',
      survey: { name: 'example' },
      rememberHistory: false,
      initialVariables: {},
    });
    transcript.write({
      type: 'answer',
      text: 'A',
      attempt: 0,
      raw: { content: [{ type: 'thinking', thinking: '先检查约束。' }] },
    });
    transcript.write({ type: 'runEnd', status: 'completed', stepCount: 0, context: {} });
    const events = readFileSync(transcript.jsonlPath, 'utf-8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line));
    assert.deepEqual(events.map(event => event.type), ['runStart', 'answer', 'runEnd']);
    const markdown = readFileSync(transcript.markdownPath, 'utf-8');
    assert.match(markdown, /<summary>模型思考<\/summary>/);
    assert.match(markdown, /先检查约束。/);
    assert.match(markdown, /历史记忆: 关闭/);
    assert.match(markdown, /## 问卷完成/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
