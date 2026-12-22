import { UserRole, type User } from "@prisma/client";
import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from "obscenity";

export const OFFENSIVE_MESSAGE = "Please remove the offensive language.";

const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

type Text = string | string[] | null | undefined;

/**
 * The first field of `next` that has text, differs from `current` and trips
 * the filter. Only plain USERs are checked; trusted people and admins curate.
 * Comparing with `current` keeps an old row editable when its text is untouched.
 * shortcut: a word list, so it misses creative spellings; the reports queue is the backstop.
 */
export function offensiveField(user: Pick<User, "role">, next: Record<string, Text>, current: Record<string, Text> = {}): string | null {
  if (user.role !== UserRole.USER) return null;
  const same = (a: Text, b: Text) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const [field, value] of Object.entries(next)) {
    if (value == null || same(value, current[field])) continue;
    if ([value].flat().some((text) => matcher.hasMatch(text))) return field;
  }
  return null;
}
