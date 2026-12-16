import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { requireField, validateProject } from "./schema.mjs";
export { POINTS, validateProject } from "./schema.mjs";

export function parseProjectFile(file, bytes) {
  requireField(file.endsWith(".json") && bytes.length <= 65536, "expected a .json file up to 64 KiB");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const project = validateProject(JSON.parse(source));
  requireField(file === project.id + ".json", "filename must match project id");
  return project;
}

export function loadCatalog(directory = fileURLToPath(new URL("./projects/", import.meta.url))) {
  requireField(lstatSync(directory).isDirectory(), "projects must be a regular directory");
  return readdirSync(directory).sort().map(file => {
    try {
      const path = join(directory, file);
      const info = lstatSync(path);
      requireField(info.isFile() && file.endsWith(".json") && info.size <= 65536,
        "expected a regular .json file up to 64 KiB");
      return parseProjectFile(file, readFileSync(path));
    } catch (error) {
      throw new Error(`${file} — ${error.message}`, { cause: error });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const projects = loadCatalog();
  console.log(`Validated ${projects.length} projects, ${projects.filter(p => p.status === "active").length} active`);
}
