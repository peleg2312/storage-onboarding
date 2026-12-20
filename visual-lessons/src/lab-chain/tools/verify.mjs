import { readFileSync } from "node:fs";
import { verifySources } from "/home/user/ext/visualize/repo/src/evidence/source-proof.mjs";
const ev = JSON.parse(readFileSync(process.argv[2] + "/evidence.json", "utf8"));
const r = verifySources(ev, process.argv[2] + "/.sources");
console.log("passages ok:", r.length);
