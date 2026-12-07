import { describe, expect, it } from "vitest";
import { skipReason, splitFiles } from "../src/diff/filter";
import type { PullFile } from "../src/github/pulls";

const file = (filename: string, over: Partial<PullFile> = {}): PullFile => ({
  filename,
  status: "modified",
  additions: 1,
  deletions: 0,
  changes: 1,
  patch: "@@ -1 +1 @@",
  ...over,
});

describe("skipReason", () => {
  it("keeps normal source files", () => {
    expect(skipReason(file("src/index.ts"))).toBe(null);
    expect(skipReason(file("Transitio.Pdf/PdfColor.cs"))).toBe(null);
  });

  it("skips lockfiles, generated, build output and binary files", () => {
    expect(skipReason(file("package-lock.json"))).toBe("lockfile");
    expect(skipReason(file("web/yarn.lock"))).toBe("lockfile");
    expect(skipReason(file("Form1.Designer.cs"))).toBe("generated or binary");
    expect(skipReason(file("src/bin/Debug/app.dll"))).toBe("generated or binary");
    expect(skipReason(file("assets/logo.png"))).toBe("generated or binary");
    expect(skipReason(file("dist/app.min.js"))).toBe("generated or binary");
  });

  it("skips deleted files and files without a patch", () => {
    expect(skipReason(file("src/old.ts", { status: "removed" }))).toBe("deleted");
    expect(skipReason(file("src/big.ts", { patch: undefined }))).toBe("no patch (binary or too large)");
  });
});

describe("splitFiles", () => {
  it("separates reviewable files from skipped ones", () => {
    const { reviewable, skipped } = splitFiles([
      file("src/a.ts"),
      file("package-lock.json"),
      file("src/b.ts", { status: "removed" }),
    ]);
    expect(reviewable.map((f) => f.filename)).toEqual(["src/a.ts"]);
    expect(skipped.map((s) => s.reason)).toEqual(["lockfile", "deleted"]);
  });
});
