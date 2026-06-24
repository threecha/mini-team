import { join } from "node:path";
import { ensureDir, exists, writeText } from "./utils/fs.ts";
import { epicDir, issueDir } from "./paths.ts";
import { projectTemplate, teamRules } from "./templates.ts";

export async function initLedger(root: string): Promise<string[]> {
  const created: string[] = [];
  const dirs = [
    epicDir(root),
    issueDir(root, "open"),
    issueDir(root, "in-progress"),
    issueDir(root, "blocked"),
    issueDir(root, "review"),
    issueDir(root, "closed"),
    join(root, "projects"),
    join(root, "runs"),
    join(root, "contexts"),
    join(root, "agents"),
    join(root, "templates")
  ];

  for (const dir of dirs) {
    await ensureDir(dir);
    created.push(dir);
  }

  const marker = join(root, ".miniteam.yml");
  if (!exists(marker)) {
    await writeText(marker, "version: 1\n");
    created.push(marker);
  }

  const exampleProject = join(root, "projects", "example-project.yml");
  if (!exists(exampleProject)) {
    await writeText(exampleProject, projectTemplate);
    created.push(exampleProject);
  }

  const rules = join(root, "agents", "team-rules.md");
  if (!exists(rules)) {
    await writeText(rules, teamRules);
    created.push(rules);
  }

  return created;
}
