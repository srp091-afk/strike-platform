#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import process from "node:process";

const VPS_HOST = process.env.VPS_HOST?.trim() || "root@209.38.208.181";
const VPS_DIR = process.env.VPS_DIR?.trim() || "/opt/strike";
const HEALTHCHECK_URL = process.env.DEPLOY_HEALTHCHECK_URL?.trim() || "https://www.strikeplatform.io";
const COMMIT_MESSAGE = process.argv.slice(2).join(" ").trim() || "deploy: update";

function logStep(message) {
  console.log(`\n==> ${message}`);
}

function runGit(args, options = {}) {
  return execFileSync("git", args, {
    encoding: "utf8",
    ...options,
  });
}

function resolveBranch() {
  const envBranch = process.env.DEPLOY_BRANCH?.trim();
  if (envBranch) return envBranch;

  try {
    const current = runGit(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    if (current && current !== "HEAD") return current;
  } catch {
    // Fallback to main if git rev-parse fails.
  }
  return "main";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkSiteHealth() {
  const maxAttempts = 5;
  const retryDelayMs = 2000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = Date.now();
    try {
      const response = await fetch(HEALTHCHECK_URL, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(10_000),
      });
      const latencyMs = Date.now() - startedAt;

      if (response.status < 500) {
        console.log(`Healthcheck OK: ${HEALTHCHECK_URL} -> HTTP ${response.status} (${latencyMs} ms)`);
        return;
      }

      console.warn(
        `Attempt ${attempt}/${maxAttempts}: ${HEALTHCHECK_URL} returned HTTP ${response.status} (${latencyMs} ms)`,
      );
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `Attempt ${attempt}/${maxAttempts}: failed to reach ${HEALTHCHECK_URL} (${latencyMs} ms): ${reason}`,
      );
    }

    if (attempt < maxAttempts) {
      await sleep(retryDelayMs);
    }
  }

  console.error(`Healthcheck failed after ${maxAttempts} attempts for ${HEALTHCHECK_URL}`);
  process.exit(1);
}

async function main() {
  logStep("Checking git working tree");
  const statusOutput = runGit(["status", "--porcelain"]).trim();

  if (statusOutput) {
    logStep(`Staging and committing changes ("${COMMIT_MESSAGE}")`);
    runGit(["add", "-A"], { stdio: "inherit" });
    runGit(["commit", "-m", COMMIT_MESSAGE], { stdio: "inherit" });
  } else {
    console.log("Working tree is clean; skipping commit.");
  }

  const branch = resolveBranch();
  logStep(`Pushing branch "${branch}" to origin`);
  runGit(["push", "origin", branch], { stdio: "inherit" });

  logStep(`Deploying to ${VPS_HOST} (${VPS_DIR})`);
  const remoteCommand = [
    "set -euo pipefail",
    `cd ${VPS_DIR}`,
    "git pull",
    "npm install",
    'PREV="$(cat .next-active 2>/dev/null || echo .next)"',
    'if [ "$PREV" = ".next-a" ]; then TARGET=".next-b"; else TARGET=".next-a"; fi',
    'echo "==> Building into $TARGET (live traffic continues on $PREV)"',
    'NEXT_DIST_DIR="$TARGET" NODE_OPTIONS="--max-old-space-size=4096" npm run build',
    'if [ -d "$PREV/static/chunks" ]; then mkdir -p "$TARGET/static/chunks" && find "$PREV/static/chunks" -maxdepth 1 -type f -mtime -7 -exec cp -n {} "$TARGET/static/chunks/" \\; || true; fi',
    'if [ -d "$PREV/static/media" ]; then mkdir -p "$TARGET/static/media" && find "$PREV/static/media" -maxdepth 1 -type f -mtime -7 -exec cp -n {} "$TARGET/static/media/" \\; || true; fi',
    'printf "%s\\n" "$TARGET" > .next-active',
    'NEXT_DIST_DIR="$TARGET" pm2 restart strike-web --update-env',
    "pm2 save",
    "pm2 status",
  ].join(" && ");

  const sshResult = spawnSync("ssh", [VPS_HOST, remoteCommand], {
    stdio: "inherit",
  });

  if (sshResult.error) {
    console.error(`SSH execution failed: ${sshResult.error.message}`);
    process.exit(1);
  }
  if (sshResult.status !== 0) {
    console.error(`Remote deploy exited with code ${sshResult.status ?? 1}`);
    process.exit(sshResult.status ?? 1);
  }

  logStep(`Verifying ${HEALTHCHECK_URL}`);
  await checkSiteHealth();
  console.log("\nDeploy completed successfully.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
