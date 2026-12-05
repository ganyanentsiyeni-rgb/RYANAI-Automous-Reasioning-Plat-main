import test from "node:test";
import assert from "node:assert/strict";
import { validateProducerInventory } from "./validate-release-check-producers.mjs";
const wf=(jobs)=>`name: Fixture\non:\n  pull_request:\n    branches: [main]\njobs:\n${jobs}`;
const base=(overrides={})=>({version:1,contexts:[{name:"Codacy Security Scan",workflow:"codacy.yml",job:"codacy-security-scan",job_name:"Codacy Security Scan",...overrides}]});
const base=(overrides={})=>({version:1,contexts:[{name:"Codacy Security Scan",workflow:"codacy.yml",job:"codacy-security-scan",...overrides}]});
const run=(inventory,source,catalog=inventory.contexts.map(x=>x.name))=>validateProducerInventory({inventory,catalog,readWorkflow:()=>source});
test("accepts exact job ID and emitted name",()=>assert.deepEqual(run(base(),wf("  codacy-security-scan:\n    name: Codacy Security Scan\n")),[]));
test("rejects workflow-name false positive when job ID is absent",()=>assert.ok(run(base({job:"codacy"}),wf("  codacy-security-scan:\n    name: Codacy Security Scan\n")).some(x=>x.includes('does not exist'))));
test("validates matrix values and expanded names",()=>{
 const inv={version:1,contexts:[{name:"Scan mcp image",workflow:"x",job:"scan",name_template:"Scan ${{ matrix.image }} image",matrix:{key:"image",value:"mcp"}}]};
 const source=wf("  scan:\n    name: Scan ${{ matrix.image }} image\n    strategy:\n      matrix:\n        include:\n          - image: api\n          - image: mcp\n");
 assert.deepEqual(run(inv,source),[]);
 const absent=wf("  scan:\n    name: Scan ${{ matrix.image }} image\n    strategy:\n      matrix:\n        include:\n          - image: api\n");
 assert.ok(run(inv,absent).some(x=>x.includes('Matrix value "mcp"')));
});
test("rejects expanded matrix context mismatch",()=>{
 const inv={version:1,contexts:[{name:"Scan mcp image",workflow:"x",job:"scan",name_template:"Scan ${{ matrix.image }} image",matrix:{key:"image",value:"api"}}]};
 assert.ok(run(inv,wf("  scan:\n    name: Scan ${{ matrix.image }} image\n    strategy:\n      matrix:\n        image: [api, mcp]\n")).some(x=>x.includes("does not match required context")));
});
test("rejects duplicate contexts and catalog drift",()=>{
 const inv={version:1,contexts:[base().contexts[0],base().contexts[0]]};
 const failures=run(inv,wf("  codacy-security-scan:\n    name: Codacy Security Scan\n"),["Codacy Security Scan"]);
 assert.ok(failures.some(x=>x.includes("Duplicate required check context")));
 assert.ok(failures.some(x=>x.includes("out of sync")));
});

test("rejects an inventory display name that differs from the emitted job name",()=>{
 const inventory=base({job_name:"Wrong Display Name"});
 const failures=run(inventory,wf("  codacy-security-scan:\n    name: Codacy Security Scan\n"));
 assert.ok(failures.some(x=>x.includes("name mismatch")));
});
