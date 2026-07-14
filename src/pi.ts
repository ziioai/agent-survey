import { completeSimple } from '@earendil-works/pi-ai/compat';
import type { Answerer } from './types.ts';

export interface PiAnswererOptions {
  provider?: string;
  model?: string;
  api?: string;
  baseUrl: string;
  maxTokens?: number;
  timeoutMs?: number;
  emptyResponseRetries?: number;
}

export function createPiAnswerer(options: PiAnswererOptions): Answerer {
  const provider = options.provider || 'anthropic';
  const modelId = options.model || 'deepseek-v4-flash';
  const model = {
    id: modelId,
    name: modelId,
    api: options.api || 'anthropic-messages',
    provider,
    baseUrl: options.baseUrl,
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: options.maxTokens || 4096,
  };

  return {
    name: `${provider}/${modelId}`,
    async answer(request) {
      const emptyResponseRetries = options.emptyResponseRetries ?? 1;
      for (let attempt = 0; attempt <= emptyResponseRetries; attempt++) {
        const response = await completeSimple(
          model as any,
          {
            systemPrompt: request.instructions,
            messages: request.messages.map(message => (
              message.role === 'assistant' && message.raw
                ? message.raw
                : { role: message.role, content: message.content, timestamp: Date.now() }
            )) as any,
          },
          { timeoutMs: options.timeoutMs ?? 120_000, maxRetries: 0 },
        );
        if (response.stopReason === 'error' || response.stopReason === 'aborted') {
          throw new Error(response.errorMessage || `pi 调用失败: ${response.stopReason}`);
        }
        const text = response.content
          .filter(part => part.type === 'text')
          .map(part => part.text)
          .join('');
        if (text) return { text, raw: response };
      }
      throw new Error(`pi 连续 ${emptyResponseRetries + 1} 次响应中没有文本内容`);
    },
  };
}
