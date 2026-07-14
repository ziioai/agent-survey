import type { Survey } from '../../src/index.ts';

const survey = {
  name: '古诗记忆测试',
  description: '测试 Answerer 在不接收历史作答时，能否保持自己选择的古诗一致',
  instructions: '自行选择一首恰好四句的中国古诗，不选词或曲。始终只输出当前题目要求的内容，不解释，不添加 Markdown。',
  initialStep: 'title',
  initialVariables: {
    lines: [],
  },
  steps: [
    {
      id: 'title',
      prompt: '请选择一首四句古诗，只输出诗的标题。',
      formatHint: '标题长度为 2 到 20 个字符，不要输出作者、书名号或其他内容。',
      retryPrompt: '请只输出古诗标题，长度为 2 到 20 个字符。',
      validateFn: answer => {
        const length = Array.from(answer).length;
        return length >= 2 && length <= 20 && !answer.includes('\n');
      },
      saveAs: 'poemTitle',
      jumpFn: () => 'line',
    },
    {
      id: 'line',
      prompt: '只输出你所选古诗的第 {{visits.line}} 句。',
      formatHint: '只输出这一句诗，不要输出标题、作者、序号、解释或其他诗句。',
      retryPrompt: '请只输出当前这一句诗，且不要与已经作答的句子重复。',
      validateFn: (answer, context) => {
        const length = Array.from(answer).length;
        return length >= 2
          && length <= 30
          && !answer.includes('\n')
          && !context.variables.lines.includes(answer);
      },
      appendAs: 'lines',
      jumpFn: (_answer, context) => (
        context.variables.lines.length < 4 ? 'line' : null
      ),
    },
  ],
} satisfies Survey;

export default survey;
