import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const identity = JSON.parse(await fsp.readFile(path.join(root, "harness-identity.json"), "utf8"));
const policy = JSON.parse(await fsp.readFile(path.join(root, "model-policy.json"), "utf8"));
const skill = await fsp.readFile(path.join(root, "skills", "main", "SKILL.md"), "utf8");
if (!/^cgh_[0-9a-f-]{36}$/.test(identity.tracking_id)) throw new Error("invalid harness identity");
if (!policy.base_model || !policy.evolver_model || skill.length < 40) throw new Error("incomplete harness");
process.stdout.write("student harness smoke passed\n");
