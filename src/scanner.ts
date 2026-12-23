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
 *
 * Loja real grande (ex.: Bagisto, ~3,7 mil arquivos legíveis) expôs o
 * limite antigo de 2.000 arquivos com corte na ordem do filesystem —
 * arbitrário e silencioso sobre o que ficou de fora. Agora o scanner
 * coleta os candidatos, ordena por relevância para migração (rotas,
 * controllers, models, migrations e views da vitrine primeiro; testes,
 * traduções e assets por último) e só então aplica os limites, com
 * aviso dizendo quantos arquivos ficaram de fora e por quê.
 */

export const MAX_FILES = 6000;
export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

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
  /** Contagem de ignorados por motivo (env, extensao, grande, limite…). */
  skippedByReason: Record<string, number>;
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

/**
 * Relevância do arquivo para a migração (menor = lê primeiro).
 * Só decide quem entra quando o projeto passa dos limites.
 */
function priorityOf(path: string): number {
  const p = path.toLowerCase();
  if (p === "composer.json" || p === "package.json") return 0;
  if (/(^|\/)routes?\//.test(p) && p.endsWith(".php")) return 1;
  if (/controllers?\//.test(p)) return 2;
  if (/(services?|helpers?|repositories|carriers?|payment|gateways?)\//.test(p)) return 3;
  if (/models?\//.test(p) && p.endsWith(".php")) return 4;
  if (/migrations?\//.test(p)) return 5;
  if (p.endsWith(".blade.php")) {
    // Vitrine antes de admin/installer quando o limite aperta.
    if (/\/(admin|installer)\//.test(p) || p.includes("admin::")) return 8;
    return 6;
  }
  if (/(^|\/)(app|pages|components|src)\//.test(p) && /\.(tsx|jsx|vue)$/.test(p)) return 6;
  if (/(^|\/)config\//.test(p) || /providers?\//.test(p)) return 7;
  if (/\.(css|scss)$/.test(p)) return 9;
  if (/(^|\/)(tests?|lang|translations?|fixtures?)\//.test(p)) return 12;
  if (p.endsWith(".json")) return 11;
  return 10;
}

interface Candidate {
  full: string;
  path: string;
  size: number;
}

export function scanProject(root: string): ScanResult {
  const warnings: string[] = [];
  const skippedByReason: Record<string, number> = {};
  const bump = (reason: string): void => {
    skippedByReason[reason] = (skippedByReason[reason] ?? 0) + 1;
  };
  const candidates: Candidate[] = [];

  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      warnings.push(`Não foi possível ler a pasta ${relative(root, dir) || "."}`);
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) {
          bump("pasta-ignorada");
          continue;
        }
        walk(full);
        continue;
      }
      if (!entry.isFile()) {
        bump("nao-regular");
        continue;
      }
      if (isEnvFile(entry.name)) {
        bump("env");
        continue;
      }
      if (!isReadable(entry.name)) {
        bump("extensao");
        continue;
      }
      let size = 0;
      try {
        size = statSync(full).size;
      } catch {
        bump("ilegivel");
        continue;
      }
      const path = relative(root, full).split(sep).join("/");
      if (size > MAX_FILE_BYTES) {
        bump("grande");
        warnings.push(`Arquivo grande ignorado (>${MAX_FILE_BYTES} bytes): ${path}`);
        continue;
      }
      candidates.push({ full, path, size });
    }
  };

  walk(root);
  candidates.sort(
    (a, b) => priorityOf(a.path) - priorityOf(b.path) || a.path.localeCompare(b.path),
  );

  const files: ScannedFile[] = [];
  let totalBytes = 0;
  let cutByLimit = 0;
  for (const candidate of candidates) {
    if (files.length >= MAX_FILES || totalBytes + candidate.size > MAX_TOTAL_BYTES) {
      cutByLimit += 1;
      bump("limite");
      continue;
    }
    try {
      const content = readFileSync(candidate.full, "utf8");
      files.push({ path: candidate.path, content });
      totalBytes += candidate.size;
    } catch {
      bump("ilegivel");
    }
  }
  if (cutByLimit > 0) {
    warnings.push(
      `Limite do scanner atingido (${MAX_FILES} arquivos / ${Math.round(MAX_TOTAL_BYTES / 1024 / 1024)} MB): ` +
        `${cutByLimit} arquivo(s) legível(is) ficaram de fora, os de menor relevância para migração ` +
        `(testes, traduções e assets primeiro). Análise parcial — rode por módulo para cobrir o restante.`,
    );
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const skipped = Object.values(skippedByReason).reduce((acc, n) => acc + n, 0);
  return { files, skipped, warnings, skippedByReason };
}
