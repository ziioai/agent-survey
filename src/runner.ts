import {
  renderTemplate,
  resolveInitialVariables,
  resolveNextStep,
  saveAnswer,
  validateAnswer,
  validateSurvey,
} from './core.ts';
import type {
  RunSurveyOptions,
  RunSurveyResult,
  Survey,
  SurveyAnswer,
  SurveyContext,
  SurveyEvent,
  SurveyMessage,
  SurveyStep,
} from './types.ts';

function normalizeAnswer(answer: string | SurveyAnswer): SurveyAnswer {
  return typeof answer === 'string' ? { text: answer } : answer;
}

function validationDetails(step: SurveyStep, context: SurveyContext): Record<string, unknown> {
  if (step.validateRegex) {
    return {
      validator: 'validateRegex',
      pattern: renderTemplate(step.validateRegex.pattern, context),
      flags: step.validateRegex.flags,
    };
  }
  if (step.validateFn) return { validator: 'validateFn' };
  if (step.validateFnName) return { validator: 'validateFnName', functionName: step.validateFnName };
  return { validator: null };
}

function routerName(step: SurveyStep): string | null {
  if (step.jumpRegexRouter) return 'jumpRegexRouter';
  if (step.jumpFn) return 'jumpFn';
  if (step.jumpFnName) return 'jumpFnName';
  return null;
}

function renderOptions(
  step: SurveyStep,
  context: SurveyContext,
  random: () => number,
): string {
  if (!step.options) return '';
  const ordered = [...step.options];
  if (step.optionConfig?.shuffle) {
    for (let index = ordered.length - 1; index > 0; index--) {
      const target = Math.floor(random() * (index + 1));
      [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    }
  }
  const labels = step.optionConfig?.labels || ordered.map((_, index) => String.fromCharCode(65 + index));
  context.optionMappings[step.id] = Object.fromEntries(
    ordered.map((option, index) => [labels[index], option.value]),
  );
  return ordered.map((option, index) => `${labels[index]} ${option.text}`).join('\n');
}

export async function runSurvey(survey: Survey, options: RunSurveyOptions): Promise<RunSurveyResult> {
  validateSurvey(survey);
  const maxSteps = options.maxSteps ?? 50;
  const maxRetries = options.maxRetries ?? 3;
  const rememberHistory = options.rememberHistory ?? true;
  const random = options.random ?? Math.random;
  const steps = new Map(survey.steps.map(step => [step.id, step]));
  const context: SurveyContext = {
    answers: {},
    parsedAnswers: {},
    answerHistory: {},
    variables: resolveInitialVariables(survey, options.inputValues),
    visits: {},
    optionMappings: {},
  };
  const messages: SurveyMessage[] = [];
  let currentStepId: string | null = survey.initialStep;
  let stepCount = 0;

  const emit = (event: SurveyEvent): void => options.onEvent?.(event);
  const fail = (error: unknown, stage: string, stepId?: string): RunSurveyResult => {
    const normalized = error instanceof Error ? error : new Error(String(error));
    emit({ type: 'error', stage, stepId, message: normalized.message });
    emit({ type: 'runEnd', status: 'failed', stepCount, context });
    return { completed: false, stepCount, context, error: normalized };
  };

  emit({
    type: 'runStart',
    survey: { name: survey.name, initialStep: survey.initialStep },
    answerer: options.answerer.name,
    rememberHistory,
    initialVariables: context.variables,
  });

  while (currentStepId) {
    if (stepCount >= maxSteps) return fail(`已达到最大步骤数 ${maxSteps}`, 'loop', currentStepId);
    const step = steps.get(currentStepId);
    if (!step) return fail(`步骤 "${currentStepId}" 未定义`, 'step', currentStepId);

    stepCount++;
    context.visits[step.id] = (context.visits[step.id] || 0) + 1;
    let prompt: string;
    let instructions: string;
    try {
      const renderedOptions = renderOptions(step, context, random);
      prompt = renderTemplate(step.prompt, context);
      if (renderedOptions) prompt += `\n\n${renderedOptions}`;
      if (step.formatHint) prompt += `\n\n${renderTemplate(step.formatHint, context)}`;
      instructions = renderTemplate(survey.instructions, context);
    } catch (error) {
      return fail(error, 'template', step.id);
    }

    emit({
      type: 'stepStart',
      stepNumber: stepCount,
      stepId: step.id,
      visit: context.visits[step.id],
      instructions,
      prompt,
      context,
    });
    messages.push({ role: 'user', content: prompt });

    let retries = 0;
    let acceptedAnswer: string | undefined;
    while (retries <= maxRetries) {
      let response: SurveyAnswer;
      try {
        const answererMessages = rememberHistory
          ? [...messages]
          : [messages.at(-1)!];
        const answererContext = rememberHistory
          ? context
          : {
              answers: {},
              parsedAnswers: {},
              answerHistory: {},
              variables: {},
              visits: {},
              optionMappings: {},
            };
        response = normalizeAnswer(await options.answerer.answer({
          survey,
          step,
          context: answererContext,
          instructions,
          prompt: messages.at(-1)?.content || prompt,
          messages: answererMessages,
          attempt: retries,
          onStream: options.onAnswerStream
            ? event => options.onAnswerStream?.({ ...event, stepId: step.id, attempt: retries })
            : undefined,
        }));
      } catch (error) {
        return fail(error, 'answerer', step.id);
      }
      if (!response.text) return fail('Answerer 返回了空文本', 'answerer', step.id);

      const answer = response.text.trim();
      messages.push({ role: 'assistant', content: response.text, raw: response.raw });
      emit({ type: 'answer', stepId: step.id, attempt: retries, text: response.text, raw: response.raw });

      let valid: boolean;
      try {
        valid = await validateAnswer(survey, step, answer, context);
      } catch (error) {
        return fail(error, 'validation', step.id);
      }
      if (valid) {
        acceptedAnswer = answer;
        break;
      }

      emit({
        type: 'validationFailed',
        stepId: step.id,
        attempt: retries,
        answer,
        ...validationDetails(step, context),
      });
      if (retries === maxRetries) return fail(`重试 ${maxRetries} 次仍未通过回答校验`, 'validation', step.id);

      retries++;
      let retryPrompt = renderTemplate(step.retryPrompt || '请按要求格式回答。', context);
      if (step.options) {
        const mapping = context.optionMappings[step.id];
        const optionsByValue = new Map(step.options.map(option => [option.value, option.text]));
        const optionText = Object.entries(mapping)
          .map(([label, value]) => `${label} ${optionsByValue.get(value)}`)
          .join('\n');
        retryPrompt += `\n\n${optionText}`;
      }
      emit({ type: 'retryPrompt', stepId: step.id, attempt: retries, prompt: retryPrompt });
      messages.push({ role: 'user', content: retryPrompt });
    }

    if (acceptedAnswer === undefined) return fail('回答未被接受', 'validation', step.id);
    saveAnswer(step, acceptedAnswer, context);
    emit({ type: 'answerAccepted', stepId: step.id, answer: acceptedAnswer, retries, context });

    try {
      currentStepId = await resolveNextStep(survey, step, acceptedAnswer, context);
      if (currentStepId && !steps.has(currentStepId)) throw new Error(`下一步 "${currentStepId}" 未定义`);
      emit({ type: 'route', stepId: step.id, router: routerName(step), target: currentStepId });
    } catch (error) {
      return fail(error, 'route', step.id);
    }
  }

  emit({ type: 'runEnd', status: 'completed', stepCount, context });
  return { completed: true, stepCount, context };
}
