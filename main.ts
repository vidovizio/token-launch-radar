import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boardIssue, buildModel, parseSnapshot } from "./lib/model.ts";

const TEXT_MAX_BYTES = 65_536;
const MAX_BOARD_BYTES = 8 * 1024 * 1024;
const ROOT = dirname(fileURLToPath(import.meta.url));

function argumentsFrom(argv: string[]): { input: string; output: string } {
  let input = join(process.env.MAKEFUN_INPUT_DIR || "/input", "snapshot.json");
  let output = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--input" || arg === "--output") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a path`);
      if (arg === "--input") input = value;
      else output = value;
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { input: resolve(input), output: resolve(output) };
}

async function hasFiles(directory: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isFile() || (entry.isDirectory() && await hasFiles(path))) return true;
  }
  return false;
}

async function run(): Promise<void> {
  const { input, output } = argumentsFrom(process.argv.slice(2));
  const raw = JSON.parse(await readFile(input, "utf8")) as unknown;
  const snapshot = parseSnapshot(raw);
  const model = buildModel(snapshot);
  const issue = boardIssue(model.rows, snapshot.watchlist);
  if (issue) throw new Error(`Board self-check failed: ${issue}`);

  const board = JSON.stringify({ rows: model.rows }, null, 2);
  if (Buffer.byteLength(board, "utf8") > MAX_BOARD_BYTES) {
    throw new Error("Board self-check failed: board.json exceeds 8 MiB");
  }
  const data = {
    as_of: snapshot.as_of,
    protocols_scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    watchlist: snapshot.watchlist,
    board_size: model.rows.length,
    global_multiple: model.global_multiple,
    validation: model.validation,
    rows: model.rows,
    live: model.live,
  };
  const dataText = `window.RADAR = ${JSON.stringify(data)};\n`;

  await mkdir(output, { recursive: true });
  await writeFile(join(output, "board.json"), `${board}\n`);
  await writeFile(join(output, "data.js"), dataText);

  const dashboardSource = join(ROOT, "dashboard");
  await mkdir(dashboardSource, { recursive: true });
  await rm(join(output, "dashboard"), { recursive: true, force: true });
  await cp(dashboardSource, join(output, "dashboard"), { recursive: true, force: true });

  const screenshotsSource = join(ROOT, "screenshots");
  await mkdir(screenshotsSource, { recursive: true });
  if (!await hasFiles(screenshotsSource)) {
    process.stderr.write("ERROR: screenshots/ is empty; board.json and data.js were written, but screenshots are required.\n");
    process.exitCode = 1;
    return;
  }
  await rm(join(output, "screenshots"), { recursive: true, force: true });
  await cp(screenshotsSource, join(output, "screenshots"), { recursive: true, force: true });

  const { buildDossier } = await import("./vendor/makefun-board.ts");
  const dossier = buildDossier(output, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  });
  await writeFile(join(output, "dossier.json"), dossier);
  const validation = model.validation;
  process.stdout.write(
    `Model validation: ${validation.peer_count} peer records (${validation.scored_peer_count} scored, ` +
    `${validation.unscorable_peer_count} unscorable); k=${validation.chosen_k}, growth weight=${validation.chosen_growth_weight}; ` +
    `median |log10 error|=${validation.median_abs_log10_error.toFixed(4)}; ` +
    `within 2x=${(validation.within_2x_share * 100).toFixed(1)}%; ` +
    `within 5x=${(validation.within_5x_share * 100).toFixed(1)}%.\n`,
  );
}

try {
  await run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`ERROR: ${message}\n`);
  process.exitCode = 1;
}