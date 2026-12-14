// Called after the board or fleet has validated task IDs and active counts.
// Undefined means an older board, null means conflicting assignment data.
globalThis.sphincsAssignmentSlots = function (board) {
  const rows = board.assignment_slots;
  if (rows === undefined) return undefined;
  if (!Array.isArray(rows) || rows.length > board.tasks.length) return null;
  const tasks = new Map(board.tasks.map(t => [t.id,t]));
  const slots = new Map();
  let free = 0, uncapped = 0;
  for (const pair of rows) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [id,count] = pair;
    const task = tasks.get(id);
    if (slots.has(id) || !/^TASK-\d+$/.test(id) || task?.state !== "open" ||
        !Number.isSafeInteger(task.slots) || task.slots < 0 ||
        !Number.isSafeInteger(task.fulfilled) || task.fulfilled < 0 ||
        !Number.isSafeInteger(count) || count < 0 || (count === 0) !== (task.slots === 0)) return null;
    if (count === 0) uncapped++;
    else if (count > task.slots - task.active - task.fulfilled) return null;
    else free += count;
    slots.set(id,count);
  }
  const total = board.assignment_capacity;
  return Number.isSafeInteger(free) && total?.free === free && total.uncapped === uncapped ? slots : null;
};
