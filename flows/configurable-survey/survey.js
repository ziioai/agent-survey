const survey = {
  name: '可配置喜好问卷',
  description: '演示 JavaScript Survey、用户初始输入变量、默认值和外部配置文件',
  instructions: '认真回答这个简单问卷。严格按题目要求，只回答选项字母。',
  initialStep: 'preference',
  inputs: {
    topic: {
      description: '要询问是否喜欢的事物或活动',
      default: '猫',
    },
  },
  steps: [
    {
      id: 'preference',
      prompt: '你喜欢{{topic}}吗？\nA 喜欢\nB 不喜欢',
      formatHint: '只回答 A 或 B。',
      retryPrompt: '请只回答 A 或 B。',
      validateRegex: { pattern: '^[A-B]$', flags: 'i' },
    },
  ],
};

export default survey;
