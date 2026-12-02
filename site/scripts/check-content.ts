import { validateContent } from "../src/content/validate";
import { loadContent, missingStills } from "./load-content";

const content = loadContent();
const report = validateContent(content);
const errors = [...report.errors, ...missingStills(content)];

for (const warning of report.warnings) console.warn(`warning: ${warning}`);
for (const error of errors) console.error(`error: ${error}`);

if (errors.length > 0) {
  console.error(`content check failed with ${errors.length} error(s)`);
  process.exit(1);
}
console.log(`content check passed: ${content.sections.length} sections, ${content.sources.length} sources`);
