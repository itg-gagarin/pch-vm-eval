// Runs when a Claude Code session starts. It prints HANDOFF.md, so Claude reads
// the previous session's handoff before doing anything else.
const fs = require("fs");
const path = require("path");
const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const file = path.join(dir, "HANDOFF.md");
if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, "utf8").slice(0, 9500);
  process.stdout.write("HANDOFF FROM THE PREVIOUS SESSION (read this first, then follow CLAUDE.md section 0):\n\n" + text);
} else {
  process.stdout.write("No HANDOFF.md yet: this is the first session for this app. Start from docs/BRIEF.md and docs/SPEC.md.");
}
