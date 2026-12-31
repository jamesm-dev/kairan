/**
 * From SPECS, "Mediator quality bar". Its own file, with no imports, so that the app can read the bar
 * (`mediator/scores.ts`, to offer only the models that met it) without loading the scoring code.
 */
export const BAR = { caught: 0.95, correct: 0.9 };
