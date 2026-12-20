import { execFileSync } from "node:child_process";
import { isAbsolute } from "node:path";
import adapter from "@sveltejs/adapter-vercel";
import { sentrySvelteKit } from "@sentry/sveltekit/vite";
import { defineConfig, loadEnv } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { SENTRY_ORG, SENTRY_PROJECT } from "./src/lib/sentry-project.js";

export default defineConfig(({ command, mode }) => {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
  const isHostedBuild = process.env.VERCEL === "1" && Boolean(process.env.VERCEL_DEPLOYMENT_ID);
  const handoffSourceMaps = command === "build" && process.env.SENTRY_MAP_HANDOFF === "true";
  const authToken = command === "build" && isHostedBuild && !handoffSourceMaps
    ? loadEnv(mode, process.cwd(), "").SENTRY_AUTH_TOKEN
    : undefined;

  const vercelAdapter = adapter({ runtime: "nodejs24.x" });
  const buildAdapter = handoffSourceMaps ? {
    ...vercelAdapter,
    async adapt(builder) {
      const cli = process.env.SENTRY_HANDOFF_CLI;
      if (!cli || !isAbsolute(cli)) {
        throw new Error("Missing the verified Sentry CLI for the source-map handoff.");
      }
      execFileSync(cli, ["sourcemaps", "inject", "."], {
        cwd: builder.getServerDirectory(),
        env: { HOME: process.env.RUNNER_TEMP },
        stdio: "inherit",
      });
      await vercelAdapter.adapt(builder);
    },
  } : vercelAdapter;

  return {
    ...(handoffSourceMaps ? { build: { sourcemap: "hidden" } } : {}),
    define: command === "build" ? {
      __SENTRY_DEBUG__: false,
      "import.meta.env.VITE_SENTRY_RELEASE": /^[0-9a-f]{40}$/.test(commit ?? "")
        ? JSON.stringify(commit) : "undefined",
    } : {},
    plugins: [
      sentrySvelteKit({
        org: SENTRY_ORG,
        project: SENTRY_PROJECT,
        authToken,
        autoUploadSourceMaps: Boolean(authToken),
      }),
      sveltekit({
        adapter: buildAdapter,
        inlineStyleThreshold: 50000,
        tracing: { server: true },
      }),
    ],
  };
});
