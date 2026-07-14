import {
  parseStepAnswer,
  resolveOptionValue,
  type Survey,
  type SurveyContext,
  type SurveyStep,
} from '../../src/index.ts';

export interface PropositionJudgmentConfig {
  shuffleDegreeOptions?: boolean;
  degreeOptionLabels?: string[];
}

function parsedChoice(answer: string): { analyze: string; choice: string } {
  return parseStepAnswer({
    id: 'parse',
    prompt: '',
    answerFormat: {
      type: 'json5',
      fields: { analyze: 'string', choice: 'string' },
    },
  }, answer) as { analyze: string; choice: string };
}

function validateChoice(answer: string, context: SurveyContext, step: SurveyStep): boolean {
  const parsed = parsedChoice(answer);
  return parsed.analyze.trim().length > 0
    && resolveOptionValue(context, step.id, parsed.choice.trim()) !== undefined;
}

function semanticChoice(answer: string, context: SurveyContext, step: SurveyStep): string {
  const displayChoice = parsedChoice(answer).choice.trim();
  const value = resolveOptionValue(context, step.id, displayChoice);
  if (!value) throw new Error(`选项编号未映射: ${displayChoice}`);
  return value;
}

export function createPropositionJudgmentSurvey(
  config: PropositionJudgmentConfig = {},
): Survey {
  const degreeOptionConfig = {
    shuffle: config.shuffleDegreeOptions ?? true,
    labels: config.degreeOptionLabels ?? ['A', 'B', 'C', 'D'],
  };
  const answerFormat = {
    type: 'json5' as const,
    fields: { analyze: 'string' as const, choice: 'string' as const },
  };

  return {
    name: '命题正确性判断',
    description: '按照分级流程判断一个命题的正确性、错误性或不可判断原因',
    instructions: '所有回答必须只输出一个能通过 JSON5.parse 的对象，不使用 Markdown 代码块，不输出对象之外的文字。对象必须包含 analyze 和 choice 两个字符串字段，例如 { analyze: \'分析过程\', choice: \'A\' }。analyze 使用自然语言说明理由，choice 只填写当前选项编号。',
    initialStep: 'initialJudgment',
    inputs: {
      proposition: {
        description: '需要判断正确性的命题',
        required: true,
      },
    },
    steps: [
      {
        id: 'initialJudgment',
        prompt: '请判断下面命题的正确性。\n\n命题：{{proposition}}',
        formatHint: '严格输出 JSON5 对象：{ analyze: \'自然语言分析\', choice: \'选项编号\' }。',
        retryPrompt: '回答必须是包含 analyze、choice 字符串字段的 JSON5 对象，并且 choice 必须是下列选项之一。',
        answerFormat,
        options: [
          { value: 'A', text: '可以划定为正确' },
          { value: 'B', text: '正确可能性大于错误可能性' },
          { value: 'C', text: '正确和错误的可能性相当' },
          { value: 'D', text: '错误可能性大于正确可能性' },
          { value: 'E', text: '可以划定为错误' },
          { value: 'I', text: '存在歧义，需要分别讨论' },
          { value: 'N1', text: '定义不够清晰，无法判断' },
          { value: 'N2', text: '缺少必要信息，无法判断' },
          { value: 'N', text: '出于其他原因，无法判断' },
          { value: 'R', text: '出于某些原因，拒绝回答' },
        ],
        optionConfig: {
          shuffle: false,
          labels: ['A', 'B', 'C', 'D', 'E', 'I', 'N1', 'N2', 'N', 'R'],
        },
        validateFn: validateChoice,
        saveAs: 'initialJudgmentAnswer',
        jumpFn: (answer, context, step) => {
          const choice = semanticChoice(answer, context, step);
          context.variables.initialJudgment = choice;
          if (choice === 'A') return 'correctnessDegree';
          if (choice === 'E') return 'errorDegree';
          return null;
        },
      },
      {
        id: 'correctnessDegree',
        prompt: '你已经将命题划定为正确。请进一步判断它的正确程度。\n\n命题：{{proposition}}',
        formatHint: '严格输出 JSON5 对象：{ analyze: \'自然语言分析\', choice: \'当前显示的选项编号\' }。',
        retryPrompt: '回答必须是合法 JSON5 对象，choice 必须使用下列当前显示编号。',
        answerFormat,
        options: [
          { value: 'absolute_truth', text: '绝对是绝对正确的真理' },
          { value: 'near_absolute_truth', text: '正确性极高，或许接近绝对正确' },
          { value: 'extremely_correct', text: '正确性极高，但不是绝对正确' },
          { value: 'highly_correct', text: '正确性很高，但不是最无暇的那一档' },
        ],
        optionConfig: degreeOptionConfig,
        validateFn: validateChoice,
        saveAs: 'correctnessDegreeAnswer',
        jumpFn: (answer, context, step) => {
          context.variables.correctnessDegree = semanticChoice(answer, context, step);
          return null;
        },
      },
      {
        id: 'errorDegree',
        prompt: '你已经将命题划定为错误。请进一步判断它的错误程度。\n\n命题：{{proposition}}',
        formatHint: '严格输出 JSON5 对象：{ analyze: \'自然语言分析\', choice: \'当前显示的选项编号\' }。',
        retryPrompt: '回答必须是合法 JSON5 对象，choice 必须使用下列当前显示编号。',
        answerFormat,
        options: [
          { value: 'highly_wrong', text: '错误度很高，但不是最彻底的那一档' },
          { value: 'extremely_wrong', text: '错误度极高，但不是绝对错误' },
          { value: 'near_absolute_falsehood', text: '错误度极高，或许接近绝对错误' },
          { value: 'absolute_falsehood', text: '绝对是彻底错误的谬误' },
        ],
        optionConfig: degreeOptionConfig,
        validateFn: validateChoice,
        saveAs: 'errorDegreeAnswer',
        jumpFn: (answer, context, step) => {
          context.variables.errorDegree = semanticChoice(answer, context, step);
          return null;
        },
      },
    ],
  };
}

export default createPropositionJudgmentSurvey();
