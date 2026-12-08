import type { PermissionChange } from '@oriel/contract';

/** What Oriel does when a site asks for something: ask the person, or answer for them. */
export type PermissionChoiceValue = PermissionChange['setting'];

/**
 * The three choices, in the order every control shows them.
 *
 * "Ask" stands between the two answers, and the order is part of what keeps a site from being allowed by the
 * way: a control that moves through the choices one step at a time, as the arrow keys do, gets from "Block" to
 * "Ask" and back without ever resting on "Allow".
 */
export const PERMISSION_CHOICES: readonly {
  readonly value: PermissionChoiceValue;
  readonly label: string;
}[] = [
  { value: 'allow', label: 'Allow' },
  { value: 'ask', label: 'Ask' },
  { value: 'block', label: 'Block' },
];

/** The word a choice is shown with. */
export function choiceLabel(value: PermissionChoiceValue): string {
  return PERMISSION_CHOICES.find((each) => each.value === value)?.label ?? value;
}
