import fs from "node:fs";

export function parseTrustedCheckProducers(inventory) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)
      || inventory.version !== 1 || !Array.isArray(inventory.contexts) || inventory.contexts.length === 0) {
    throw new Error("Invalid trusted producer inventory: expected version 1 with a non-empty contexts array");
  }
  const producers = Object.create(null);
  for (const item of inventory.contexts) {
    if (!item || typeof item.name !== "string" || !item.name.trim()
        || typeof item.workflow !== "string" || !item.workflow.startsWith(".github/workflows/")
        || item.workflow.includes("..") || typeof item.job !== "string" || !item.job.trim()
        || typeof item.job_name !== "string" || !item.job_name.trim()) {
      throw new Error("Trusted producer inventory entries require unique name, workflow path, job identifier and job_name");
    }
    if (Object.hasOwn(producers, item.name)) throw new Error("Duplicate trusted producer context: " + item.name);
    producers[item.name] = { workflow: item.workflow, job: item.job, job_name: item.job_name };
  }
  return producers;
}

export function loadTrustedCheckProducers(producerPath = new URL("./required-release-check-producers.json", import.meta.url)) {
  const inventory = JSON.parse(fs.readFileSync(producerPath, "utf8"));
  return parseTrustedCheckProducers(inventory);
}
