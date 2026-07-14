export type MaybePromise<T> = T | Promise<T>;
export type SurveyVariables = Record<string, any>;

export interface SurveyContext {
  answers: Record<string, string>;
  parsedAnswers: Record<string, unknown>;
  answerHistory: Record<string, string[]>;
  variables: SurveyVariables;
  visits: Record<string, number>;
  optionMappings: Record<string, Record<string, string>>;
}

export type Json5FieldType = 'string' | 'number' | 'boolean' | 'object' | 'array';

export interface Json5AnswerFormat {
  type: 'json5';
  fields?: Record<string, Json5FieldType>;
}

export interface SurveyOption {
  value: string;
  text: string;
}

export interface SurveyOptionConfig {
  shuffle?: boolean;
  labels?: string[];
}

export interface RegexRule {
  pattern: string;
  flags: string;
}

export interface JumpRegexRoute extends RegexRule {
  target: string;
}

export type JumpFn = (
  answer: string,
  context: SurveyContext,
  step: SurveyStep,
) => MaybePromise<string | null>;

export type ValidateFn = (
  answer: string,
  context: SurveyContext,
  step: SurveyStep,
) => MaybePromise<boolean>;

export type SurveyFunction = (
  answer: string,
  context: SurveyContext,
  step: SurveyStep,
) => MaybePromise<unknown>;

export type FunctionDict = Record<string, SurveyFunction>;

export interface SurveyInputDefinition {
  description?: string;
  default?: unknown;
  required?: boolean;
}

export interface SurveyStep {
  id: string;
  prompt: string;
  formatHint?: string;
  retryPrompt?: string;
  answerFormat?: Json5AnswerFormat;
  options?: SurveyOption[];
  optionConfig?: SurveyOptionConfig;
  validateRegex?: RegexRule;
  validateFn?: ValidateFn;
  validateFnName?: string;
  jumpRegexRouter?: JumpRegexRoute[];
  jumpFn?: JumpFn;
  jumpFnName?: string;
  saveAs?: string;
  appendAs?: string;
  [key: string]: unknown;
}

export interface Survey {
  name?: string;
  description?: string;
  instructions?: string;
  initialStep: string;
  steps: SurveyStep[];
  initialVariables?: SurveyVariables;
  inputs?: Record<string, SurveyInputDefinition>;
  functionDict?: FunctionDict;
}

export interface SurveyMessage {
  role: 'user' | 'assistant';
  content: string;
  raw?: unknown;
}

export interface SurveyAnswer {
  text: string;
  raw?: unknown;
}

export type AnswerStreamEvent =
  | { type: 'thinkingStart' }
  | { type: 'thinkingDelta'; delta: string }
  | { type: 'thinkingEnd' }
  | { type: 'textStart' }
  | { type: 'textDelta'; delta: string }
  | { type: 'textEnd' };

export interface SurveyAnswerRequest {
  survey: Survey;
  step: SurveyStep;
  context: SurveyContext;
  instructions: string;
  prompt: string;
  messages: readonly SurveyMessage[];
  attempt: number;
  onStream?: (event: AnswerStreamEvent) => void;
}

export interface Answerer {
  name?: string;
  answer(request: SurveyAnswerRequest): MaybePromise<string | SurveyAnswer>;
}

export interface SurveyEvent {
  type: string;
  [key: string]: unknown;
}

export interface RunSurveyOptions {
  answerer: Answerer;
  inputValues?: SurveyVariables;
  maxSteps?: number;
  maxRetries?: number;
  rememberHistory?: boolean;
  random?: () => number;
  onEvent?: (event: SurveyEvent) => void;
  onAnswerStream?: (event: AnswerStreamEvent & { stepId: string; attempt: number }) => void;
}

export interface RunSurveyResult {
  completed: boolean;
  stepCount: number;
  context: SurveyContext;
  error?: Error;
}
