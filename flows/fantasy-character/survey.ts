import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseStepAnswer,
  type Survey,
  type SurveyContext,
  type SurveyStep,
} from '../../src/index.ts';

const SCHEMA_VERSION = '1.0';
const ATTRIBUTE_NAMES = [
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
] as const;
const ALIGNMENTS = [
  'lawful-good',
  'neutral-good',
  'chaotic-good',
  'lawful-neutral',
  'true-neutral',
  'chaotic-neutral',
  'lawful-evil',
  'neutral-evil',
  'chaotic-evil',
] as const;

type AttributeName = typeof ATTRIBUTE_NAMES[number];
type CatalogEntity = RaceData | ClassData;

export interface EntityReference {
  id: string;
  name: string;
}

export interface CharacterData {
  schemaVersion: '1.0';
  kind: 'character';
  id: string;
  name: string;
  summary: string;
  race: EntityReference;
  class: EntityReference;
  level: number;
  alignment: typeof ALIGNMENTS[number];
  attributes: Record<AttributeName, number>;
  personality: {
    traits: string[];
    ideal: string;
    bond: string;
    flaw: string;
  };
  equipment: string[];
  backstory: string;
}

export interface RaceData {
  schemaVersion: '1.0';
  kind: 'race';
  id: string;
  name: string;
  description: string;
  size: 'small' | 'medium' | 'large';
  speed: number;
  lifespan: number;
  languages: string[];
  traits: Array<{ name: string; description: string }>;
}

export interface ClassData {
  schemaVersion: '1.0';
  kind: 'class';
  id: string;
  name: string;
  description: string;
  hitDie: 'd6' | 'd8' | 'd10' | 'd12';
  primaryAttributes: AttributeName[];
  savingThrows: AttributeName[];
  proficiencies: {
    armor: string[];
    weapons: string[];
    skills: string[];
  };
  startingFeatures: Array<{ name: string; description: string }>;
}

export interface FantasyCharacterBundle {
  character: CharacterData;
  race: RaceData;
  class: ClassData;
}

export interface FantasyCharacterSurveyConfig {
  cachePath?: string;
}

export const CHARACTER_SCHEMA = `{
  schemaVersion: '1.0',
  kind: 'character',
  id: 'lowercase-kebab-case',
  name: '角色名',
  summary: '一句话角色概述',
  race: { id: 'lowercase-kebab-case', name: '种族名' },
  class: { id: 'lowercase-kebab-case', name: '职业名' },
  level: 1到20的整数,
  alignment: 'lawful-good | neutral-good | chaotic-good | lawful-neutral | true-neutral | chaotic-neutral | lawful-evil | neutral-evil | chaotic-evil',
  attributes: { strength: 3到20的整数, dexterity: 3到20的整数, constitution: 3到20的整数, intelligence: 3到20的整数, wisdom: 3到20的整数, charisma: 3到20的整数 },
  personality: { traits: ['至少两项'], ideal: '理想', bond: '羁绊', flaw: '缺点' },
  equipment: ['至少一件装备'],
  backstory: '角色背景'
}`;

export const RACE_SCHEMA = `{
  schemaVersion: '1.0',
  kind: 'race',
  id: '必须与角色 race.id 完全一致',
  name: '必须与角色 race.name 完全一致',
  description: '种族设定',
  size: 'small | medium | large',
  speed: 正整数（米/回合）,
  lifespan: 正整数（年）,
  languages: ['至少一种语言'],
  traits: [{ name: '特性名', description: '规则与叙事效果' }]
}`;

export const CLASS_SCHEMA = `{
  schemaVersion: '1.0',
  kind: 'class',
  id: '必须与角色 class.id 完全一致',
  name: '必须与角色 class.name 完全一致',
  description: '职业设定',
  hitDie: 'd6 | d8 | d10 | d12',
  primaryAttributes: ['strength | dexterity | constitution | intelligence | wisdom | charisma'],
  savingThrows: ['恰好两个且不重复的属性名'],
  proficiencies: { armor: [], weapons: ['至少一项'], skills: ['至少一项'] },
  startingFeatures: [{ name: '特性名', description: '规则与叙事效果' }]
}`;

const DEFAULT_CACHE_PATH = fileURLToPath(new URL('./catalog.jsonl', import.meta.url));
const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

function isIntegerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return Number.isInteger(value) && Number(value) >= minimum && Number(value) <= maximum;
}

function isStringList(value: unknown, minimumLength = 1): value is string[] {
  return Array.isArray(value)
    && value.length >= minimumLength
    && value.every(isNonEmptyString)
    && new Set(value).size === value.length;
}

function isNamedDescriptionList(value: unknown): value is Array<{ name: string; description: string }> {
  return Array.isArray(value)
    && value.length > 0
    && value.every(item => isRecord(item)
      && hasExactKeys(item, ['name', 'description'])
      && isNonEmptyString(item.name)
      && isNonEmptyString(item.description));
}

function isEntityReference(value: unknown): value is EntityReference {
  return isRecord(value)
    && hasExactKeys(value, ['id', 'name'])
    && isId(value.id)
    && isNonEmptyString(value.name);
}

function isAttributeName(value: unknown): value is AttributeName {
  return typeof value === 'string' && (ATTRIBUTE_NAMES as readonly string[]).includes(value);
}

function isAttributeList(value: unknown, length?: number): value is AttributeName[] {
  return Array.isArray(value)
    && (length === undefined ? value.length > 0 : value.length === length)
    && value.every(isAttributeName)
    && new Set(value).size === value.length;
}

function isCharacterData(value: unknown): value is CharacterData {
  if (!isRecord(value) || !hasExactKeys(value, [
    'schemaVersion', 'kind', 'id', 'name', 'summary', 'race', 'class', 'level',
    'alignment', 'attributes', 'personality', 'equipment', 'backstory',
  ])) return false;
  const attributes = value.attributes;
  if (value.schemaVersion !== SCHEMA_VERSION || value.kind !== 'character'
    || !isId(value.id) || !isNonEmptyString(value.name) || !isNonEmptyString(value.summary)
    || !isEntityReference(value.race) || !isEntityReference(value.class)
    || !isIntegerInRange(value.level, 1, 20)
    || typeof value.alignment !== 'string' || !(ALIGNMENTS as readonly string[]).includes(value.alignment)
    || !isRecord(attributes) || !hasExactKeys(attributes, ATTRIBUTE_NAMES)
    || !ATTRIBUTE_NAMES.every(name => isIntegerInRange(attributes[name], 3, 20))
    || !isRecord(value.personality)
    || !hasExactKeys(value.personality, ['traits', 'ideal', 'bond', 'flaw'])
    || !isStringList(value.personality.traits, 2)
    || !isNonEmptyString(value.personality.ideal)
    || !isNonEmptyString(value.personality.bond)
    || !isNonEmptyString(value.personality.flaw)
    || !isStringList(value.equipment)
    || !isNonEmptyString(value.backstory)) return false;
  return true;
}

function isRaceData(value: unknown, reference?: EntityReference): value is RaceData {
  if (!isRecord(value) || !hasExactKeys(value, [
    'schemaVersion', 'kind', 'id', 'name', 'description', 'size', 'speed',
    'lifespan', 'languages', 'traits',
  ])) return false;
  return value.schemaVersion === SCHEMA_VERSION
    && value.kind === 'race'
    && isId(value.id)
    && isNonEmptyString(value.name)
    && isNonEmptyString(value.description)
    && ['small', 'medium', 'large'].includes(String(value.size))
    && isIntegerInRange(value.speed, 1, 100)
    && isIntegerInRange(value.lifespan, 1, 100_000)
    && isStringList(value.languages)
    && isNamedDescriptionList(value.traits)
    && (!reference || (value.id === reference.id && value.name === reference.name));
}

function isClassData(value: unknown, reference?: EntityReference): value is ClassData {
  if (!isRecord(value) || !hasExactKeys(value, [
    'schemaVersion', 'kind', 'id', 'name', 'description', 'hitDie',
    'primaryAttributes', 'savingThrows', 'proficiencies', 'startingFeatures',
  ]) || !isRecord(value.proficiencies)) return false;
  return value.schemaVersion === SCHEMA_VERSION
    && value.kind === 'class'
    && isId(value.id)
    && isNonEmptyString(value.name)
    && isNonEmptyString(value.description)
    && ['d6', 'd8', 'd10', 'd12'].includes(String(value.hitDie))
    && isAttributeList(value.primaryAttributes)
    && isAttributeList(value.savingThrows, 2)
    && hasExactKeys(value.proficiencies, ['armor', 'weapons', 'skills'])
    && isStringList(value.proficiencies.armor, 0)
    && isStringList(value.proficiencies.weapons)
    && isStringList(value.proficiencies.skills)
    && isNamedDescriptionList(value.startingFeatures)
    && (!reference || (value.id === reference.id && value.name === reference.name));
}

function readCatalog(cachePath: string): CatalogEntity[] {
  if (!existsSync(cachePath)) return [];
  const entries = readFileSync(cachePath, 'utf8')
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new Error(`缓存 ${cachePath} 第 ${index + 1} 行不是合法 JSON`);
      }
      if (!isRaceData(value) && !isClassData(value)) {
        throw new Error(`缓存 ${cachePath} 第 ${index + 1} 行不符合种族或职业 Schema`);
      }
      return value;
    });
  for (const kind of ['race', 'class'] as const) {
    const sameKind = entries.filter(entry => entry.kind === kind);
    if (new Set(sameKind.map(entry => entry.id)).size !== sameKind.length
      || new Set(sameKind.map(entry => entry.name)).size !== sameKind.length) {
      throw new Error(`缓存 ${cachePath} 中存在重复的 ${kind} id 或 name`);
    }
  }
  return entries;
}

function findEntity<T extends CatalogEntity>(
  catalog: CatalogEntity[],
  kind: T['kind'],
  reference: EntityReference,
): T | undefined {
  const sameKind = catalog.filter(entry => entry.kind === kind);
  const byId = sameKind.find(entry => entry.id === reference.id);
  const byName = sameKind.find(entry => entry.name === reference.name);
  if (byId && byId.name !== reference.name) return undefined;
  if (byName && byName.id !== reference.id) return undefined;
  return (byId ?? byName) as T | undefined;
}

function referenceHasNoConflict(
  catalog: CatalogEntity[],
  kind: CatalogEntity['kind'],
  reference: EntityReference,
): boolean {
  const sameKind = catalog.filter(entry => entry.kind === kind);
  const byId = sameKind.find(entry => entry.id === reference.id);
  const byName = sameKind.find(entry => entry.name === reference.name);
  return (!byId || byId.name === reference.name) && (!byName || byName.id === reference.id);
}

function describeCatalog(catalog: CatalogEntity[], kind: CatalogEntity['kind']): string {
  const entries = catalog.filter(entry => entry.kind === kind);
  return entries.length === 0
    ? '(无)'
    : entries.map(entry => `${entry.id} (${entry.name})`).join('；');
}

function appendCatalog(cachePath: string, entries: CatalogEntity[]): CatalogEntity[] {
  if (entries.length === 0) return readCatalog(cachePath);
  const current = readCatalog(cachePath);
  const additions: CatalogEntity[] = [];
  for (const entry of entries) {
    const reference = { id: entry.id, name: entry.name };
    if (!referenceHasNoConflict(current, entry.kind, reference)) {
      throw new Error(`缓存中的 ${entry.kind} 与待写入数据发生 id/name 冲突: ${entry.id} (${entry.name})`);
    }
    if (!findEntity(current, entry.kind, reference)) {
      additions.push(entry);
      current.push(entry);
    }
  }
  if (additions.length === 0) return current;
  mkdirSync(path.dirname(cachePath), { recursive: true });
  const oldContent = existsSync(cachePath) ? readFileSync(cachePath, 'utf8') : '';
  const prefix = oldContent.length > 0 && !oldContent.endsWith('\n') ? '\n' : '';
  appendFileSync(cachePath, `${prefix}${additions.map(entry => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
  return current;
}

function parsed<T>(answer: string, step: SurveyStep): T {
  return parseStepAnswer(step, answer) as T;
}

function completeBundle(context: SurveyContext, cachePath: string): void {
  const character = context.variables.character as CharacterData;
  const pending = [context.variables.pendingRace, context.variables.pendingClass]
    .filter((entry): entry is CatalogEntity => isRaceData(entry) || isClassData(entry));
  const catalog = appendCatalog(cachePath, pending);
  const race = findEntity<RaceData>(catalog, 'race', character.race);
  const characterClass = findEntity<ClassData>(catalog, 'class', character.class);
  if (!race || !characterClass) throw new Error('无法为角色解析出一致的种族和职业数据');
  context.variables.race = race;
  context.variables.class = characterClass;
  context.variables.bundle = { character, race, class: characterClass } satisfies FantasyCharacterBundle;
  context.variables.catalogUpdated = pending.map(entry => `${entry.kind}:${entry.id}`);
  delete context.variables.pendingRace;
  delete context.variables.pendingClass;
}

export function createFantasyCharacterSurvey(
  config: FantasyCharacterSurveyConfig = {},
): Survey {
  const cachePath = path.resolve(config.cachePath ?? DEFAULT_CACHE_PATH);
  const catalog = readCatalog(cachePath);
  const existingRaces = describeCatalog(catalog, 'race');
  const existingClasses = describeCatalog(catalog, 'class');

  const characterAnswerFormat = {
    type: 'json5' as const,
    fields: {
      schemaVersion: 'string' as const,
      kind: 'string' as const,
      id: 'string' as const,
      name: 'string' as const,
      summary: 'string' as const,
      race: 'object' as const,
      class: 'object' as const,
      level: 'number' as const,
      alignment: 'string' as const,
      attributes: 'object' as const,
      personality: 'object' as const,
      equipment: 'array' as const,
      backstory: 'string' as const,
    },
  };
  const raceAnswerFormat = {
    type: 'json5' as const,
    fields: {
      schemaVersion: 'string' as const,
      kind: 'string' as const,
      id: 'string' as const,
      name: 'string' as const,
      description: 'string' as const,
      size: 'string' as const,
      speed: 'number' as const,
      lifespan: 'number' as const,
      languages: 'array' as const,
      traits: 'array' as const,
    },
  };
  const classAnswerFormat = {
    type: 'json5' as const,
    fields: {
      schemaVersion: 'string' as const,
      kind: 'string' as const,
      id: 'string' as const,
      name: 'string' as const,
      description: 'string' as const,
      hitDie: 'string' as const,
      primaryAttributes: 'array' as const,
      savingThrows: 'array' as const,
      proficiencies: 'object' as const,
      startingFeatures: 'array' as const,
    },
  };

  return {
    name: '奇幻游戏角色构造器',
    description: '从角色描述生成规范化角色，并按需补齐本地缓存中不存在的种族和职业',
    instructions: '你是奇幻游戏数据设计师。每次只输出当前题目要求的一个 JSON5 对象，不使用 Markdown 代码块，不输出对象之外的说明。所有设定必须尊重用户描述；后续实体必须与第一题角色中的 id、name 和叙事一致。',
    initialStep: 'character',
    inputs: {
      characterDescription: {
        description: '用户提供的奇幻角色自然语言描述',
        required: true,
      },
    },
    initialVariables: {
      existingRaces,
      existingClasses,
    },
    steps: [
      {
        id: 'character',
        prompt: `第一题：创建角色本身的数据。

用户描述：{{characterDescription}}

当前已有种族：{{existingRaces}}
当前已有职业：{{existingClasses}}
如果描述适合已有设定，必须原样复用其 id 和 name；否则创建新的稳定 id 和名称。角色中只引用种族/职业，不要虚构它们的详细规则。

角色 Schema（字段必须完整且不得增加字段）：
${CHARACTER_SCHEMA}`,
        formatHint: '只输出符合上述角色 Schema 的 JSON5 对象。所有 id 使用 lowercase-kebab-case。',
        retryPrompt: `回答不符合角色 Schema，请修正后只输出 JSON5 对象。Schema：
${CHARACTER_SCHEMA}`,
        answerFormat: characterAnswerFormat,
        validateFn: (answer, _context, step) => {
          const character = parsed<unknown>(answer, step);
          return isCharacterData(character)
            && referenceHasNoConflict(catalog, 'race', character.race)
            && referenceHasNoConflict(catalog, 'class', character.class);
        },
        jumpFn: (answer, context, step) => {
          const character = parsed<CharacterData>(answer, step);
          context.variables.character = character;
          context.variables.race = findEntity<RaceData>(catalog, 'race', character.race);
          context.variables.class = findEntity<ClassData>(catalog, 'class', character.class);
          if (!context.variables.race) return 'race';
          if (!context.variables.class) return 'class';
          completeBundle(context, cachePath);
          return null;
        },
      },
      {
        id: 'race',
        prompt: `第二题：角色引用的种族不在本地缓存中，请创建该种族。

第一题角色数据：{{character}}
当前已有种族：{{existingRaces}}
种族的 id 和 name 必须与角色 race 引用完全一致；其他设定要解释并支持角色描述，不得与其背景矛盾。

种族 Schema（字段必须完整且不得增加字段）：
${RACE_SCHEMA}`,
        formatHint: '只输出符合上述种族 Schema 的 JSON5 对象。',
        retryPrompt: `回答不符合种族 Schema，或 id/name 与角色引用不一致。请只输出修正后的 JSON5 对象。Schema：
${RACE_SCHEMA}`,
        answerFormat: raceAnswerFormat,
        validateFn: (answer, context, step) => {
          const race = parsed<unknown>(answer, step);
          const character = context.variables.character as CharacterData;
          return isRaceData(race, character.race);
        },
        jumpFn: (answer, context, step) => {
          const race = parsed<RaceData>(answer, step);
          context.variables.race = race;
          context.variables.pendingRace = race;
          if (!context.variables.class) return 'class';
          completeBundle(context, cachePath);
          return null;
        },
      },
      {
        id: 'class',
        prompt: `第三题：角色引用的职业不在本地缓存中，请创建该职业。

第一题角色数据：{{character}}
已解析的种族数据：{{race}}
当前已有职业：{{existingClasses}}
职业的 id 和 name 必须与角色 class 引用完全一致；属性、熟练项和初始特性要支持第一题角色，并不得与角色或种族设定矛盾。

职业 Schema（字段必须完整且不得增加字段）：
${CLASS_SCHEMA}`,
        formatHint: '只输出符合上述职业 Schema 的 JSON5 对象。',
        retryPrompt: `回答不符合职业 Schema，或 id/name 与角色引用不一致。请只输出修正后的 JSON5 对象。Schema：
${CLASS_SCHEMA}`,
        answerFormat: classAnswerFormat,
        validateFn: (answer, context, step) => {
          const characterClass = parsed<unknown>(answer, step);
          const character = context.variables.character as CharacterData;
          return isClassData(characterClass, character.class);
        },
        jumpFn: (answer, context, step) => {
          const characterClass = parsed<ClassData>(answer, step);
          context.variables.class = characterClass;
          context.variables.pendingClass = characterClass;
          completeBundle(context, cachePath);
          return null;
        },
      },
    ],
  };
}

export default createFantasyCharacterSurvey();
