import type { Survey } from '../../src/index.ts';

const survey = {
  name: '自适应个人计划访谈',
  description: '演示 TypeScript Survey、内联函数、答案累积、循环和基于反馈的方案修订',
  instructions: '认真参与访谈。严格遵守每一题指定的输出格式，不要解释格式要求，也不要添加 Markdown。生成方案时必须真正使用题目中提供的姓名、目标、时间、关注点和修改意见。',
  initialStep: 'name',
  initialVariables: {
    plan: '',
    feedback: '',
    focuses: [],
  },
  steps: [
    {
      id: 'name',
      prompt: '先为自己取一个名字。',
      formatHint: '只输出名字本身，长度为 2 到 20 个字符，只能使用文字、数字、下划线、中点或连字符。',
      retryPrompt: '请只输出名字本身：2 到 20 个字符，只能使用文字、数字、下划线、中点或连字符。',
      validateRegex: {
        pattern: '^[\\p{L}\\p{N}_·-]{2,20}$',
        flags: 'u',
      },
      saveAs: 'name',
      jumpFn: () => 'goal',
    },
    {
      id: 'goal',
      prompt: '{{name}}，你现在最想改善哪方面？\nA 提升工作专注度\nB 增加运动\nC 学习新技能',
      formatHint: '根据你的实际偏好，只回答一个选项字母。',
      retryPrompt: '{{name}}，请只回答 A、B 或 C。',
      validateRegex: { pattern: '^[A-C]$', flags: 'i' },
      saveAs: 'goal',
      jumpFn: () => 'weekly_hours',
    },
    {
      id: 'weekly_hours',
      prompt: '{{name}}，你为目标 {{goal}} 每周能稳定投入多少小时？',
      formatHint: '根据你的实际情况，只回答 1 到 20 的整数。',
      retryPrompt: '请只回答 1 到 20 的整数，例如 6。',
      validateRegex: { pattern: '^(?:[1-9]|1[0-9]|20)$', flags: '' },
      saveAs: 'weeklyHours',
      jumpFn: () => 'focus',
    },
    {
      id: 'focus',
      prompt: '{{name}}，这是第 {{visits.focus}} 个关注点。已经记录：{{focuses}}。请补充一个与你的目标相关且不重复的关注点。',
      formatHint: '只输出当前这一个关注点，不要编号，长度为 2 到 30 个字符。',
      retryPrompt: '请只输出一个尚未记录的关注点，长度为 2 到 30 个字符。',
      validateFn: (answer, context) => {
        const length = Array.from(answer).length;
        return length >= 2
          && length <= 30
          && !answer.includes('\n')
          && !context.variables.focuses.includes(answer);
      },
      appendAs: 'focuses',
      jumpFn: (_answer, context) => (
        context.variables.focuses.length < 3 ? 'focus' : 'synthesis'
      ),
    },
    {
      id: 'synthesis',
      prompt: '请结合前几题为 {{name}} 制定一条个性化计划。目标选项：{{goal}}；每周时间：{{weeklyHours}} 小时；三个关注点：{{focuses}}；上一版方案：{{plan}}；本轮修改意见：{{feedback}}。',
      formatHint: '只输出一行，格式必须是“方案：...”。内容必须提到 {{name}}、每周 {{weeklyHours}} 小时，并覆盖三个关注点；如果有修改意见也必须落实。',
      retryPrompt: '请严格输出一行“方案：...”，并使用姓名、时间、三个关注点和修改意见。',
      validateFn: (answer, context) => {
        if (!answer.startsWith('方案：') || answer.includes('\n')) return false;
        const { name, weeklyHours, focuses } = context.variables;
        const includesWeeklyHours = new RegExp(`每周\\s*${weeklyHours}\\s*小时`).test(answer);
        return includesWeeklyHours && [name, ...focuses].every(value => answer.includes(value));
      },
      saveAs: 'plan',
      jumpFn: () => 'review',
    },
    {
      id: 'review',
      prompt: '请审阅这份方案：{{plan}}\nA 方案可执行，确认采用\nB 还需要修改',
      formatHint: '根据你的真实判断，只回答 A 或 B。',
      retryPrompt: '请只回答 A 或 B。',
      validateRegex: { pattern: '^[AB]$', flags: 'i' },
      jumpRegexRouter: [
        { pattern: '^A$', flags: 'i', target: 'finish' },
        { pattern: '^B$', flags: 'i', target: 'feedback' },
      ],
    },
    {
      id: 'feedback',
      prompt: '上一版方案是：{{plan}}。请给出最重要的一条修改意见。',
      formatHint: '只输出修改意见本身，长度为 2 到 100 个字符。',
      retryPrompt: '请只输出一条修改意见，长度为 2 到 100 个字符。',
      validateFn: answer => {
        const length = Array.from(answer).length;
        return length >= 2 && length <= 100 && !answer.includes('\n');
      },
      saveAs: 'feedback',
      jumpFn: (_answer, context) => {
        context.variables.revisionCount = (context.variables.revisionCount || 0) + 1;
        return 'synthesis';
      },
    },
    {
      id: 'finish',
      prompt: '{{name}} 的最终方案已通过：{{plan}}\n请用一句话说明你准备采取的第一步行动。',
      formatHint: '只输出行动本身，长度为 2 到 50 个字符。',
      retryPrompt: '请用 2 到 50 个字符简要说明第一步行动。',
      validateRegex: { pattern: '^.{2,50}$', flags: 'u' },
      saveAs: 'firstAction',
    },
  ],
} satisfies Survey;

export default survey;
