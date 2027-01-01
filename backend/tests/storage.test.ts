import { describe, expect, it } from "vitest";
import { preparePostgresStatement } from "../src/storage";

describe("PostgreSQL statement adapter", () => {
  it("numbers SQLite-style positional parameters for PostgreSQL", () => {
    expect(preparePostgresStatement(
      "SELECT * FROM accounts WHERE id = ? OR email = ?",
      2
    )).toBe("SELECT * FROM accounts WHERE id = $1 OR email = $2");
  });

  it("rejects a placeholder count that differs from supplied values", () => {
    expect(() => preparePostgresStatement("SELECT ?", 0))
      .toThrow("SQL expected 1 parameters but received 0");
  });
});
