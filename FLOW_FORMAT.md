# Flow format

Each step can use at most one validation mechanism and one routing mechanism.

## Answer validation

Use `validateRegex` for regular-expression validation. It has the same
`pattern` and `flags` fields as a regex route, without `target`:

```json
"validateRegex": {
  "pattern": "^[A-C]$",
  "flags": "i"
}
```

Use `validateFn` for validation that depends on variables, answer history, or
other JavaScript logic. It names an ESM export from `flow.js`:

```json
"validateFn": "isUniqueAnswer"
```

```js
export async function isUniqueAnswer(answer, context, step) {
  return !context.variables.answersSeen.includes(answer);
}
```

The function receives the answer, current context, and step definition, and
must return a boolean (or a promise of one). `false` triggers the normal retry
flow. A missing function, thrown error, or non-boolean result stops the flow as
a validation error. If neither validation field is present, the answer is
accepted without validation.

## Regex routing

```ts
type JumpRegexRouter = {
  pattern: string;
  flags: string;
  target: string;
}[];
```

Routes are tested in array order. The first match wins. No match is a flow error.

```json
"jumpRegexRouter": [
  { "pattern": "^A$", "flags": "i", "target": "details" },
  { "pattern": "^B$", "flags": "i", "target": "finish" }
]
```

## Function routing

`jumpFn` names an ESM export from `flow.js`:

```js
export function chooseNext(answer, context, step) {
  return context.variables.items.length < 3 ? 'collect' : 'finish';
}
```

The function can be async and must return a step ID or `null`.

## Variables and templates

- `saveAs`: save the current answer as a scalar variable.
- `appendAs`: append the current answer to an array variable.
- `answers.<stepId>`: latest valid answer for a step.
- `answerHistory.<stepId>`: all valid answers from repeated visits.
- `visits.<stepId>`: number of visits to a step, including the current visit.
- Initial values come from top-level `variables`.

Templates use `{{path.to.value}}` and work in `system_prompt`, `prompt`,
`format_hint`, `retry_prompt`, `validateRegex.pattern`, regex route patterns,
and route targets.

```json
{
  "variables": { "notes": [] },
  "steps": [{
    "id": "details",
    "prompt": "{{name}}，目前已经记录：{{notes}}",
    "appendAs": "notes"
  }]
}
```

`max_steps` defaults to 50 and stops accidental infinite loops.

## Running and run logs

```sh
npm start -- flows/adaptive-planner
```

Every run automatically writes both machine-readable JSONL and readable
Markdown using the same base name:

```text
runs/<flow>-<timestamp>-<pid>.jsonl
runs/<flow>-<timestamp>-<pid>.md
```

Both formats include rendered step prompts, pi assistant responses, validation
failures and retries, accepted answers, context snapshots, routes, errors, and
the final run status.

## User input variables

Declare configurable inputs in `flow.json`. Each input can have a `default`,
can be marked `required`, and can include a human-readable `description`:

```json
{
  "inputs": {
    "topic": {
      "description": "被询问的事物或活动",
      "default": "猫"
    }
  },
  "steps": [{
    "id": "question",
    "prompt": "你喜欢{{topic}}吗？"
  }]
}
```

Override inputs on the command line or with a mounted JSON file:

```sh
npm start -- flows/configurable-survey --var topic=狗
npm start -- flows/configurable-survey --config /mounted/inputs.json
```

The external file is a plain JSON object such as `{ "topic": "逛街" }`.
`--var` can be repeated. Precedence is default, then `--config`, then `--var`.
Unknown input names are rejected to catch configuration mistakes.
