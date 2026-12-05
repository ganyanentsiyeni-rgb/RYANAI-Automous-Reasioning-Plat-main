#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
export function validateProducerInventory({inventory,catalog,readWorkflow}){
 const failures=[];
 if(!inventory||!Number.isInteger(inventory.version)||inventory.version<1||!Array.isArray(inventory.contexts))return ["Invalid release-check producer inventory"];
 const names=inventory.contexts.map(x=>x?.name);
 if(!Array.isArray(catalog)||JSON.stringify(names)!==JSON.stringify(catalog))failures.push("Canonical producer inventory and required-release-checks.json are out of sync");
 const seen=new Set();
 for(const entry of inventory.contexts){
  const {name,workflow,job:jobId,job_name:expectedJobName,matrix,name_template:template}=entry??{};
  if(![name,workflow,jobId,expectedJobName].every(v=>typeof v==="string"&&v.trim())){failures.push("Each producer entry requires non-empty name, workflow, job, and job_name");continue;}
  if(![name,workflow,jobId].every(v=>typeof v==="string"&&v.trim())){failures.push("Each producer entry requires non-empty name, workflow, and job");continue;}
  if(seen.has(name))failures.push(`Duplicate required check context: ${name}`);
  seen.add(name);
  let doc;try{doc=parse(readWorkflow(workflow));}catch(error){failures.push(`Cannot parse producer workflow for "${name}": ${error.message}`);continue;}
  const producer=doc?.jobs?.[jobId];
  if(!producer||typeof producer!=="object"){failures.push(`Producer job "${jobId}" does not exist in ${workflow} for "${name}"`);continue;}
  if(!matrix){const expected=expectedJobName??name;if(typeof producer.name!=="string"||producer.name!==expected||expected!==name)failures.push(`Producer job "${jobId}" name mismatch for "${name}": expected "${name}", found "${producer.name??"(implicit)"}"`);continue;}
  if(typeof matrix.key!=="string"||typeof matrix.value!=="string"||typeof template!=="string"){failures.push(`Matrix producer "${name}" requires matrix.key, matrix.value, and name_template`);continue;}
  if(producer.name!==template||expectedJobName!==name){failures.push(`Producer job name template mismatch for "${name}": expected "${template}", found "${producer.name??"(implicit)"}"`);continue;}
  const m=producer.strategy?.matrix;
  const values=Array.isArray(m?.[matrix.key])?m[matrix.key]:Array.isArray(m?.include)?m.include.map(v=>v?.[matrix.key]).filter(v=>v!==undefined):[];
  if(!values.includes(matrix.value))failures.push(`Matrix value "${matrix.value}" for key "${matrix.key}" is not declared by job "${jobId}" in ${workflow}`);
  const expanded=template.replaceAll(`\u0024{{ matrix.${matrix.key} }}`,matrix.value);
  if(expanded!==name)failures.push(`Expanded producer name "${expanded}" does not match required context "${name}"`);
 }
 if(seen.size!==inventory.contexts.length)failures.push("Required check producer inventory contains duplicate context names");
 return failures;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const inventory=JSON.parse(fs.readFileSync(path.join(root,"scripts/ci/required-release-check-producers.json"),"utf8"));
 const catalog=JSON.parse(fs.readFileSync(path.join(root,"scripts/ci/required-release-checks.json"),"utf8"));
 const failures=validateProducerInventory({inventory,catalog,readWorkflow:w=>fs.readFileSync(path.join(root,w),"utf8")});
 if(failures.length){for(const failure of failures)console.error("::error::"+failure);process.exit(1);}
 console.log(`Validated ${inventory.contexts.length} exact release-check producers against parsed workflow jobs and matrix values.`);
}
