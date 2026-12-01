// Regras puras do cadastro de obras (testadas no Node). Nos apontamentos a obra é gravada como "ABREV" ou "ABREV — ETAPA".
const SEP_ETAPA = " — ";
const etapasDe = txt => String(txt == null ? "" : txt).split(";").map(s => s.trim()).filter(Boolean);

// Opções do seletor de obra: [{grupo, value, text}]; grupo é null (obra sem etapas) ou o rótulo do optgroup.
function opcoesObras(obras) {
  const ativas = obras.filter(o => String(o["ABREVIAÇÃO"] || "").trim() && o.ATIVA !== "NÃO");
  return ativas.sort((a, b) => String(a["ABREVIAÇÃO"]).trim().localeCompare(String(b["ABREVIAÇÃO"]).trim(), "pt-BR")).flatMap(o => {
    const ab = String(o["ABREVIAÇÃO"]).trim(), nome = String(o.NOME || "").trim(), et = etapasDe(o.ETAPAS);
    const dif = nome && nome !== ab;
    if (!et.length) return [{ grupo: null, value: ab, text: dif ? ab + SEP_ETAPA + nome : ab }];
    return et.map(e => ({ grupo: dif ? ab + " (" + nome + ")" : ab, value: ab + SEP_ETAPA + e, text: e }));
  });
}

// Opções do seletor de atividade: [{value, text}] só das ativas, sem vazias nem repetidas (comparando sem caixa).
function opcoesAtividades(atividades) {
  const vistos = new Set();
  return (atividades || []).filter(a => a.ATIVA !== "NÃO").map(a => String(a.ATIVIDADE || "").trim())
    .filter(v => v && !vistos.has(v.toUpperCase()) && vistos.add(v.toUpperCase()))
    .sort((a, b) => a.localeCompare(b, "pt-BR")).map(v => ({ value: v, text: v }));
}

if (typeof module !== "undefined") module.exports = { SEP_ETAPA, etapasDe, opcoesObras, opcoesAtividades };
