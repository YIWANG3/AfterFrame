import { describe, expect, it, vi } from "vitest";
import api from "../api";
import { exportDirectory, exportName, exportOptions, inFolder, saveTarget } from "./presets";

vi.mock("../api", () => ({ default: { pickSavePath: vi.fn(), pickDirectory: vi.fn(), prepareExportDirectory: vi.fn() } }));

const preset = { destination: "source", subfolder: "Edits", format: "jpeg", quality: 71 };
const t = (key) => key;

describe("desktop export presets", () => {
  it("gives even an extensionless photo its export suffix", () => {
    expect(exportName("/folder.with.dots/portrait", preset)).toBe("/folder.with.dots/portrait.jpg");
    expect(exportName("photo.v2.tiff", preset)).toBe("photo.v2.jpg");
  });

  it("keeps the tool defaults and the system's cancel result without a preset", async () => {
    const defaults = { defaultPath: "a.png", filters: [] };
    api.pickSavePath.mockResolvedValueOnce(null);
    expect(await saveTarget(null, "/a.png", defaults, t)).toBeNull();
    expect(api.pickSavePath).toHaveBeenLastCalledWith(defaults);
    expect(exportOptions(null)).toEqual({});
  });

  it("asks for the chosen format and quality, and only numbers automatic filenames", async () => {
    const ask = { ...preset, destination: "ask" };
    api.pickSavePath.mockResolvedValueOnce("/output/custom.jpg");
    expect(await saveTarget(ask, "/a.png", { defaultPath: "/a_edited.png" }, t)).toBe("/output/custom.jpg");
    expect(api.pickSavePath).toHaveBeenLastCalledWith({
      defaultPath: "/a_edited.jpg", filters: [{ name: "JPEG", extensions: ["jpg", "jpeg"] }],
    });
    expect(exportOptions(ask)).toEqual({ quality: 71 });
    expect(exportOptions(ask, true)).toEqual({ quality: 71, unique: true });
    expect(exportOptions({ ...preset, format: "png" })).toEqual({ unique: true });
    api.pickDirectory.mockResolvedValueOnce(null);
    expect(await exportDirectory(ask, "/a.png", t)).toBeNull();
    // The dialog is over before the folder is looked at, whose drive may not answer.
    const onAsk = vi.fn();
    api.pickDirectory.mockResolvedValueOnce("/gone");
    api.prepareExportDirectory.mockReturnValueOnce(new Promise(() => {}));
    void exportDirectory(ask, "/a.png", t, { onAsk });
    await vi.waitFor(() => expect(api.prepareExportDirectory).toHaveBeenCalledTimes(1));
    expect(onAsk.mock.calls).toEqual([[true], [false]]);
  });

  it("honours either platform's root and keeps a whole batch in the first source folder", async () => {
    api.prepareExportDirectory.mockResolvedValueOnce("C:\\Edits");
    expect(await saveTarget(preset, "C:\\a.png", { defaultPath: "C:\\a_edited.png" }, t)).toBe("C:\\Edits\\a_edited.jpg");
    expect(api.prepareExportDirectory).toHaveBeenLastCalledWith("C:\\", "Edits");
    expect(inFolder("/", "a.jpg")).toBe("/a.jpg");
    expect(inFolder("\\\\share\\photos\\", "a.jpg")).toBe("\\\\share\\photos\\a.jpg");
  });

  it("never silently redirects an unreachable folder or a bad subfolder", async () => {
    api.prepareExportDirectory.mockResolvedValueOnce(null);
    await expect(exportDirectory({ ...preset, destination: "fixed", folder: "/gone" }, "/a.jpg", t)).rejects.toThrow("exports.unavailable");
    await expect(exportDirectory({ ...preset, subfolder: "../other" }, "/a.jpg", t)).rejects.toThrow("exports.invalid");
  });
});
