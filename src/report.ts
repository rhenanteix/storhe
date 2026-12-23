import type { ClassificationKind, MigrationPlan } from "./types";

const KIND_LABEL: Record<ClassificationKind, string> = {
  native: "Nativo do destino (só configurar)",
  "migrate-data": "Migrar como dado",
  "generate-theme": "Recriar no tema/vitrine",
  "generate-app": "Virar app/função",
  "manual-rewrite": "Reescrita/decisão manual",
  discard: "Descartar (destino já tem)",
};

function evidenceList(evidence: Array<{ file: string; detail: string }>): string {
  if (evidence.length === 0) return "—";
  return evidence.map((e) => `\`${e.file}\``).join(", ");
}

/** Relatório Markdown em pt-BR a partir do plano (Store IR + classificações). */
export function renderReport(plan: MigrationPlan): string {
  const dest = plan.target === "shopify" ? "Shopify" : "VTEX";
  const lines: string[] = [];

  lines.push(`# Plano de migração: ${plan.source.projectName} → ${dest}`);
  lines.push("");
  lines.push(
    `Gerado em ${plan.generatedAt} pela Sto**rhe** (Store IR \`${plan.storeIrVersion}\`). ` +
      "Isto é um diagnóstico determinístico a partir do código de origem: **não importa nada ainda** " +
      "e cada item precisa de revisão humana antes de virar projeto.",
  );
  lines.push("");
  lines.push("## Origem detectada");
  lines.push("");
  lines.push(`- Linguagens: ${plan.source.stack.languages.join(", ") || "não detectadas"}`);
  lines.push(`- Frameworks: ${plan.source.stack.frameworks.join(", ") || "não detectados"}`);
  if (plan.source.stack.phpVersion) lines.push(`- PHP (composer.json): ${plan.source.stack.phpVersion}`);
  if (plan.source.stack.nodeVersion) lines.push(`- Node (package.json): ${plan.source.stack.nodeVersion}`);
  lines.push(`- Arquivos analisados: ${plan.source.filesScanned} (ignorados: ${plan.source.filesSkipped})`);
  for (const warning of plan.source.warnings) lines.push(`- ⚠️ ${warning}`);
  lines.push("");

  lines.push("## Resumo");
  lines.push("");
  lines.push("| Destino de cada item | Quantidade |");
  lines.push("| --- | ---: |");
  for (const kind of Object.keys(KIND_LABEL) as ClassificationKind[]) {
    lines.push(`| ${KIND_LABEL[kind]} | ${plan.summary.byClassification[kind]} |`);
  }
  lines.push("");
  lines.push(
    `Esforço humano estimado (heurística, não é orçamento): ` +
      `**${plan.summary.effortHoursEstimate.min}–${plan.summary.effortHoursEstimate.max} horas** ` +
      "de revisão/implementação, fora importação de dados em massa e homologação.",
  );
  lines.push("");

  const inv = plan.inventory;
  lines.push("## Inventário (Store IR)");
  lines.push("");
  lines.push(`- Entidades: ${inv.entities.map((e) => `${e.name} (${e.kind})`).join(", ") || "nenhuma"}`);
  lines.push(`- Rotas: ${inv.routes.length} (${inv.routes.filter((r) => r.area === "storefront").length} de vitrine)`);
  lines.push(`- Views/componentes: ${inv.views.length}`);
  lines.push(`- Regras de negócio detectadas: ${inv.rules.map((r) => r.kind).join(", ") || "nenhuma"}`);
  lines.push(`- Integrações detectadas: ${inv.integrations.map((i) => i.name).join(", ") || "nenhuma"}`);
  lines.push("");

  lines.push("## Classificação item a item");
  lines.push("");
  lines.push("| Item | Categoria | Destino | Confiança | Esforço est. (h) | Justificativa | Evidência |");
  lines.push("| --- | --- | --- | ---: | ---: | --- | --- |");
  for (const item of plan.classifications) {
    const name = item.name.replace(/\|/g, "\\|");
    const rationale = item.rationale.replace(/\|/g, "\\|");
    lines.push(
      `| ${name} | ${item.category} | ${KIND_LABEL[item.classification]} | ${item.confidence.toFixed(2)} | ` +
        `${item.effortHoursEstimate.min}–${item.effortHoursEstimate.max} | ${rationale} | ${evidenceList(item.evidence)} |`,
    );
  }
  lines.push("");

  lines.push("## Artefatos gerados");
  lines.push("");
  for (const artifact of plan.artifacts) {
    lines.push(`- \`${artifact.filename}\` — ${artifact.description}`);
  }
  lines.push("");

  lines.push("## O que este MVP ainda NÃO faz");
  lines.push("");
  lines.push("- Não importa dados via API real da Shopify/VTEX (gera os arquivos de partida).");
  lines.push("- Não executa código do cliente nem lê `.env`/segredos.");
  lines.push("- Não garante paridade de regra de negócio: desconto, frete e preço precisam de testes contra pedidos reais.");
  lines.push("- Redirects e esforço são heurísticas de partida, não promessa.");
  lines.push("");
  return lines.join("\n");
}
