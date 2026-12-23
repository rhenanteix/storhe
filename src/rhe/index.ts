/**
 * Linguagem .rhe — a Store IR legível e editável por humano.
 * Declarativa (tipo Terraform/Prisma), sem loops nem funções por desenho:
 * descreve a loja, compila para a Store IR JSON que os geradores consomem,
 * e qualquer IR descompila de volta para .rhe canônico.
 */
export { compileRhe, checkRhe, CONDITION_FIELDS, type CompileOptions } from "./compile";
export { decompileToRhe, type DecompileOptions } from "./decompile";
export { parseRhe, RheError, type RheFile, type RheStmt, type RheExpr } from "./parser";
