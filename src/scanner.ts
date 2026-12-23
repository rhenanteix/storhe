import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Scanner seguro do projeto de origem.
 *
 * Regras inegociáveis:
 * - Nunca lê .env (nem variantes): segredo do cliente não entra no processo.
 * - Ignora vendor/, node_modules/, .git/ e pastas de build/cache.
 * - Limita quantidade e tamanho de arquivos lidos.
 * - Nunca executa código do cliente: só lê texto.
 */

export const MAX_FILES = 2000;
export const MAX_FILE_BYTES = 512 * 1024;

const IGNORED_DIRS = new Set([
  "vendor",
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "coverage",
  "storage",
  "cache",
  "__pycache__",
]);

const READABLE_EXTENSIONS = [
  ".php",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".vue",
  ".json",
  ".sql",
  ".css",
  ".scss",
  // Templates Angular (templateUrl) e HTML de vitrine.
  ".html",
];

export interface ScannedFile {
  /** Caminho relativo, com barras normais. */
  path: string;
  content: string;
}

export interface ScanResult {
  files: ScannedFile[];
  skipped: number;
  warnings: string[];
}

function isEnvFile(name: string): boolean {
  return name === ".env" || name.startsWith(".env.");
}

function isReadable(name: string): boolean {
  const lower = name.toLowerCase();
  // composer.lock/package-lock são enormes e não trazem sinal novo.
  if (lower === "composer.lock" || lower === "package-lock.json" || lower === "yarn.lock" || lower === "pnpm-lock.yaml") {
    return false;
  }
  return READABLE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function scanProject(root: string): ScanResult {
  const files: ScannedFile[] = [];
  const warnings: string[] = [];
  let skipped = 0;
  let truncated = false;

  const walk = (dir: string): void => {
    if (truncated) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      warnings.push(`Não foi possível ler a pasta ${relative(root, dir) || "."}`);
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) {
          skipped += 1;
          continue;
        }
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isEnvFile(entry.name)) {
        skipped += 1;
        continue;
      }
      if (!isReadable(entry.name)) {
        skipped += 1;
        continue;
      }
      if (files.length >= MAX_FILES) {
        truncated = true;
        warnings.push(
          `Limite de ${MAX_FILES} arquivos atingido; análise parcial. Rode por módulo ou aumente o limite com revisão.`,
        );
        return;
      }
      let size = 0;
      try {
        size = statSync(full).size;
      } catch {
        skipped += 1;
        continue;
      }
      if (size > MAX_FILE_BYTES) {
        skipped += 1;
        warnings.push(`Arquivo grande ignorado (>${MAX_FILE_BYTES} bytes): ${relative(root, full).split(sep).join("/")}`);
        continue;
      }
      try {
        const content = readFileSync(full, "utf8");
        files.push({ path: relative(root, full).split(sep).join("/"), content });
      } catch {
        skipped += 1;
      }
    }
  };

  walk(root);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, skipped, warnings };
}
