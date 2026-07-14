import JSON5 from 'json5';
import type {
  FunctionDict,
  Survey,
  SurveyContext,
  SurveyFunction,
  SurveyStep,
  SurveyVariables,
} from './types.ts';

function isFieldType(value: unknown, type: string): boolean {
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value != null && typeof value === 'object' && !Array.isArray(value);
  return typeof value === type;
}

export function parseStepAnswer(step: SurveyStep, answer: string): unknown {
  if (!step.answerFormat) return answer;
  if (step.answerFormat.type !== 'json5') throw new Error(`不支持的 answerFormat: ${step.answerFormat.type}`);
  const parsed = JSON5.parse(answer) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON5 回答必须是对象');
  }
  for (const [field, type] of Object.entries(step.answerFormat.fields || {})) {
    if (!Object.hasOwn(parsed, field)) throw new Error(`JSON5 回答缺少字段: ${field}`);
    if (!isFieldType((parsed as Record<string, unknown>)[field], type)) {
      throw new Error(`JSON5 回答字段 ${field} 必须是 ${type}`);
    }
  }
  return parsed;
}

export function resolveOptionValue(
  context: SurveyContext,
  stepId: string,
  label: string,
): string | undefined {
  return context.optionMappings[stepId]?.[label];
}

function getTemplateValue(context: SurveyContext, key: string): unknown {
  const root = {
    ...context.variables,
    answers: context.answers,
    answerHistory: context.answerHistory,
    visits: context.visits,
  };
  return key.split('.').reduce<unknown>((value, part) => {
    if (value == null || typeof value !== 'object') return undefined;
    return (value as Record<string, unknown>)[part];
  }, root);
}

function formatTemplateValue(value: unknown): string {
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) return '(无)';
  if (Array.isArray(value)) return value.join('；');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function renderTemplate(template: string | undefined, context: SurveyContext): string {
  if (!template) return '';
  return template.replace(/{{\s*([A-Za-z_]\w*(?:\.[A-Za-z0-9_]+)*)\s*}}/g, (_, key: string) => {
    const value = getTemplateValue(context, key);
    if (value === undefined) throw new Error(`模板变量 "${key}" 未定义`);
    return formatTemplateValue(value);
  });
}

function assertPlainObject(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} 必须是对象`);
  }
}

function getNamedFunction(survey: Survey, name: string, field: string): SurveyFunction {
  const fn = survey.functionDict?.[name];
  if (typeof fn !== 'function') {
    throw new Error(`${field} 引用的函数 "${name}" 未在 Survey.functionDict 中定义`);
  }
  return fn;
}

export function validateSurvey(survey: Survey): void {
  for (const field of ['provider', 'model', 'maxTokens', 'maxSteps', 'maxRetries']) {
    if (field in survey) throw new Error(`Survey 不得包含 ${field}；它属于运行或 Answerer 配置`);
  }
  if ('system_prompt' in survey || 'initial_step' in survey || 'variables' in survey) {
    throw new Error('Survey 使用旧字段，请改为 instructions、initialStep、initialVariables');
  }
  if (!Array.isArray(survey.steps) || survey.steps.length === 0) {
    throw new Error('Survey.steps 必须是非空数组');
  }
  if (survey.functionDict != null) {
    assertPlainObject(survey.functionDict, 'Survey.functionDict');
    for (const [name, fn] of Object.entries(survey.functionDict)) {
      if (typeof fn !== 'function') throw new Error(`Survey.functionDict.${name} 必须是函数`);
    }
  }

  const ids = new Set<string>();
  for (const step of survey.steps) {
    if (!step.id || ids.has(step.id)) throw new Error(`步骤 id 缺失或重复: ${step.id || '(空)'}`);
    ids.add(step.id);

    for (const field of ['format_hint', 'retry_prompt', 'max_retries', 'save_as', 'append_as']) {
      if (field in step) throw new Error(`步骤 "${step.id}" 使用旧字段 ${field}`);
    }
    if ('jump' in step || 'validate' in step || 'validate_flags' in step) {
      throw new Error(`步骤 "${step.id}" 使用了已废弃字段`);
    }

    if (step.answerFormat != null) {
      if (step.answerFormat.type !== 'json5') {
        throw new Error(`步骤 "${step.id}" 的 answerFormat.type 只支持 json5`);
      }
      for (const [field, type] of Object.entries(step.answerFormat.fields || {})) {
        if (!field || !['string', 'number', 'boolean', 'object', 'array'].includes(type)) {
          throw new Error(`步骤 "${step.id}" 的 answerFormat 字段配置无效`);
        }
      }
    }

    if (step.optionConfig && !step.options) {
      throw new Error(`步骤 "${step.id}" 配置 optionConfig 时必须提供 options`);
    }
    if (step.options != null) {
      if (!Array.isArray(step.options) || step.options.length === 0) {
        throw new Error(`步骤 "${step.id}" 的 options 必须是非空数组`);
      }
      const values = new Set<string>();
      for (const option of step.options) {
        if (!option || typeof option.value !== 'string' || !option.value
          || typeof option.text !== 'string' || !option.text) {
          throw new Error(`步骤 "${step.id}" 的 option 必须包含非空 value、text 字符串`);
        }
        if (values.has(option.value)) throw new Error(`步骤 "${step.id}" 的 option value 重复: ${option.value}`);
        values.add(option.value);
      }
      const labels = step.optionConfig?.labels;
      if (labels) {
        if (labels.length < step.options.length
          || labels.some(label => typeof label !== 'string' || !label)
          || new Set(labels).size !== labels.length) {
          throw new Error(`步骤 "${step.id}" 的 option labels 必须充足、非空且不重复`);
        }
      } else if (step.options.length > 26) {
        throw new Error(`步骤 "${step.id}" 超过 26 个选项时必须配置 labels`);
      }
      if (step.optionConfig?.shuffle != null && typeof step.optionConfig.shuffle !== 'boolean') {
        throw new Error(`步骤 "${step.id}" 的 optionConfig.shuffle 必须是 boolean`);
      }
    }

    const routeFields = ['jumpRegexRouter', 'jumpFn', 'jumpFnName'].filter(field => step[field] != null);
    const validationFields = ['validateRegex', 'validateFn', 'validateFnName'].filter(field => step[field] != null);
    if (routeFields.length > 1) throw new Error(`步骤 "${step.id}" 只能设置一种跳转方式`);
    if (validationFields.length > 1) throw new Error(`步骤 "${step.id}" 只能设置一种校验方式`);

    if (step.jumpRegexRouter != null) {
      if (!Array.isArray(step.jumpRegexRouter) || step.jumpRegexRouter.length === 0) {
        throw new Error(`步骤 "${step.id}" 的 jumpRegexRouter 必须是非空数组`);
      }
      for (const route of step.jumpRegexRouter) {
        if (typeof route.pattern !== 'string'
          || typeof route.flags !== 'string'
          || typeof route.target !== 'string') {
          throw new Error(`步骤 "${step.id}" 的 jumpRegexRouter 项必须包含 pattern、flags、target 字符串`);
        }
        new RegExp(route.pattern, route.flags);
      }
    }
    if (step.jumpFn != null && typeof step.jumpFn !== 'function') {
      throw new Error(`步骤 "${step.id}" 的 jumpFn 必须是函数；名称引用请使用 jumpFnName`);
    }
    if (step.jumpFnName != null) {
      if (typeof step.jumpFnName !== 'string' || !step.jumpFnName) {
        throw new Error(`步骤 "${step.id}" 的 jumpFnName 必须是非空字符串`);
      }
      getNamedFunction(survey, step.jumpFnName, `步骤 "${step.id}" 的 jumpFnName`);
    }

    if (step.validateRegex != null) {
      const validator = step.validateRegex;
      if (!validator || typeof validator !== 'object'
        || typeof validator.pattern !== 'string'
        || typeof validator.flags !== 'string') {
        throw new Error(`步骤 "${step.id}" 的 validateRegex 必须包含 pattern、flags 字符串`);
      }
      new RegExp(validator.pattern, validator.flags);
    }
    if (step.validateFn != null && typeof step.validateFn !== 'function') {
      throw new Error(`步骤 "${step.id}" 的 validateFn 必须是函数；名称引用请使用 validateFnName`);
    }
    if (step.validateFnName != null) {
      if (typeof step.validateFnName !== 'string' || !step.validateFnName) {
        throw new Error(`步骤 "${step.id}" 的 validateFnName 必须是非空字符串`);
      }
      getNamedFunction(survey, step.validateFnName, `步骤 "${step.id}" 的 validateFnName`);
    }
  }

  if (!ids.has(survey.initialStep)) throw new Error(`初始步骤 "${survey.initialStep}" 未定义`);
}

export async function validateAnswer(
  survey: Survey,
  step: SurveyStep,
  answer: string,
  context: SurveyContext,
): Promise<boolean> {
  try {
    parseStepAnswer(step, answer);
  } catch {
    return false;
  }
  if (step.validateRegex) {
    const pattern = renderTemplate(step.validateRegex.pattern, context);
    return new RegExp(pattern, step.validateRegex.flags).test(answer);
  }
  const fn = step.validateFn
    ?? (step.validateFnName
      ? getNamedFunction(survey, step.validateFnName, `步骤 "${step.id}" 的 validateFnName`)
      : undefined);
  if (!fn) return true;
  const result = await fn(answer, context, step);
  if (typeof result !== 'boolean') {
    const label = step.validateFnName ? `校验函数 "${step.validateFnName}"` : `步骤 "${step.id}" 的 validateFn`;
    throw new Error(`${label} 必须返回 boolean`);
  }
  return result;
}

export function saveAnswer(step: SurveyStep, answer: string, context: SurveyContext): void {
  context.answers[step.id] = answer;
  context.parsedAnswers[step.id] = parseStepAnswer(step, answer);
  (context.answerHistory[step.id] ??= []).push(answer);
  if (step.saveAs) context.variables[step.saveAs] = answer;
  if (step.appendAs) (context.variables[step.appendAs] ??= []).push(answer);
}

export async function resolveNextStep(
  survey: Survey,
  step: SurveyStep,
  answer: string,
  context: SurveyContext,
): Promise<string | null> {
  if (step.jumpRegexRouter) {
    for (const route of step.jumpRegexRouter) {
      const pattern = renderTemplate(route.pattern, context);
      if (new RegExp(pattern, route.flags).test(answer)) return renderTemplate(route.target, context);
    }
    throw new Error(`步骤 "${step.id}" 没有匹配回答 "${answer}" 的 jumpRegexRouter`);
  }
  const fn = step.jumpFn
    ?? (step.jumpFnName
      ? getNamedFunction(survey, step.jumpFnName, `步骤 "${step.id}" 的 jumpFnName`)
      : undefined);
  if (!fn) return null;
  const target = await fn(answer, context, step);
  if (target != null && typeof target !== 'string') {
    const label = step.jumpFnName ? `跳转函数 "${step.jumpFnName}"` : `步骤 "${step.id}" 的 jumpFn`;
    throw new Error(`${label} 必须返回 string 或 null`);
  }
  return target == null ? null : renderTemplate(target, context);
}

export function resolveInitialVariables(
  survey: Survey,
  inputValues: SurveyVariables = {},
): SurveyVariables {
  const inputs = survey.inputs || {};
  assertPlainObject(inputs, 'Survey.inputs');
  assertPlainObject(inputValues, '输入值');
  const declaredNames = new Set(Object.keys(inputs));
  const resolved: SurveyVariables = {};

  for (const [name, definition] of Object.entries(inputs)) {
    if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error(`无效的输入变量名: ${name}`);
    assertPlainObject(definition, `输入变量 "${name}"`);
    if (Object.hasOwn(definition, 'default')) resolved[name] = structuredClone(definition.default);
  }
  for (const [name, value] of Object.entries(inputValues)) {
    if (!declaredNames.has(name)) throw new Error(`包含未声明的输入变量: ${name}`);
    resolved[name] = value;
  }
  for (const [name, definition] of Object.entries(inputs)) {
    if (definition.required && !Object.hasOwn(resolved, name)) throw new Error(`缺少必填输入变量: ${name}`);
  }
  return { ...structuredClone(survey.initialVariables || {}), ...resolved };
}

export function mergeFunctionDict(survey: Survey, functionDict: FunctionDict | undefined): Survey {
  if (!functionDict) return survey;
  return { ...survey, functionDict: { ...functionDict, ...survey.functionDict } };
}
