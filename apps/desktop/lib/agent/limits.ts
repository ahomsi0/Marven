// When an agent run ends by itself. There's no limit on how much work it may
// do; these only catch a run that has stopped getting anywhere, or one that has
// gone on so long that the user should say so before it uses more.

/** Model calls in one run before it pauses and waits for the user to say "continue". */
export const PAUSE_AFTER_STEPS = 200;
/** Steps in a row that only repeat earlier ones (a third time or more) before the model is told so. */
export const REPEATS_BEFORE_HINT = 3;
/** Steps without a task list, or without an update to an unfinished one, before the model is reminded of it. */
export const STEPS_BEFORE_LIST_HINT = 5;
/** How often a run without a task list is reminded; after that the model has made up its mind. */
export const MAX_LIST_HINTS = 3;
export const STEPS_BEFORE_STALE_LIST_HINT = 10;
/** Steps in a row that only repeat earlier ones before the run is stopped. */
export const REPEATS_BEFORE_STOP = 8;
