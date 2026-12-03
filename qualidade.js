// Módulo Qualidade: regras puras (resistência, prazos de rompimento, status, agenda, Excel). Roda no navegador e no Node.
const SITUACOES_INSTRUMENTO = ["CALIBRADO", "VERIFICADO"];
const DIAS_AVISO_INSTRUMENTO = 30; // "VENCE EM N DIAS" a partir de N <= 30

// Colunas da aba Qual_Pecas na ordem da planilha, por grupo do controle do usuário: [grupo, [[coluna, tipo], ...]].
// Tipos: t texto, d data (yyyy-mm-dd), h hora (HH:MM), s SIM/NÃO, n número >= 0, r resistência em MPa (calculada da carga), j JSON.
// O servidor (QUAL_PECA_COLS / QUAL_INST_COLS em Code.gs) tem as mesmas colunas, tipos e ordem: teste/testar_qualidade.js compara.
// DADOS (JSON) guarda o relatório RIFA/MCP da peça em DADOS.rifa (ver mais abaixo), sem mexer nas colunas.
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
  ["", [["OBSERVAÇÃO", "t"], ["DADOS", "j"], ["ROMPIMENTOS", "j"]]],
];
const COLUNAS_PECAS = GRUPOS_PECAS.flatMap(([g, cs]) => cs.map(([c, t]) => [c, t, g]));
const COLUNAS_INSTRUMENTOS = ["ID", "TAG", "EQUIPAMENTO", "CÓDIGO", "MARCA", "NÚMERO", "SITUAÇÃO", "DATA", "VENCIMENTO", "CERTIFICADO", "RESPONSÁVEL", "ATIVO", "OBSERVAÇÃO",
  "OBRA/LOCAL", "USUÁRIO RESPONSÁVEL", "LABORATÓRIO", "FREQUÊNCIA (MESES)"]
  .map(c => [c, c === "DATA" || c === "VENCIMENTO" ? "d" : c === "FREQUÊNCIA (MESES)" ? "n" : "t"]); // DATA = última calibração, VENCIMENTO = próxima; RESPONSÁVEL = legado (era o laboratório)
// colunas do Excel "Peças": as do controle do usuário (sem ID técnico, DADOS nem ROMPIMENTOS JSON)
const COLUNAS_EXCEL_PECAS = COLUNAS_PECAS.filter(([c]) => !["ID", "DADOS", "ROMPIMENTOS"].includes(c));

const vazio = v => v === "" || v == null;
const numero = v => (vazio(v) || isNaN(Number(v)) ? null : Number(v));

// Resistência à compressão (MPa) de um corpo de prova cilíndrico: kgf -> N (x 9,80665) dividido pela área da seção (diâmetro em mm).
function resistencia(cargaKgf, diametroMm = 100) {
  const c = numero(cargaKgf);
  return c == null ? "" : Math.round(c * 9.80665 / (Math.PI * Math.pow(diametroMm / 2, 2)) * 1000) / 1000;
}
const somaDias = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const diasEntre = (de, ate) => Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / 864e5);
// Soma n meses a uma data yyyy-mm-dd; dia que não existe no mês de destino vira o último dia (31/01 + 1 mês = 28/02 ou 29/02). Mesma regra de qualSomaMeses em Code.gs.
function somaMeses(iso, n) {
  const [a, m, d] = iso.split("-").map(Number), t = a * 12 + (m - 1) + n, ano = Math.floor(t / 12), mes = t % 12;
  return new Date(Date.UTC(ano, mes, Math.min(d, new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()))).toISOString().slice(0, 10);
}
// Próxima calibração calculada (última + frequência em meses); "" se faltar um dos dois ou a frequência não for 1..120.
const proximaCalibracao = (ultima, freq) => (ultima && Number.isInteger(Number(freq)) && freq !== "" && Number(freq) >= 1 && Number(freq) <= 120 ? somaMeses(ultima, Number(freq)) : "");
// Dias até o vencimento (negativo = vencido); "" sem vencimento. Não é gravado: depende de "hoje".
const diasParaVencer = (i, hoje) => (i && i.VENCIMENTO ? diasEntre(hoje, i.VENCIMENTO) : "");
// Prazos padrão de rompimento: 7 e 28 dias depois da concretagem.
const datasRompimento = data => (data ? { r7: somaDias(data, 7), r28: somaDias(data, 28) } : { r7: "", r28: "" });

const ROMPIMENTOS_PADRAO = [{ k: "R7", unidade: "d", valor: 7 }, { k: "R28", unidade: "d", valor: 28 }];
function parseRompimentos(p) {
  let r = p && p.ROMPIMENTOS;
  if (vazio(r)) return null;
  if (typeof r === "string") { try { r = JSON.parse(r); } catch (e) { return null; } }
  return Array.isArray(r) ? r : null;
}
function rotuloRompimento(r) {
  if (!vazio(r.valor)) return r.unidade === "h" ? r.valor + " h" : r.valor + (Number(r.valor) === 1 ? " dia" : " dias");
  if (r.rotulo) return r.rotulo;
  return r.k === "R7" ? "7 dias" : r.k === "R28" ? "28 dias" : "EXC";
}
function siglaRompimento(r) {
  if (r.k === "R7" || r.k === "R28" || r.k === "EXC") return r.k;
  if (!vazio(r.valor)) return r.valor + (r.unidade === "h" ? "H" : "D");
  return "CP";
}
function rompimentosDe(p) {
  const custom = parseRompimentos(p);
  if (custom !== null) {
    return custom.map((r, i) => {
      const unidade = r && r.unidade === "h" ? "h" : "d";
      const valor = r && !vazio(r.valor) && !isNaN(Number(r.valor)) ? Number(r.valor) : "";
      const k = (r && r.k) || (unidade === "d" && valor === 7 ? "R7" : unidade === "d" && valor === 28 ? "R28" : "C" + (i + 1));
      const carga = r && !vazio(r.carga) ? numero(r.carga) : null;
      const resist = carga != null ? resistencia(carga) : (r && !vazio(r.resist) ? numero(r.resist) : null);
      const item = { k, unidade, valor, data: (r && r.data) || "", carga: carga == null ? "" : carga, resist: resist == null || resist === "" ? "" : resist };
      item.rotulo = (r && r.rotulo) || rotuloRompimento(item);
      return item;
    });
  }
  const lista = [];
  if (p["R7 DATA"] || !vazio(p["R7 CARGA"])) lista.push({ k: "R7", unidade: "d", valor: 7, data: p["R7 DATA"] || "", carga: vazio(p["R7 CARGA"]) ? "" : numero(p["R7 CARGA"]), resist: resistDe(p, "R7"), rotulo: "7 dias" });
  if (p["R28 DATA"] || !vazio(p["R28 CARGA"])) lista.push({ k: "R28", unidade: "d", valor: 28, data: p["R28 DATA"] || "", carga: vazio(p["R28 CARGA"]) ? "" : numero(p["R28 CARGA"]), resist: resistDe(p, "R28"), rotulo: "28 dias" });
  if (["EXC DATA", "EXC CARGA", "EXC DIAS", "EXC HORAS"].some(c => !vazio(p[c]))) {
    const unidade = !vazio(p["EXC HORAS"]) ? "h" : "d";
    const valor = unidade === "h" ? numero(p["EXC HORAS"]) : numero(p["EXC DIAS"]);
    lista.push({ k: "EXC", unidade, valor: valor == null ? "" : valor, data: p["EXC DATA"] || "", carga: vazio(p["EXC CARGA"]) ? "" : numero(p["EXC CARGA"]), resist: resistDe(p, "EXC"), rotulo: "Excepcional" });
  }
  return lista;
}

// Resistência de um rompimento (k = "EXC" | "R7" | "R28" ou chave em ROMPIMENTOS): recalcula da carga; sem carga, usa o RESIST gravado; sem nada, null.
function resistDe(p, k) {
  const custom = parseRompimentos(p);
  if (custom !== null) {
    const it = rompimentosDe(p).find(x => x.k === k);
    return !it || it.resist === "" || it.resist == null ? null : Number(it.resist);
  }
  const r = vazio(p[k + " CARGA"]) ? numero(p[k + " RESIST"]) : resistencia(p[k + " CARGA"]);
  return r === "" ? null : r;
}
// Conformidade de um rompimento: 28 dias contra o fck; 7 dias contra 70% do fck (alerta, não é reprovação); outras idades não são avaliadas automaticamente.
// true = atende, false = não atende, null = sem dado ou sem fck.
function conforme(p, k, item) {
  const r = item ? (item.resist === "" || item.resist == null ? null : Number(item.resist)) : resistDe(p, k);
  const fck = numero(p["FCK PROJETO"]);
  if (r == null || !(fck > 0)) return null;
  const eh7 = item ? (item.k === "R7" || (item.unidade === "d" && Number(item.valor) === 7)) : k === "R7";
  const eh28 = item ? (item.k === "R28" || (item.unidade === "d" && Number(item.valor) === 28)) : k === "R28";
  if (!eh7 && !eh28) return null;
  return r >= (eh7 ? 0.7 : 1) * fck;
}

// Situação da peça: lista de marcadores (strings) na ordem prazos -> conformidade -> logística.
//  R7/R28/14D PENDENTE: data <= hoje e carga vazia (vencida ou vence hoje); ... HOJE: data = hoje e carga vazia.
//  NÃO CONFORME / CONFORME: R28 contra o fck. Sem R28 mas com R7: ATENÇÃO 7 DIAS se R7 < 70% do fck.
//  AGUARDANDO ENVIO: sem DATA ENVIO. DEVOLVIDA: DEVOLUÇÃO = SIM.
function statusPeca(p, hoje) {
  const f = [];
  const rs = rompimentosDe(p);
  rs.forEach(r => {
    if (!r.data || !vazio(r.carga)) return;
    if (r.k === "EXC") return; // legado EXC não gerava badge de pendente
    const sig = siglaRompimento(r);
    if (r.data <= hoje) f.push(sig + " PENDENTE");
    if (r.data === hoje) f.push(sig + " HOJE");
  });
  const r28 = rs.find(r => r.k === "R28" || (r.unidade === "d" && Number(r.valor) === 28));
  const r7 = rs.find(r => r.k === "R7" || (r.unidade === "d" && Number(r.valor) === 7));
  const c28 = r28 ? conforme(p, r28.k, r28) : conforme(p, "R28");
  const c7 = r7 ? conforme(p, r7.k, r7) : conforme(p, "R7");
  if (c28 != null) f.push(c28 ? "CONFORME" : "NÃO CONFORME");
  else if (resistDe(p, "R28") == null && c7 === false) f.push("ATENÇÃO 7 DIAS");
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
  return pecas.flatMap(peca => rompimentosDe(peca).filter(r => r.data || !vazio(r.carga)).map(r => ({
    peca, k: r.k, idade: r.rotulo, data: r.data || "", feito: !vazio(r.carga),
    carga: vazio(r.carga) ? null : Number(r.carga),
    resist: r.resist === "" || r.resist == null ? null : Number(r.resist),
    fck: numero(peca["FCK PROJETO"]), conforme: conforme(peca, r.k, r),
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
  const limpar = new Set(["ID", "DADOS", "ROMPIMENTOS", "OBSERVAÇÃO", "RIFA", "MCP", "RCP",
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

  // colunas do controle do usuário (OBRA/LOCAL ... DIAS PARA VENCER) e depois as de apoio; ativos primeiro
  const instCols = [["OBRA/LOCAL", "OBRA/LOCAL"], ["EQUIP. DISPOSITIVO", "EQUIPAMENTO"], ["CÓDIGO", "CÓDIGO"], ["Nº CERTIFICADO", "CERTIFICADO"], ["USUÁRIO RESPONSÁVEL", "USUÁRIO RESPONSÁVEL"],
    ["LABORATÓRIO", "LABORATÓRIO"], ["FREQUÊNCIA (MESES)", "FREQUÊNCIA (MESES)"], ["ÚLTIMA CALIBRAÇÃO", "DATA"], ["PRÓXIMA CALIBRAÇÃO", "VENCIMENTO"]];
  const instAba = { nome: "Instrumentos", cabecalho: [...instCols.map(c => c[0]), "DIAS PARA VENCER", "TAG", "MARCA", "NÚMERO", "SITUAÇÃO", "STATUS", "ATIVO", "OBSERVAÇÃO"],
    linhas: [...instrumentos].sort((a, b) => (a.ATIVO === "NÃO") - (b.ATIVO === "NÃO") || String(a.EQUIPAMENTO).localeCompare(String(b.EQUIPAMENTO), "pt-BR") || String(a.TAG).localeCompare(String(b.TAG), "pt-BR", { numeric: true }))
      .map(i => [...instCols.map(([, c]) => (vazio(i[c]) ? "" : c === "FREQUÊNCIA (MESES)" ? Number(i[c]) : i[c])), diasParaVencer(i, hoje), i.TAG, vazio(i.MARCA) ? "" : i.MARCA, vazio(i["NÚMERO"]) ? "" : i["NÚMERO"],
        i["SITUAÇÃO"] || "", statusInstrumento(i, hoje), i.ATIVO === "NÃO" ? "NÃO" : "SIM", i["OBSERVAÇÃO"] || ""]),
    formatos: { 7: "data", 8: "data" }, larguras: [28, 24, 12, 16, 20, 16, 12, 14, 14, 12, 12, 12, 10, 12, 16, 8, 36] };
  return [pecasAba, rompAba, instAba];
}

// ---- Relatório RIFA/MCP (fase 2): guardado em DADOS.rifa de cada peça ----
const CHECK_ITENS = {
  formas: ["Limpeza da Área", "Posicionamento", "Limpeza da Forma", "Min. 2mm/ Máx 20mm/peça", "Fixação/ Escoramento", "Vedação", "Desmoldante", "Alinhamento (Máx 3mm/pç)", "Prumo (±8mm/m - máx 15mm)", "Nivelamento (±5mm/m)"],
  armacao: ["Posição", "Esperas", "Espaçamento", "Transpasse", "Comprimento", "Quantidade", "Amarrações", "Alinhamento", "Verticalidade", "Limpeza"],
  embutidos: ["Locação", "Fixação", "Limpeza", "Proteção"],
  seguranca: ["Guarda Corpo", "Escadas", "Andaimes", "Piso", "Rodapé", "Proteção do Solo", "EPI'S", "EPC'S"],
};
const CHECK_TITULOS = { formas: "FORMAS", armacao: "ARMAÇÃO", embutidos: "EMBUTIDOS", seguranca: "SEGURANÇA / MEIO AMBIENTE" };
const CHECK_VALORES = ["SIM", "NÃO", "N/A"];
const CLIMAS = ["ENSOLARADO", "NUBLADO", "CHUVOSO"];
const NATUREZA_PADRAO = "FORMA, ARMAÇÃO E EMBUTIDOS";
const ACO_MAX = 8, EMBUTIDOS_MAX = 4; // linhas das tabelas do relatório (o servidor limita igual)
// campos que "Copiar do último relatório desta obra" traz: o que peças seguidas da mesma obra costumam repetir
const RIFA_COPIA = ["cliente", "desenhoRev", "desenhos", "natureza", "aco", "instrumentos", "respMoldagem", "respRompimento", "clima", "tipoLancamento"];

// DADOS vem do servidor como texto JSON; o formulário também aceita objeto. Inválido = {}.
function dadosPeca(p) {
  let d = p && p.DADOS;
  if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return {}; } }
  return d && typeof d === "object" && !Array.isArray(d) ? d : {};
}
function rifaDe(p) { const r = dadosPeca(p).rifa; return r && typeof r === "object" && !Array.isArray(r) ? r : null; }

// Número "NNN/AA": sequencial por ano. Considera DADOS.rifa.numero e a coluna RIFA de todas as peças.
const NUM_RIFA = /^\s*(\d{1,6})\s*\/\s*(\d{2})\s*$/;
const rfNumeros = p => [(rifaDe(p) || {}).numero, p.RIFA].map(n => NUM_RIFA.exec(n == null ? "" : String(n))).filter(Boolean);
function proximoNumeroRifa(pecas, ano) {
  const aa = String(ano).slice(-2).padStart(2, "0");
  let max = 0;
  pecas.forEach(p => rfNumeros(p).forEach(m => { if (m[2] === aa) max = Math.max(max, Number(m[1])); }));
  return String(max + 1).padStart(3, "0") + "/" + aa;
}
// true se outra peça (ID diferente) já usa o número (228/26 e 0228 / 26 contam como iguais)
function numeroRifaDuplicado(pecas, numero, idAtual) {
  const m = NUM_RIFA.exec(String(numero == null ? "" : numero));
  return !!m && pecas.some(p => p.ID !== idAtual && rfNumeros(p).some(x => Number(x[1]) === Number(m[1]) && x[2] === m[2]));
}

// Corpos de prova do relatório: se ROMPIMENTOS estiver definido, usa a lista personalizada da peça; senão, legado EXC (se houver), R7 e R28.
function linhasCp(p) {
  const resp = (rifaDe(p) || {}).respRompimento || "", nota = vazio(p.NOTA) ? "" : String(p.NOTA);
  if (parseRompimentos(p) !== null) {
    return rompimentosDe(p).map((it, i) => ({
      k: it.k, cp: nota ? nota + "-" + (i + 1) : String(i + 1),
      idade: it.rotulo, data: it.data || "", altura: 20, diametro: 10,
      carga: it.carga === "" || it.carga == null ? "" : Number(it.carga),
      resist: it.resist === "" || it.resist == null ? "" : Number(it.resist),
      tensao: "N/A", resp,
    }));
  }
  const temExc = ["EXC DATA", "EXC CARGA", "EXC DIAS", "EXC HORAS"].some(c => !vazio(p[c]));
  return ["EXC", "R7", "R28"].filter(k => k !== "EXC" || temExc).map((k, i) => {
    const r = resistDe(p, k), c = numero(p[k + " CARGA"]);
    return {
      k, cp: nota ? nota + "-" + (i + 1) : String(i + 1),
      idade: k === "R7" ? "7 dias" : k === "R28" ? "28 dias" : !vazio(p["EXC HORAS"]) ? p["EXC HORAS"] + " h" : !vazio(p["EXC DIAS"]) ? p["EXC DIAS"] + " dias" : "EXC",
      data: p[k + " DATA"] || "", altura: 20, diametro: 10, carga: c == null ? "" : c, resist: r == null ? "" : r, tensao: "N/A", resp,
    };
  });
}

// Último relatório da mesma obra (outra peça): o de data mais recente; empate, a maior ORDEM.
function ultimoRifaDaObra(pecas, peca) {
  const d = p => rifaDe(p).data || p.DATA || "";
  return pecas.filter(p => p.OBRA === peca.OBRA && p.ID !== peca.ID && rifaDe(p))
    .sort((a, b) => d(b).localeCompare(d(a)) || Number(b.ORDEM) - Number(a.ORDEM))[0] || null;
}
// Relatório novo da peça. O nº fica vazio (a tela sugere com proximoNumeroRifa). ultimo = peça da mesma obra com relatório (ou null):
// dela vêm os campos de RIFA_COPIA; os desenhos da própria peça, quando preenchidos, valem mais.
function rifaPadrao(peca, ultimo, hoje) {
  const u = (ultimo && rifaDe(ultimo)) || {}, ud = u.desenhos || {}, c = x => JSON.parse(JSON.stringify(x));
  const r = {
    numero: "", data: hoje || "", rev: "0", cliente: "", desenhoRev: "", natureza: NATUREZA_PADRAO,
    desenhos: { formas: peca["PROJETO BASE"] || ud.formas || "", armacao: peca["PROJETO ARMAÇÃO"] || ud.armacao || "", embutidos: peca["PROJETO INSERIDO"] || ud.embutidos || "N/A" },
    check: { formas: {}, armacao: {}, embutidos: {}, seguranca: {} }, embutidosTab: [], clima: "", tipoLancamento: "", respMoldagem: "",
    qtdCps: String(linhasCp(peca).length), respRompimento: "", instrumentos: [], aco: [], obs: "",
  };
  RIFA_COPIA.forEach(k => { if (k !== "desenhos" && u[k] != null && u[k] !== "") r[k] = c(u[k]); });
  return r;
}

// Instrumentos por urgência: VENCIDO, depois VENCE EM N DIAS (menor N primeiro), EM DIA e INATIVO; dentro de cada grupo, por vencimento e TAG.
function ordenarInstrumentos(instrumentos, hoje) {
  const rank = i => { const s = statusInstrumento(i, hoje); return s === "VENCIDO" ? 0 : s.startsWith("VENCE") ? 1 : s === "EM DIA" ? 2 : 3; };
  return [...instrumentos].sort((a, b) => rank(a) - rank(b) || String(a.VENCIMENTO || "9999").localeCompare(String(b.VENCIMENTO || "9999"))
    || String(a.TAG).localeCompare(String(b.TAG), "pt-BR", { numeric: true }));
}

// Cartões de obra: um por OBRA (valor "CÓDIGO - NOME — ETAPA", a ORDEM e o último relatório são por esse valor), só com peças que têm DATA de concretagem.
// atrasados = rompimentos pendentes com data < hoje; hoje = pendentes com data = hoje; naoConformes = peças com R28 abaixo do fck; semRifa = peças sem relatório.
function resumoObras(pecas, hoje) {
  const por = {};
  pecas.filter(p => p.DATA && p.OBRA).forEach(p => (por[p.OBRA] = por[p.OBRA] || []).push(p));
  return Object.entries(por).map(([obra, ps]) => {
    const [nome, ...et] = obra.split(" — "), datas = ps.map(p => p.DATA).sort(), ag = agendaRompimentos(ps, hoje);
    return { obra, nome, etapa: et.join(" — "), pecas: ps.length, volume: Math.round(ps.reduce((t, p) => t + (numero(p["VOLUME PEÇA (m³)"]) || 0), 0) * 1000) / 1000,
      de: datas[0], ate: datas[datas.length - 1], atrasados: ag.atrasados.length, hoje: ag.hoje.length,
      naoConformes: ps.filter(p => conforme(p, "R28") === false).length, semRifa: ps.filter(p => !rifaDe(p)).length };
  }).sort((a, b) => a.obra.localeCompare(b.obra, "pt-BR"));
}

const instrumentoVencido = (i, data) => !!(i && i.VENCIMENTO && data && i.VENCIMENTO < data);

// HTML imprimível (A4 retrato, uma página por peça). peca pode ser uma peça ou uma lista. Todo texto vindo dos dados é escapado.
const rfEsc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rfDash = v => (vazio(v) ? "-" : rfEsc(v));
const rfData = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : iso || "");
const rfNum = v => (numero(v) == null ? (vazio(v) ? "" : v) : String(numero(v)).replace(".", ","));
const RF_CSS = `@page{size:A4 portrait;margin:6mm}*{box-sizing:border-box}
body{margin:0;font:8px/1.15 Arial,Helvetica,sans-serif;color:#000;background:#d9dde2;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{position:sticky;top:0;background:#1f2933;color:#fff;padding:8px 12px;display:flex;gap:10px;align-items:center;font-size:13px}.bar button{font:inherit;padding:6px 14px;cursor:pointer}
.pg{width:210mm;margin:8px auto;padding:6mm;background:#fff;box-shadow:0 1px 6px #0004}.pg+.pg{break-before:page}
table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #000;padding:1.5px 3px;vertical-align:middle;overflow-wrap:anywhere}
th{background:#f3f4f6;font-size:8px;text-align:center;font-weight:bold}
i{display:inline;font-style:normal;font-size:7.5px;font-weight:bold;color:#000;margin-right:3px}b{font-size:8px;font-weight:normal}
.cab td{height:13mm}.cab .tit{text-align:center;font-weight:bold;font-size:10.5px;line-height:1.2}.cab .lg{width:24mm;text-align:center}.cab img{max-height:11mm;max-width:22mm}.cab .mt{width:38mm;padding:0}
.cab .mt table td{height:4.3mm;border-left:none;border-right:none}.cab .mt table tr:first-child td{border-top:none}.cab .mt table tr:last-child td{border-bottom:none}.cab .mt .lb{width:18mm;font-weight:bold}.cab .mt .vl{text-align:center;font-weight:bold}
.idtab td{font-size:8px;padding:1.5px 4px}.idtab .vl{font-weight:bold}
.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:0;align-items:stretch}.g3>div,.g3>table{margin-left:-1px}.g3>:first-child{margin-left:0}
.g3 .des{text-align:center;font-weight:bold;padding:2px 3px}.g3 .des i{display:block;text-align:left;font-size:6px;font-weight:normal;color:#444}
.hd td{text-align:center;font-size:7.5px;font-weight:bold;background:#f3f4f6}.x{text-align:center;font-weight:bold}.cx{width:6.5mm}.it{font-size:7.8px}
.am td{font-size:7.3px;padding:1.5px 3px}.am .lb{width:20%}.am .vl{width:13.3%;text-align:center;font-weight:bold}
.v td{text-align:center;font-size:7.8px}.venc,.venc b,.venc td{color:#c00;font-weight:bold}
.g2{display:grid;grid-template-columns:1fr 1.15fr;gap:4px;margin-top:2px;align-items:start}
.obsbox{height:10mm;vertical-align:top;white-space:pre-wrap;padding:2px 4px;position:relative}
.slash{padding:0!important;position:relative}.slash svg{display:block;width:100%;height:100%}
.fotos td{height:30mm;text-align:center;padding:1px;vertical-align:middle}.fotos img{max-width:100%;max-height:29mm;object-fit:contain;display:block;margin:0 auto}
.insp{display:grid;grid-template-columns:2fr 1fr;border:1px solid #000;border-top:none}
.asses{display:grid;grid-template-columns:1fr 1fr;gap:6mm 10mm;padding:7mm 6mm 2mm;border-right:1px solid #000;text-align:center;font-size:7.5px}
.asses div{border-top:1px solid #000;padding-top:2px}
.aprov{display:flex;flex-direction:column;justify-content:center;gap:4mm;padding:3mm 8mm;font-size:10px;font-weight:bold}
.aprov .chk{display:flex;align-items:center;gap:6px}.aprov .box{width:14px;height:14px;border:1.5px solid #000;display:inline-flex;align-items:center;justify-content:center;font-size:11px;line-height:1}
@media print{body{background:#fff}.bar{display:none}.pg{margin:0;padding:0;width:auto;box-shadow:none}}`;

function rfPagina(p, instrumentos, hoje, logo) {
  const r = rifaDe(p) || rifaPadrao(p, null, hoje), data = r.data || hoje, D = rfDash, ck = r.check || {}, ds = r.desenhos || {};
  const f = (rot, v, span) => `<td${span ? ` colspan="${span}"` : ""}><i>${rot}</i><b class="vl">${D(v)}</b></td>`;
  const lin = (s, itens = CHECK_ITENS[s]) => itens.map(it => `<tr><td class="it">${rfEsc(it)}</td>${CHECK_VALORES.map(v => `<td class="x">${(ck[s] || {})[it] === v ? "x" : ""}</td>`).join("")}</tr>`).join("");
  const cg = `<colgroup><col><col class="cx"><col class="cx"><col class="cx"></colgroup>`, cab = `<tr class="hd"><td></td><td>SIM</td><td>NÃO</td><td>N/A</td></tr>`;
  const bloco = (s, des, extra = "") => `<div><table>${cg}<tr><th colspan="4">${CHECK_TITULOS[s]}</th></tr><tr><td colspan="4" class="des"><i>Desenho</i>${D(des)}</td></tr>${cab}${lin(s)}</table>${extra}</div>`;
  const emb = Array.from({ length: EMBUTIDOS_MAX }, (_, i) => (Array.isArray(r.embutidosTab) && r.embutidosTab[i]) || {});
  const embTab = `<table><tr class="hd"><td>TAG</td><td>QTD</td><td>REF</td></tr>${emb.map(e => `<tr class="v"><td>${D(e.tag)}</td><td>${D(e.qtd)}</td><td>${D(e.ref)}</td></tr>`).join("")}</table>`;
  const seg = CHECK_ITENS.seguranca;
  const segTab = itens => `<table>${cg}${cab}${lin("seguranca", itens)}</table>`;
  const amCols = [
    [["DATA:", rfData(p.DATA)], ["HORÁRIO DE SAÍDA DA USINA:", p["HORA SAÍDA USINA"]], ["HORÁRIO DE CHEGADA NA OBRA:", p["HORA CHEGADA OBRA"]], ["HORÁRIO DE INÍCIO DE LANÇAMENTO:", p["HORA INÍCIO LANÇAMENTO"]], ["HORÁRIO DE TÉRMINO:", p["HORA TÉRMINO"]], ["HORÁRIO DE MOLDAGEM:", p["HORA MOLDAGEM"]], ["", ""]],
    [["NOTA FISCAL / Nº CAMINHÃO", p.NOTA], ["VOLUME DA CARGA (m³)", rfNum(p["VOLUME NOTA (m³)"])], ["FORNECEDOR:", p.CONCRETEIRA], ["FCK DE PROJETO (Mpa):", rfNum(p["FCK PROJETO"])], ["SLUMP DE PROJETO (mm)", p["SLUMP NOTA"]], ["SLUMP BETONEIRA(mm)", p["SLUMP LOCAL"]], ["QUANTIDADES DE CP's", r.qtdCps]],
    [["ÁGUA RETIDA NA BETONEIRA:", rfNum(p["ÁGUA RETIDA"])], ["ÁGUA ADICIONADA:", rfNum(p["ÁGUA ADICIONADA"])], ["IDENTIFICAÇÃO BETONEIRA:", vazio(p.BETONEIRA) ? "" : "BT " + p.BETONEIRA], ["CLIMA:", r.clima], ["TIPO DE LANÇAMENTO:", r.tipoLancamento], ["RESPONSÁVEL MOLDAGEM:", r.respMoldagem], ["", ""]],
  ];
  const amLin = Array.from({ length: 7 }, (_, i) => `<tr>${amCols.map(col => { const [l, v] = col[i]; return `<td class="lb">${l}</td><td class="vl">${l ? D(v) : ""}</td>`; }).join("")}</tr>`).join("");
  const cps = linhasCp(p).map(c => `<tr class="v"><td><b>${D(c.cp)}</b></td><td>${D(c.idade)}</td><td>${D(rfData(c.data))}</td><td>${c.altura}</td><td>${c.diametro}</td><td>${D(rfNum(c.carga))}</td><td>${D(c.resist === "" ? "" : String(Math.round(c.resist * 1000) / 1000).replace(".", ","))}</td><td>${c.tensao}</td><td>${D(c.resp)}</td></tr>`).join("");
  const tags = Array.isArray(r.instrumentos) && r.instrumentos.length ? r.instrumentos : [""];
  const ins = tags.map(t => {
    const i = (instrumentos || []).find(x => x.TAG === t), venc = instrumentoVencido(i, data);
    return `<tr class="v${venc ? " venc" : ""}"><td>${D(i ? i.EQUIPAMENTO : t)}</td><td>${D(i && i.CERTIFICADO)}</td><td>${D(t)}</td><td>${D(i && rfData(i.VENCIMENTO))}${venc ? " (VENCIDO)" : ""}</td></tr>`;
  }).join("");
  const aco = Array.from({ length: Math.max(7, Array.isArray(r.aco) ? Math.min(ACO_MAX, r.aco.length) : 0) }, (_, i) => (Array.isArray(r.aco) && r.aco[i]) || {});
  const acoLin = aco.map(a => `<tr class="v"><td>${D(a.bitola)}</td><td>${D(a.certificado)}</td><td>${D(a.nota)}</td></tr>`).join("");
  const slashSvg = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><line x1="0" y1="0" x2="100" y2="100" stroke="#000" stroke-width="0.8" vector-effect="non-scaling-stroke"/></svg>`;
  const fotos = r.fotos && typeof r.fotos === "object" ? r.fotos : {};
  const fotoCols = [["armacao", "ARMAÇÃO"], ["forma", "FORMA"], ["formaArmacao", "FORMA COM ARMAÇÃO"], ["concretagem", "CONCRETAGEM"]];
  const fotoCells = fotoCols.map(([k]) => fotos[k] ? `<td><img src="${rfEsc(fotos[k])}" alt=""></td>` : `<td class="slash">${slashSvg}</td>`).join("");
  const ap = r.aprovacao || "";
  return `<section class="pg">
<table class="cab"><tr><td class="lg"><img src="${rfEsc(logo)}" alt=""></td><td class="tit">RELATÓRIO GERAL DE INSPEÇÃO DE FORMAS, ARMADURAS, CURA E COMPRESSÃO DE CORPOS DE PROVA</td>
<td class="mt"><table><tr><td class="lb">Nº Relatório</td><td class="vl">${D(r.numero)}</td></tr><tr><td class="lb">Data:</td><td class="vl">${D(rfData(data))}</td></tr><tr><td class="lb">REV:</td><td class="vl">${D(r.rev)}</td></tr></table></td></tr></table>
<table class="idtab"><tr>${f("CLIENTE:", r.cliente, 2)}${f("DESENHO/REV:", r.desenhoRev, 2)}${f("nº Plannix", p.PLANNIX, 2)}</tr>
<tr>${f("OBRA/PROJETO:", p.OBRA, 2)}${f("PEÇA A SER CONCRETADA:", [p["NOME DA PEÇA"], p["PARTE CONCRETADA"]].filter(x => !vazio(x)).join(" – "), 2)}${f("Carga", p.CARGA, 2)}</tr>
<tr>${f("LOCAL/AREA:", p.LOCAL, 6)}</tr>
<tr>${f("NATUREZA DO SERVIÇO:", r.natureza, 6)}</tr></table>
<div class="g3">${bloco("formas", ds.formas)}${bloco("armacao", ds.armacao)}${bloco("embutidos", ds.embutidos, embTab)}</div>
<table><tr><th>${CHECK_TITULOS.seguranca}</th></tr></table>
<div class="g3">${segTab(seg.slice(0, 3))}${segTab(seg.slice(3, 6))}${segTab(seg.slice(6))}</div>
<table class="am"><tr><th colspan="6">DADOS DA AMOSTRAGEM</th></tr>${amLin}</table>
<table><tr class="hd"><td>CP(nº)</td><td>IDADE</td><td>DATA RUPTURA</td><td>ALTURA (cm)</td><td>DIÂMETRO (cm)</td><td>CARGA</td><td>RESISTÊNCIA</td><td>TENSÃO MAX</td><td>RESPONSÁVEL</td></tr>${cps}</table>
<div class="g2"><table><tr><th colspan="4">INSTRUMENTAÇÃO</th></tr><tr class="hd"><td>INSTRUMENTO:</td><td>CERTIFICADO</td><td>TAG</td><td>VENCIMENTO</td></tr>${ins}</table>
<table><tr><th colspan="3">OUTRAS RASTREABILIDADES E PARTICULARIDADES</th></tr><tr class="hd"><td colspan="3">Rastrabilidade aço:</td></tr><tr class="hd"><td>BITOLA (mm)</td><td>NÚMERO DO CERTIFICADO</td><td>Nº NOTA</td></tr>${acoLin}</table></div>
<table><tr><th>OBSERVAÇÃO</th></tr><tr>${vazio(r.obs) ? `<td class="obsbox slash">${slashSvg}</td>` : `<td class="obsbox">${rfEsc(r.obs)}</td>`}</tr></table>
<table class="fotos"><tr><th colspan="4" style="text-align:left">Fotos:</th></tr><tr class="hd">${fotoCols.map(([, t]) => `<td>${t}</td>`).join("")}</tr><tr>${fotoCells}</tr></table>
<table><tr><th>Inspeção:</th></tr></table>
<div class="insp"><div class="asses"><div>Produção</div><div>Inspetor de Qualidade</div><div>Controle da Qualidade</div><div>Responsável</div></div>
<div class="aprov"><div class="chk"><span class="box">${ap === "APROVADO" ? "✓" : ""}</span> APROVADO</div><div class="chk"><span class="box">${ap === "REPROVADO" ? "✓" : ""}</span> REPROVADO</div></div></div>
</section>`;
}
function htmlRelatorio(peca, instrumentos, hoje, logo = "icon-192.png") {
  const lista = [].concat(peca), n = lista.length === 1 ? (rifaDe(lista[0]) || {}).numero : "";
  const titulo = "RIFA-MCP" + (n ? " " + String(n).replace("/", "-") : lista.length > 1 ? " (" + lista.length + " relatórios)" : "");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${rfEsc(titulo)}</title><style>${RF_CSS}</style></head><body>
<div class="bar"><button onclick="print()">Imprimir / Salvar PDF</button><span>A4 retrato · no diálogo de impressão escolha "Salvar como PDF"</span></div>
${lista.map(p => rfPagina(p, instrumentos, hoje, logo)).join("\n")}</body></html>`;
}

if (typeof module !== "undefined") module.exports = { resistencia, somaDias, diasEntre, datasRompimento, statusPeca, statusInstrumento, rompimentos, agendaRompimentos, duplicarPeca, ordenarInstrumentos, resumoObras, somaMeses, proximaCalibracao, diasParaVencer, abasQualidade, conforme, resistDe,
  ROMPIMENTOS_PADRAO, parseRompimentos, rotuloRompimento, rompimentosDe,
  COLUNAS_PECAS, COLUNAS_INSTRUMENTOS, COLUNAS_EXCEL_PECAS, GRUPOS_PECAS, SITUACOES_INSTRUMENTO,
  CHECK_ITENS, CHECK_TITULOS, CHECK_VALORES, CLIMAS, NATUREZA_PADRAO, ACO_MAX, EMBUTIDOS_MAX, RIFA_COPIA, dadosPeca, rifaDe, proximoNumeroRifa, numeroRifaDuplicado, linhasCp, ultimoRifaDaObra, rifaPadrao, instrumentoVencido, htmlRelatorio };
