import { readFile } from "node:fs/promises";

export async function readArtifact(name) {
  const file = new URL(`../artifacts/contracts/${name}.sol/${name}.json`, import.meta.url);
  return JSON.parse(await readFile(file, "utf8"));
}
