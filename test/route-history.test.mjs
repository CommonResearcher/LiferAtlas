import { test } from "node:test";
import assert from "node:assert/strict";
import { updateRouteHistory } from "../src/lib/route-history.ts";

test("route edits retain 50 undo steps and discard redo only after a new change", () => {
  let state = { past: [], present: { hiddenSubIds: [] }, future: [] };
  const step = action => { state = updateRouteHistory(state, action); };
  const hide = id => current => ({ ...current, hiddenSubIds: [...current.hiddenSubIds, id] });
  for (let i = 0; i < 55; i++) step(hide(String(i)));
  for (let i = 0; i < 55; i++) step("undo");
  assert.equal(state.present.hiddenSubIds.length, 5);
  assert.equal(state.future.length, 50);
  step(current => ({ ...current }));
  step("redo");
  assert.equal(state.present.hiddenSubIds.length, 6);
  step(hide("new"));
  step("redo");
  assert.equal(state.present.hiddenSubIds.at(-1), "new");
  assert.equal(state.future.length, 0);
});
