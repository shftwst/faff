// How the unattended run was asked to work through the queue: one ticket at a time, or several at once.

import { Maybe } from "../../kernel/maybe.ts";

export const MODES = ["sequential", "parallel"] as const;

export type Mode = (typeof MODES)[number];

export const parseMode = (text: string): Maybe<Mode> => Maybe.fromNullable(MODES.find((mode) => mode === text));
