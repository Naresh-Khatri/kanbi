import { describe, expect, it } from "vitest";
import {
  buildTaskHaystack,
  parseTaskSearch,
  taskMatchesSearch,
} from "./task-search";

const task = {
  number: 12,
  title: "Fix login redirect",
  description: "<p>Users land on <strong>Café</strong> page &amp; stall</p>",
};
const hay = buildTaskHaystack(task, "KAN", ["Asha Rao", "Bug"]);
const matches = (q: string, t = task) =>
  taskMatchesSearch(
    t,
    buildTaskHaystack(t, "KAN", ["Asha Rao", "Bug"]),
    parseTaskSearch(q, "KAN")!,
  );

describe("task search", () => {
  it("matches ticket ids in any common form", () => {
    for (const q of ["KAN-12", "kan12", "kan 12", "#12", "12"]) {
      expect(matches(q)).toBe(true);
    }
    expect(matches("KAN-1")).toBe(false);
    expect(matches("#120")).toBe(false);
  });

  it("matches all words in any order across fields", () => {
    expect(matches("redirect login")).toBe(true);
    expect(matches("asha bug")).toBe(true);
    expect(matches("login missing")).toBe(false);
  });

  it("ignores html tags, decodes entities and accents", () => {
    expect(matches("strong")).toBe(false);
    expect(matches("cafe")).toBe(true);
    expect(matches("& stall")).toBe(true);
    expect(hay).not.toContain("<p>");
  });

  it("plain numbers also match text", () => {
    expect(matches("404", { ...task, title: "Page shows 404" })).toBe(true);
  });

  it("returns null for blank queries", () => {
    expect(parseTaskSearch("   ", "KAN")).toBeNull();
  });
});
