// Deliberately separate from normal CI. Only in-process test fixtures.
export default { test: { include: ["api/test/scale.scenario.ts"], disableConsoleIntercept: true } };
