import assert from "node:assert/strict";
import { test } from "node:test";
import { OmgrError } from "../src/core.js";
import { errorOf } from "../src/file-engine.js";

test("파일 옵션 오류는 문제의 자리를 경로와 세부 정보에 담는다", () => {
  const error = errorOf("OPTION_INVALID:csv.delimiter");
  assert.ok(error instanceof OmgrError);
  assert.equal(error.code, "OPTION_INVALID");
  assert.equal(error.path, "csv.delimiter");
  assert.deepEqual(error.detail, { detail: "csv.delimiter" });
  const other = errorOf('FILE_TOO_LARGE:{"limit":"rows","at":{"row":4}}');
  assert.equal(other.path, null);
  assert.deepEqual(other.detail, { limit: "rows", at: { row: 4 } });
});
