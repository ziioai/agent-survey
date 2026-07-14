# agent-survey

- [中文文档](README-CN.md)
- Survey and workflow runner powered by `pi-ai`.
- Supports branching, loops, templates, user inputs, validation, retries, and complete transcripts.

## Requirements

- Node.js 20 or later.
- `ANTHROPIC_API_KEY` in `.env` or the environment.
- Anthropic-compatible `baseUrl` in `~/.pi/agent/models.json`.

## Install

- `pnpm install`

## Run

- `npm start -- flows/survey`
- `npm start -- flows/adaptive-planner`
- `npm start -- flows/configurable-survey --var topic=dog`
- `npm start -- flows/configurable-survey --config /mounted/inputs.json`

## User Inputs

- Declare inputs under `flow.inputs`.
- Add `default`, `required`, and `description` as needed.
- Override values with `--config`.
- Override individual values with repeatable `--var key=value` arguments.
- Precedence: default, `--config`, `--var`.
- Unknown input names are rejected.

## Flow Features

- `validateRegex` for regular-expression answer validation.
- `validateFn` for synchronous or asynchronous JavaScript validation.
- `jumpRegexRouter` for ordered regular-expression routing.
- `jumpFn` for synchronous or asynchronous JavaScript routing.
- `saveAs` for scalar variables.
- `appendAs` for accumulated variables.
- `{{variable}}`, `{{answers.stepId}}`, `{{answerHistory.stepId}}`, and `{{visits.stepId}}` templates.
- Dynamic prompts, regex validation patterns, retry prompts, and route targets.
- `max_steps` protection for loops.

## Transcripts

- `runs/<flow>-<timestamp>-<pid>.jsonl` for machine processing.
- `runs/<flow>-<timestamp>-<pid>.md` for reading.
- Markdown includes prompts, answers, model thinking, token usage, retries, routes, variables, errors, and final status.
- JSONL includes complete pi assistant responses and context snapshots.

## Examples

- `flows/survey` demonstrates regex and function routing.
- `flows/adaptive-planner` demonstrates regex/function validation, loops, accumulated answers, synthesis, and revision.
- `flows/configurable-survey` demonstrates default and externally supplied inputs.

## Reference

- [Flow format](FLOW_FORMAT.md)

## Test

- `npm test`
