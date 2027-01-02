import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/usage.js";

test("Only daily country and action totals are retained", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const env = { USAGE_DB: { prepare(sql) {
    return { bind: (...args) => ({run:()=>sqlite.prepare(sql).run(...args)}),
      run:()=>sqlite.prepare(sql).run() };
  }}};
  const call = async (event, country, origin="https://test.local", method="POST") => {
    const request = new Request("https://test.local/api/usage", {method, headers:{origin,"X-Atlas-Event":event}});
    request.cf = {country};
    return (await onRequest({request,env})).status;
  };
  assert.equal(await call("routes","KR"),204);
  assert.equal(await call("routes","KR"),204);
  assert.equal(await call("route_save","KR"),204);
  assert.equal(await call("route_save","US"),204);
  assert.equal(await call("route_save",undefined),204);
  assert.equal(await call("custom","KR"),400);
  assert.equal(await call("routes","KR","https://another.site"),400);
  assert.equal(await call("routes","KR","https://test.local","GET"),400);
  const day = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const rows = sqlite.prepare("SELECT * FROM usage_daily ORDER BY country,event").all();
  assert.deepEqual(rows.map(r=>Object.values(r)),[
    [day,"KR","route_save",1],[day,"KR","routes",2],[day,"US","route_save",1],[day,"XX","route_save",1],
  ]);
  for (const event of ["route_generate", "route_share"]) {
    assert.equal(await call(event, "KR"), 204);
    assert.equal(sqlite.prepare("SELECT count FROM usage_daily WHERE event=? AND country='KR'").get(event).count, 1);
  }
  sqlite.close();
});
