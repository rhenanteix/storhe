import type { ScannedFile } from "../scanner";
import type {
  DesignTokens,
  Dimension,
  HumanQuestion,
  IrCodeUnit,
  IrIntegration,
  IrModel,
  IrPage,
  IrRoute,
  IrSection,
  IrTable,
  RuleIntent,
} from "../store-ir-v1";

/**
 * SDK de leitores da Sto**rhe**.
 *
 * Todo leitor é um plugin com o mesmo contrato, independente da linguagem em
 * que ele próprio é escrito:
 * 1. declara capacidades por dimensão (backend/frontend/dados);
 * 2. recebe os arquivos já escaneados com segurança (sem .env, sem executar
 *    código do cliente);
 * 3. devolve um fragmento de Store IR com evidência arquivo:linha e
 *    confiança por item;
 * 4. confiança baixa em item crítico vira pergunta para humano.
 *
 * Hoje os leitores Laravel/Blade são TypeScript determinístico. O worker PHP
 * com AST (nikic/php-parser) pluga depois implementando esta mesma interface
 * — por exemplo via processo isolado que recebe os arquivos e devolve o
 * fragmento em JSON — sem tocar no núcleo, nos geradores ou na IR.
 */

export interface ReaderCapability {
  dimension: Dimension;
  /** Ex.: "php", "laravel", "blade", "css", "mysql". */
  technology: string;
  /** O que o leitor extrai, em pt-BR, para o relatório. */
  extracts: string[];
  /** Profundidade honesta: heurística textual × AST nativa. */
  depth: "heuristica-textual" | "ast-nativa" | "schema-real";
}

export interface ReaderContext {
  files: ScannedFile[];
  projectName: string;
}

/** Fragmento parcial da Store IR v1 que um leitor devolve. */
export interface ReaderFragment {
  routes?: IrRoute[];
  models?: IrModel[];
  tables?: IrTable[];
  codeUnits?: IrCodeUnit[];
  integrations?: IrIntegration[];
  rules?: RuleIntent[];
  pages?: IrPage[];
  sections?: IrSection[];
  tokens?: DesignTokens;
  questions?: HumanQuestion[];
}

export interface StoreReader {
  id: string;
  name: string;
  capabilities: ReaderCapability[];
  /** O leitor se aplica a este projeto? (ex.: existe composer.json Laravel) */
  supports(context: ReaderContext): boolean;
  read(context: ReaderContext): ReaderFragment;
}

/**
 * Registro plugável de leitores. Adicionar uma origem nova (Woo, Django,
 * worker PHP…) é registrar um StoreReader — o núcleo não muda.
 */
export class ReaderRegistry {
  private readonly readers: StoreReader[] = [];

  register(reader: StoreReader): this {
    if (this.readers.some((r) => r.id === reader.id)) {
      throw new Error(`Leitor já registrado: ${reader.id}`);
    }
    if (reader.capabilities.length === 0) {
      throw new Error(`Leitor ${reader.id} sem capacidades declaradas.`);
    }
    this.readers.push(reader);
    return this;
  }

  list(): StoreReader[] {
    return [...this.readers];
  }

  applicable(context: ReaderContext): StoreReader[] {
    return this.readers.filter((r) => r.supports(context));
  }

  runAll(context: ReaderContext): Array<{ reader: StoreReader; fragment: ReaderFragment }> {
    return this.applicable(context).map((reader) => ({
      reader,
      fragment: reader.read(context),
    }));
  }
}

/** Linha 1-based de um índice dentro do conteúdo. */
export function lineAt(content: string, index: number): number {
  let line = 1;
  const limit = Math.min(index, content.length);
  for (let i = 0; i < limit; i += 1) {
    if (content[i] === "\n") line += 1;
  }
  return line;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
