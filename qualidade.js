// Módulo Qualidade: regras puras (resistência, prazos de rompimento, status, agenda, Excel). Roda no navegador e no Node.
const SITUACOES_INSTRUMENTO = ["CALIBRADO", "VERIFICADO"];
const DIAS_AVISO_INSTRUMENTO = 30; // "VENCE EM N DIAS" a partir de N <= 30

// Colunas da aba Qual_Pecas na ordem da planilha, por grupo do controle do usuário: [grupo, [[coluna, tipo], ...]].
// Tipos: t texto, d data (yyyy-mm-dd), h hora (HH:MM), s SIM/NÃO, n número >= 0, r resistência em MPa (calculada da carga), j JSON.
// O servidor (QUAL_PECA_COLS / QUAL_INST_COLS em Code.gs) tem as mesmas colunas, tipos e ordem: teste/testar_qualidade.js compara.
// DADOS (JSON) fica reservado para os campos do relatório RIFA/MCP da fase 2, sem mexer nas colunas.
const GRUPOS_PECAS = [
  ["", [["ID", "t"], ["OBRA", "t"], ["ORDEM", "n"]]],
  ["Qualidade - Projeto", [["NOTA", "t"], ["DATA", "d"], ["NOME DO PROJETO", "t"], ["O.C.", "t"], ["LOCAL", "t"], ["NOME DA PEÇA", "t"], ["PLANNIX", "t"],
    ["ETAPAS DE CONCRETAGEM", "t"], ["PARTE CONCRETADA", "t"], ["POSSUI INSERIDO", "s"], ["QTD", "n"]]],
  ["Qualidade - Concreto", [["CONCRETEIRA", "t"], ["VOLUME PEÇA (m³)", "n"], ["VOLUME NOTA (m³)", "n"], ["BETONEIRA", "t"], ["HORA SAÍDA USINA", "h"], ["HORA CHEGADA OBRA", "h"],
    ["HORA INÍCIO LANÇAMENTO", "h"], ["HORA TÉRMINO", "h"], ["HORA MOLDAGEM", "h"], ["ÁGUA RETIDA", "n"], ["ÁGUA ADICIONADA", "n"], ["FCK PROJETO", "n"], ["FCK RODADO", "n"],
    ["SLUMP NOTA", "t"], ["SLUMP LOCAL", "t"]]],
  ["Rompimentos Excepcionais", [["EXC HORAS", "n"], ["EXC DIAS", "n"], ["EXC DATA", "d"], ["EXC CARGA", "n"], ["EXC RESIST", "r"]]],
  ["Rompimento Padrão 7-28", [["R7 DATA", "d"], ["R7 CARGA", "n"], ["R7 RESIST", "r"], ["R28 DATA", "d"], ["R28 CARGA", "n"], ["R28 RESIST", "r"]]],
  ["Qualidade - Documentação", [["PROJETO BASE", "t"], ["PROJETO ARMAÇÃO", "t"], ["PROJETO INSERIDO", "t"], ["RIFA", "t"], ["MCP", "t"], ["RCP", "t"]]],
  ["Qualidade - Logística", [["PREVISÃO ENVIO", "d"], ["DATA ENVIO", "d"], ["CARGA", "t"], ["DATA ENTREGA", "d"], ["IMPRESSÃO", "t"], ["NOTA FATURAMENTO", "t"], ["APROVAÇÃO", "t"],
    ["DEVOLUÇÃO", "s"], ["DATA DEVOLUÇÃO", "d"]]],
  ["", [["OBSERVAÇÃO", "t"], ["DADOS", "j"]]],
];
const COLUNAS_PECAS = GRUPOS_PECAS.flatMap(([g, cs]) => cs.map(([c, t]) => [c, t, g]));
const COLUNAS_INSTRUMENTOS = ["ID", "TAG", "EQUIPAMENTO", "CÓDIGO", "MARCA", "NÚMERO", "SITUAÇÃO", "DATA", "VENCIMENTO", "CERTIFICADO", "RESPONSÁVEL", "ATIVO", "OBSERVAÇÃO"]
  .map(c => [c, c === "DATA" || c === "VENCIMENTO" ? "d" : "t"]);
// colunas do Excel "Peças": as do controle do usuário (sem ID técnico nem DADOS)
const COLUNAS_EXCEL_PECAS = COLUNAS_PECAS.filter(([c]) => c !== "ID" && c !== "DADOS");

const vazio = v => v === "" || v == null;
const numero = v => (vazio(v) || isNaN(Number(v)) ? null : Number(v));

// Resistência à compressão (MPa) de um corpo de prova cilíndrico: kgf -> N (x 9,80665) dividido pela área da seção (diâmetro em mm).
function resistencia(cargaKgf, diametroMm = 100) {
  const c = numero(cargaKgf);
  return c == null ? "" : Math.round(c * 9.80665 / (Math.PI * Math.pow(diametroMm / 2, 2)) * 1000) / 1000;
}
const somaDias = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const diasEntre = (de, ate) => Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 864e5);
// Prazos padrão de rompimento: 7 e 28 dias depois da concretagem.
const datasRompimento = data => (data ? { r7: somaDias(data, 7), r28: somaDias(data, 28) } : { r7: "", r28: "" });

// Resistência de um rompimento (k = "EXC" | "R7" | "R28"): recalcula da carga; sem carga, usa o RESIST gravado; sem nada, null.
function resistDe(p, k) {
  const r = vazio(p[k + " CARGA"]) ? numero(p[k + " RESIST"]) : resistencia(p[k + " CARGA"]);
  return r === "" ? null : r;
}
// Conformidade de um rompimento: 28 dias contra o fck; 7 dias contra 70% do fck (alerta, não é reprovação); excepcional não é avaliado.
// true = atende, false = não atende, null = sem dado ou sem fck.
function conforme(p, k) {
  const r = resistDe(p, k), fck = numero(p["FCK PROJETO"]);
  if (r == null || !(fck > 0) || k === "EXC") return null;
  return r >= (k === "R7" ? 0.7 : 1) * fck;
}

// Situação da peça: lista de marcadores (strings) na ordem prazos -> conformidade -> logística.
//  R7/R28 PENDENTE: data <= hoje e carga vazia (vencida ou vence hoje); R7/R28 HOJE: data = hoje e carga vazia.
//  NÃO CONFORME / CONFORME: R28 contra o fck. Sem R28 mas com R7: ATENÇÃO 7 DIAS se R7 < 70% do fck.
//  AGUARDANDO ENVIO: sem DATA ENVIO. DEVOLVIDA: DEVOLUÇÃO = SIM.
function statusPeca(p, hoje) {
  const f = [];
  ["R7", "R28"].forEach(k => {
    const d = p[k + " DATA"];
    if (!d || !vazio(p[k + " CARGA"])) return;
    if (d <= hoje) f.push(k + " PENDENTE");
    if (d === hoje) f.push(k + " HOJE");
  });
  const c28 = conforme(p, "R28");
  if (c28 != null) f.push(c28 ? "CONFORME" : "NÃO CONFORME");
  else if (resistDe(p, "R28") == null && conforme(p, "R7") === false) f.push("ATENÇÃO 7 DIAS");
  if (vazio(p["DATA ENVIO"])) f.push("AGUARDANDO ENVIO");
  if (p["DEVOLUÇÃO"] === "SIM") f.push("DEVOLVIDA");
  return f;
}

// "INATIVO", "VENCIDO" (vencimento antes de hoje), "VENCE EM N DIAS" (N <= 30) ou "EM DIA" (sem vencimento também).
function statusInstrumento(i, hoje) {
  if (i.ATIVO === "NÃO") return "INATIVO";
  if (!i.VENCIMENTO) return "EM DIA";
  const n = diasEntre(hoje, i.VENCIMENTO);
  return n < 0 ? "VENCIDO" : n <= DIAS_AVISO_INSTRUMENTO ? "VENCE EM " + n + " DIAS" : "EM DIA";
}

// Um item por rompimento que tem data ou carga: a base da agenda e da aba "Rompimentos" do Excel.
const IDADES = [["R7", "7 dias"], ["R28", "28 dias"], ["EXC", "Excepcional"]];
function rompimentos(pecas) {
  return pecas.flatMap(peca => IDADES.filter(([k]) => peca[k + " DATA"] || !vazio(peca[k + " CARGA"])).map(([k, idade]) => ({
    peca, k, idade, data: peca[k + " DATA"] || "", feito: !vazio(peca[k + " CARGA"]),
    carga: numero(peca[k + " CARGA"]), resist: resistDe(peca, k), fck: numero(peca["FCK PROJETO"]), conforme: conforme(peca, k),
  })));
}
// Agenda: atrasados (data < hoje), hoje, próximos 7 dias (sem carga) e feitos nos últimos 14 dias (por data). Cada lista em ordem de data.
function agendaRompimentos(pecas, hoje) {
  const todos = rompimentos(pecas).filter(r => r.data), ord = (a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0);
  const pend = todos.filter(r => !r.feito);
  return {
    atrasados: pend.filter(r => r.data < hoje).sort(ord),
    hoje: pend.filter(r => r.data === hoje),
    proximos: pend.filter(r => r.data > hoje && r.data <= somaDias(hoje, 7)).sort(ord),
    feitos: todos.filter(r => r.feito && r.data >= somaDias(hoje, -14) && r.data <= hoje).sort((a, b) => ord(b, a)),
  };
}

// Cópia para a próxima peça da mesma obra: mantém projeto e concreto, zera rompimentos, RIFA/MCP/RCP, logística e observação.
// ORDEM = maior ORDEM da obra + 1; sem ID (é uma peça nova).
function duplicarPeca(p, pecas) {
  const limpar = new Set(["ID", "DADOS", "OBSERVAÇÃO", "RIFA", "MCP", "RCP",
    ...COLUNAS_PECAS.filter(([c, , g]) => /^(R7|R28|EXC) /.test(c) || g === "Qualidade - Logística").map(([c]) => c)]);
  const copia = Object.fromEntries(COLUNAS_PECAS.map(([c]) => [c, limpar.has(c) ? "" : p[c] == null ? "" : p[c]]));
  copia.ORDEM = Math.max(0, ...pecas.filter(x => x.OBRA === p.OBRA).map(x => Number(x.ORDEM) || 0)) + 1;
  return copia;
}

// Abas do Excel. Peças: período (DATA da concretagem) e obra; Rompimentos: um por idade; Instrumentos: todos.
// gerarXlsx não mescla células: a 1ª linha leva o nome do grupo na 1ª coluna de cada grupo e a 2ª linha os nomes das colunas.
function abasQualidade(pecas, instrumentos, de, ate, obra, hoje) {
  const ps = pecas.filter(p => (!obra || p.OBRA === obra) && (!de || p.DATA >= de) && (!ate || p.DATA <= ate))
    .sort((a, b) => String(a.OBRA).localeCompare(String(b.OBRA), "pt-BR") || Number(a.ORDEM) - Number(b.ORDEM));
  const cols = COLUNAS_EXCEL_PECAS, formatos = {}, grupo = cols.map(([, , g], i) => (i && cols[i - 1][2] === g ? "" : g));
  cols.forEach(([, t], i) => { if (t === "d") formatos[i] = "data"; });
  const largura = ([c, t]) => (t === "d" ? 12 : t === "h" ? 9 : t === "n" || t === "r" ? 12 : c === "OBRA" ? 34 : /PEÇA|PROJETO|OBSERV|LOCAL|PARTE/.test(c) ? 28 : 14);
  const pecasAba = { nome: "Peças", cabecalho: grupo, linhas: [cols.map(([c]) => c), ...ps.map(p => cols.map(([c, t]) => (vazio(p[c]) ? "" : t === "n" || t === "r" ? Number(p[c]) : p[c])))], formatos, larguras: cols.map(largura) };

  const rs = rompimentos(ps).sort((a, b) => String(a.peca.OBRA).localeCompare(String(b.peca.OBRA), "pt-BR") || Number(a.peca.ORDEM) - Number(b.peca.ORDEM) || IDADES.findIndex(i => i[0] === a.k) - IDADES.findIndex(i => i[0] === b.k));
  const rompAba = { nome: "Rompimentos", cabecalho: ["OBRA", "ORDEM", "NOTA", "PEÇA", "PLANNIX", "PARTE CONCRETADA", "IDADE", "DATA", "CARGA (kgf)", "RESISTÊNCIA (MPa)", "FCK PROJETO (MPa)", "CONFORME"],
    linhas: rs.map(r => [r.peca.OBRA, vazio(r.peca.ORDEM) ? "" : Number(r.peca.ORDEM), r.peca.NOTA, r.peca["NOME DA PEÇA"], r.peca.PLANNIX, r.peca["PARTE CONCRETADA"], r.idade, r.data,
      r.carga == null ? "" : r.carga, r.resist == null ? "" : r.resist, r.fck == null ? "" : r.fck, r.conforme == null ? "" : r.conforme ? "SIM" : "NÃO"]),
    formatos: { 7: "data" }, larguras: [34, 8, 10, 28, 12, 18, 12, 12, 12, 14, 14, 11] };

  const ic = COLUNAS_INSTRUMENTOS.filter(([c]) => c !== "ID").map(([c]) => c), fm = {};
  ic.forEach((c, i) => { if (c === "DATA" || c === "VENCIMENTO") fm[i] = "data"; });
  const instAba = { nome: "Instrumentos", cabecalho: [...ic.slice(0, -1), "STATUS", "OBSERVAÇÃO"],
    linhas: [...instrumentos].sort((a, b) => String(a.EQUIPAMENTO).localeCompare(String(b.EQUIPAMENTO), "pt-BR") || String(a.TAG).localeCompare(String(b.TAG), "pt-BR", { numeric: true }))
      .map(i => [...ic.slice(0, -1).map(c => (vazio(i[c]) ? "" : i[c])), statusInstrumento(i, hoje), i["OBSERVAÇÃO"] || ""]),
    formatos: fm, larguras: [14, 22, 10, 14, 10, 12, 12, 12, 14, 18, 8, 16, 30] };
  return [pecasAba, rompAba, instAba];
}

if (typeof module !== "undefined") module.exports = { resistencia, somaDias, diasEntre, datasRompimento, statusPeca, statusInstrumento, rompimentos, agendaRompimentos, duplicarPeca, abasQualidade, conforme, resistDe,
  COLUNAS_PECAS, COLUNAS_INSTRUMENTOS, COLUNAS_EXCEL_PECAS, GRUPOS_PECAS, SITUACOES_INSTRUMENTO };
