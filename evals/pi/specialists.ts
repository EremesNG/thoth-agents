export interface SpecialistChoice {
  model: string;
  effort: string;
}

/** Parse THOTH_EVAL_SPECIALISTS: role=provider/model:effort, comma separated. */
export function parseSpecialists(value: string | undefined) {
  const choices = new Map<string, SpecialistChoice>();
  for (const entry of value?.split(',') ?? []) {
    const match = entry
      .trim()
      .match(/^([a-z]+)=([^/\s]+\/[^\s]+):(low|medium|high|xhigh|max)$/);
    if (!match)
      throw new Error(
        `Invalid THOTH_EVAL_SPECIALISTS entry "${entry}"; use role=provider/model:effort`,
      );
    const [, role, model, effort] = match;
    choices.set(`thoth-${role}`, { model, effort });
  }
  return choices;
}

/** Replace both pins in one shipped definition; a missing pin is an error. */
export function chooseSpecialist(definition: string, choice: SpecialistChoice) {
  let text = definition;
  for (const [key, value] of Object.entries(choice)) {
    const line = new RegExp(`^${key}:.*$`, 'm');
    if (!line.test(text)) throw new Error(`Definition has no ${key} pin`);
    text = text.replace(line, () => `${key}: ${JSON.stringify(value)}`);
  }
  return text;
}
