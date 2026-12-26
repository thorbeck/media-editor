#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const packageRoot = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lockPath = path.join(packageRoot, "package-lock.json");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: packageRoot,
    encoding: "utf8",
    ...options,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
    throw new Error(
      `Command failed: ${command} ${args.join(" ")}${output ? `\n${output}` : ""}`,
    );
  }

  return result.stdout;
}

const npmArguments = [
  "version",
  "patch",
  "--no-git-tag-version",
  "--ignore-scripts",
];

if (process.platform === "win32") {
  run(
    process.env.ComSpec || "cmd.exe",
    ["/d", "/s", "/c", `npm.cmd ${npmArguments.join(" ")}`],
    { stdio: "inherit" },
  );
} else {
  run("npm", npmArguments, { stdio: "inherit" });
}

const filesToStage = ["package.json"];
if (fs.existsSync(lockPath)) {
  filesToStage.push("package-lock.json");
}

run("git", ["add", "--", ...filesToStage], { stdio: "inherit" });
