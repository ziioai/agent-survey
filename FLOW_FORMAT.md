# Survey format

`Survey` is a questionnaire definition, not a model or execution configuration.

```ts
interface Survey {
  name?: string;
  description?: string;
  instructions?: string;
  initialStep: string;
  steps: SurveyStep[];
  initialVariables?: Record<string, unknown>;
  inputs?: Record<string, SurveyInputDefinition>;
  functionDict?: FunctionDict;
}
```

Provider, model, API credentials, token limits, timeouts, retry counts, maximum
steps, logging, and process behavior belong to `Answerer` or
`RunSurveyOptions`.

## TypeScript and JavaScript

Module surveys default-export the complete object. Real functions go directly
in `validateFn` and `jumpFn`:

```ts
import type { Survey } from 'agent-survey';

const survey = {
  name: 'Example',
  initialStep: 'question',
  steps: [{
    id: 'question',
    prompt: 'Enter a short answer.',
    validateFn: answer => answer.length <= 20,
    jumpFn: () => null,
  }],
} satisfies Survey;

export default survey;
```

Both functions receive `(answer, context, step)`. `validateFn` returns boolean
or `Promise<boolean>`. `jumpFn` returns the next step ID, `null`, or a promise.

## JSON and functionDict

JSON uses function names because it cannot contain functions:

```json
{
  "initialStep": "question",
  "steps": [{
    "id": "question",
    "prompt": "Enter a short answer.",
    "validateFnName": "isShort",
    "jumpFnName": "finish"
  }]
}
```

A sibling `functions.ts` or `functions.js` exports the dictionary:

```ts
import type { FunctionDict } from 'agent-survey';

export const functionDict = {
  isShort: answer => answer.length <= 20,
  finish: () => null,
} satisfies FunctionDict;

export default functionDict;
```

The loader attaches it as `Survey.functionDict` before checking references.
Programmatic callers may put `functionDict` directly on the Survey.

## SurveyStep

```ts
interface SurveyStep {
  id: string;
  prompt: string;
  formatHint?: string;
  retryPrompt?: string;

  validateRegex?: { pattern: string; flags: string };
  validateFn?: ValidateFn;
  validateFnName?: string;

  jumpRegexRouter?: JumpRegexRoute[];
  jumpFn?: JumpFn;
  jumpFnName?: string;

  saveAs?: string;
  appendAs?: string;
}
```

A step may use at most one validation mechanism and one routing mechanism.
With no validator, the answer is accepted. With no router, the Survey ends.

Regex routes are checked in order:

```json
"jumpRegexRouter": [
  { "pattern": "^A$", "flags": "i", "target": "details" },
  { "pattern": "^B$", "flags": "i", "target": "finish" }
]
```

## Context and templates

- `saveAs` saves an answer to `context.variables`.
- `appendAs` appends an answer to an array in `context.variables`.
- `answers.<stepId>` is the latest valid answer.
- `answerHistory.<stepId>` contains all valid answers for repeated visits.
- `visits.<stepId>` is the visit count including the current visit.
- `initialVariables` initializes internal Survey state.

Templates use `{{path.to.value}}` in `instructions`, `prompt`, `formatHint`,
`retryPrompt`, `validateRegex.pattern`, regex route patterns, and targets.

## External inputs

`inputs` declares values supplied by the caller:

```json
{
  "inputs": {
    "topic": {
      "description": "被询问的事物或活动",
      "default": "猫"
    }
  }
}
```

Library callers pass them through `RunSurveyOptions.inputValues`. The CLI
merges `--config` first and then repeated `--var` overrides:

```sh
pnpm start flows/configurable-survey --var topic=狗
```

Unknown input names are rejected.

## Runtime

The core runner is infrastructure-neutral:

```ts
await runSurvey(survey, {
  answerer,
  inputValues,
  maxSteps: 50,
  maxRetries: 3,
  rememberHistory: true,
  onEvent,
});
```

`rememberHistory` defaults to `true`. When it is `false`, each Answerer request
contains only the current user prompt and an empty context view. The runner's
private context is unaffected, so validators, routers, saved answers, and final
results still work normally. Explicit values rendered into a prompt remain
visible; the switch controls automatic history exposure.

`Answerer` receives the rendered instructions, prompt, message history, current
step, and context. `onEvent` can drive logs, a UI, metrics, or transcripts
without coupling those concerns to the Survey.

The repository's `flows/poem-memory` Survey uses this mode to ask for a poem
title and then four individual lines without echoing any previous answer.
