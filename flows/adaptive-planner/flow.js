export function startFocusLoop() {
  return 'focus';
}

export function collectThreeFocuses(_answer, context) {
  return context.variables.focuses.length < 3 ? 'focus' : 'synthesis';
}

export function validateFocus(answer, context) {
  const length = Array.from(answer).length;
  return length >= 2
    && length <= 30
    && !answer.includes('\n')
    && !context.variables.focuses.includes(answer);
}

export function validatePlan(answer, context) {
  if (!answer.startsWith('方案：') || answer.includes('\n')) return false;
  const { name, weeklyHours, focuses } = context.variables;
  const requiredContent = [name, `每周 ${weeklyHours} 小时`, ...focuses];
  return requiredContent.every(value => answer.includes(value));
}

export function validateFeedback(answer) {
  const length = Array.from(answer).length;
  return length >= 2 && length <= 100 && !answer.includes('\n');
}

export function revisePlan(_answer, context) {
  context.variables.revisionCount = (context.variables.revisionCount || 0) + 1;
  return 'synthesis';
}
