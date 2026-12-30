// Keep the notices in the static site even when dist/ is deployed on its own.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
for (const file of ["LICENSE", "TERMS.md"]) {
  copyFileSync(join(root, "..", file), join(dist, file));
}

// VexFlow and Bravura have a separate public/notation-notices.txt.
// The optional sample bank ships its own notice alongside the MP3 files.
const notices = [];
for (const name of ["react", "react-dom", "scheduler", "idb", "lucide-react", "midi-file", "tailwindcss"]) {
  const dir = join(root, "node_modules", name);
  const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const file = name === "midi-file" ? "LICENSE.md" : "LICENSE";
  notices.push(name + " " + version + "\n\n" + readFileSync(join(dir, file), "utf8"));
}
writeFileSync(join(dist, "third-party-notices.txt"), notices.join("\n\n"));
