import nextEnv from "@next/env";
import { readDemoSnapshot } from "./demo-snapshot.mjs";

nextEnv.loadEnvConfig(process.cwd());
readDemoSnapshot();
