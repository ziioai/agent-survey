import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runSurvey } from '../src/index.ts';
import {
  CHARACTER_SCHEMA,
  CLASS_SCHEMA,
  RACE_SCHEMA,
  createFantasyCharacterSurvey,
  type CharacterData,
  type ClassData,
  type RaceData,
} from '../flows/fantasy-character/survey.ts';

const character: CharacterData = {
  schemaVersion: '1.0',
  kind: 'character',
  id: 'sera-moonfall',
  name: '塞拉·月坠',
  summary: '以月光剑术守护古林的精灵咒剑士。',
  race: { id: 'moon-elf', name: '月精灵' },
  class: { id: 'spellblade', name: '咒剑士' },
  level: 4,
  alignment: 'neutral-good',
  attributes: {
    strength: 11,
    dexterity: 17,
    constitution: 12,
    intelligence: 15,
    wisdom: 13,
    charisma: 10,
  },
  personality: {
    traits: ['冷静', '好奇'],
    ideal: '知识应当保护生命',
    bond: '守护月影古林',
    flaw: '过度相信古代文献',
  },
  equipment: ['月银细剑', '旅行法术书'],
  backstory: '塞拉在古林遗迹中学会将法术编入剑招。',
};

const race: RaceData = {
  schemaVersion: '1.0',
  kind: 'race',
  id: 'moon-elf',
  name: '月精灵',
  description: '与月光魔力共鸣、世代守护古林的精灵分支。',
  size: 'medium',
  speed: 9,
  lifespan: 700,
  languages: ['通用语', '精灵语'],
  traits: [{ name: '月光视觉', description: '在月光下能清晰辨认远处细节。' }],
};

const characterClass: ClassData = {
  schemaVersion: '1.0',
  kind: 'class',
  id: 'spellblade',
  name: '咒剑士',
  description: '将奥术编入近战剑招的战斗施法者。',
  hitDie: 'd8',
  primaryAttributes: ['dexterity', 'intelligence'],
  savingThrows: ['dexterity', 'intelligence'],
  proficiencies: {
    armor: ['轻甲'],
    weapons: ['细剑'],
    skills: ['奥秘', '杂技'],
  },
  startingFeatures: [{ name: '附魔剑击', description: '用一次攻击释放预先编织的奥术。' }],
};

function createTemporaryCache(): { directory: string; cachePath: string } {
  const directory = mkdtempSync(path.join(tmpdir(), 'fantasy-character-'));
  return { directory, cachePath: path.join(directory, 'catalog.jsonl') };
}

function cacheLines(cachePath: string): unknown[] {
  return readFileSync(cachePath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

test('fantasy character survey creates both missing entities and commits them together', async () => {
  const { directory, cachePath } = createTemporaryCache();
  try {
    const seenSteps: string[] = [];
    const survey = createFantasyCharacterSurvey({ cachePath });
    const result = await runSurvey(survey, {
      inputValues: { characterDescription: '一位守护古林、使用月光剑术的精灵咒剑士' },
      maxRetries: 1,
      answerer: {
        answer(request) {
          seenSteps.push(request.step.id);
          if (request.step.id === 'character') {
            assert.match(request.prompt, /当前已有种族：\(无\)/u);
            assert.ok(request.prompt.includes(CHARACTER_SCHEMA));
            return JSON.stringify(character);
          }
          if (request.step.id === 'race') {
            assert.ok(request.prompt.includes(RACE_SCHEMA));
            if (request.attempt === 0) {
              assert.match(request.prompt, /sera-moonfall/u);
              return JSON.stringify({ ...race, id: 'wrong-race' });
            }
            return JSON.stringify(race);
          }
          assert.equal(request.step.id, 'class');
          assert.ok(request.prompt.includes(CLASS_SCHEMA));
          assert.match(request.prompt, /moon-elf/u);
          return JSON.stringify(characterClass);
        },
      },
    });

    assert.equal(result.completed, true);
    assert.deepEqual(seenSteps, ['character', 'race', 'race', 'class']);
    assert.deepEqual(result.context.variables.bundle, {
      character,
      race,
      class: characterClass,
    });
    assert.deepEqual(cacheLines(cachePath), [race, characterClass]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('fantasy character survey reuses cached race and class without extra questions', async () => {
  const { directory, cachePath } = createTemporaryCache();
  try {
    writeFileSync(cachePath, `${JSON.stringify(race)}\n${JSON.stringify(characterClass)}\n`, 'utf8');
    const survey = createFantasyCharacterSurvey({ cachePath });
    const result = await runSurvey(survey, {
      inputValues: { characterDescription: '月精灵咒剑士' },
      answerer: {
        answer(request) {
          assert.equal(request.step.id, 'character');
          assert.match(request.prompt, /moon-elf \(月精灵\)/u);
          assert.match(request.prompt, /spellblade \(咒剑士\)/u);
          return JSON.stringify(character);
        },
      },
    });

    assert.equal(result.completed, true);
    assert.equal(result.stepCount, 1);
    assert.deepEqual(result.context.variables.bundle, {
      character,
      race,
      class: characterClass,
    });
    assert.deepEqual(cacheLines(cachePath), [race, characterClass]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('fantasy character survey skips race creation when only the class is missing', async () => {
  const { directory, cachePath } = createTemporaryCache();
  try {
    writeFileSync(cachePath, `${JSON.stringify(race)}\n`, 'utf8');
    const seenSteps: string[] = [];
    const survey = createFantasyCharacterSurvey({ cachePath });
    const result = await runSurvey(survey, {
      inputValues: { characterDescription: '月精灵咒剑士' },
      answerer: {
        answer(request) {
          seenSteps.push(request.step.id);
          return JSON.stringify(request.step.id === 'character' ? character : characterClass);
        },
      },
    });

    assert.equal(result.completed, true);
    assert.deepEqual(seenSteps, ['character', 'class']);
    assert.deepEqual(cacheLines(cachePath), [race, characterClass]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
