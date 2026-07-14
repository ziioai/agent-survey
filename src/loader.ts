import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeFunctionDict, validateSurvey } from './core.ts';
import type { FunctionDict, Survey } from './types.ts';

const SURVEY_FILES = ['survey.ts', 'survey.js', 'survey.mjs', 'survey.mts', 'flow.json'];
const FUNCTION_FILES = ['functions.ts', 'functions.js', 'functions.mjs', 'functions.mts'];

export function resolveSurveyPath(inputPath: string): string {
  const resolved = path.resolve(inputPath);
  if (!existsSync(resolved)) throw new Error(`找不到问卷: ${resolved}`);
  if (!statSync(resolved).isDirectory()) return resolved;
  for (const fileName of SURVEY_FILES) {
    const candidate = path.join(resolved, fileName);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`目录中未找到问卷文件，支持: ${SURVEY_FILES.join(', ')}`);
}

async function importModule(filePath: string): Promise<Record<string, unknown>> {
  return import(pathToFileURL(filePath).href) as Promise<Record<string, unknown>>;
}

function getSurveyExport(module: Record<string, unknown>, filePath: string): Survey {
  const survey = module.default ?? module.survey;
  if (!survey || typeof survey !== 'object' || Array.isArray(survey)) {
    throw new Error(`${filePath} 必须 default export Survey，或导出名为 survey 的 Survey`);
  }
  return survey as Survey;
}

function getFunctionDict(module: Record<string, unknown>, filePath: string): FunctionDict {
  const functionDict = module.default ?? module.functionDict;
  if (!functionDict || typeof functionDict !== 'object' || Array.isArray(functionDict)) {
    throw new Error(`${filePath} 必须导出 functionDict 对象`);
  }
  return functionDict as FunctionDict;
}

async function loadJsonSurvey(filePath: string): Promise<Survey> {
  const survey = JSON.parse(readFileSync(filePath, 'utf-8')) as Survey;
  const directory = path.dirname(filePath);
  for (const fileName of FUNCTION_FILES) {
    const candidate = path.join(directory, fileName);
    if (existsSync(candidate)) return mergeFunctionDict(survey, getFunctionDict(await importModule(candidate), candidate));
  }
  return survey;
}

async function loadModuleSurvey(filePath: string): Promise<Survey> {
  const module = await importModule(filePath);
  const survey = getSurveyExport(module, filePath);
  return mergeFunctionDict(survey, module.functionDict as FunctionDict | undefined);
}

export async function loadSurvey(inputPath: string): Promise<Survey> {
  const sourcePath = resolveSurveyPath(inputPath);
  const survey = path.extname(sourcePath).toLowerCase() === '.json'
    ? await loadJsonSurvey(sourcePath)
    : await loadModuleSurvey(sourcePath);
  validateSurvey(survey);
  return survey;
}
