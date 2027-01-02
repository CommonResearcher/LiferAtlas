import { test } from "node:test";
import assert from "node:assert/strict";
import { routePhoto } from "../functions/api/route-photo.js";

test("Only numeric Macaulay IDs can be requested", async () => {
  for (const id of [null, "", "0", "../123", "https://example.org", "123?size=1"]) {
    assert.equal((await routePhoto(id, () => assert.fail())).status, 400);
  }
});

test("Route photos use a fixed size and reject other media", async () => {
  for (const type of ["image/jpeg", "audio/mpeg", "text/html"]) {
    const result = await routePhoto("1234", (url, options) => {
      assert.equal(url, "https://cdn.download.ams.birds.cornell.edu/api/v1/asset/1234/900");
      assert.equal(options.redirect, "error");
      return new Response("sample", { headers: { "content-type": type } });
    });
    assert.equal(result.status, type === "image/jpeg" ? 200 : 404);
  }
});
