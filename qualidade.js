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

// Corpos de prova do relatório: EXC (se a peça tem), R7 e R28. CP nº = NOTA-sequência. Ainda sem carga: mostra a data prevista.
function linhasCp(p) {
  const resp = (rifaDe(p) || {}).respRompimento || "", nota = vazio(p.NOTA) ? "" : String(p.NOTA);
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
const RF_CSS = `@page{size:A4 portrait;margin:8mm}*{box-sizing:border-box}
body{margin:0;font:9px/1.2 Arial,Helvetica,sans-serif;color:#000;background:#d9dde2;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{position:sticky;top:0;background:#1f2933;color:#fff;padding:8px 12px;display:flex;gap:10px;align-items:center;font-size:13px}.bar button{font:inherit;padding:6px 14px;cursor:pointer}
.pg{width:210mm;margin:10px auto;padding:8mm;background:#fff;box-shadow:0 1px 6px #0004}.pg+.pg{break-before:page}
table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #000;padding:1px 3px;vertical-align:middle;overflow-wrap:anywhere}
th{background:#e5e7eb;font-size:9px;text-align:center}.sp{margin-top:2mm}
i{display:block;font-style:normal;font-size:6.5px;color:#444;text-transform:uppercase;line-height:1.1}b{font-size:9px}
.cab td{height:15mm}.cab .tit{text-align:center;font-weight:bold;font-size:11px}.cab .lg{width:24mm;text-align:center}.cab img{max-height:13mm;max-width:22mm}.cab .mt{width:34mm;padding:0}.cab .mt td{height:5mm}
.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:2mm;margin-top:2mm;align-items:start}.g2{display:grid;grid-template-columns:1fr 1fr;gap:2mm;margin-top:2mm}
.hd td{text-align:center;font-size:8px;background:#f3f4f6}.x{text-align:center;font-weight:bold}.cx{width:8mm}.it{font-size:8.5px}
.t{margin-top:2mm}.v td{text-align:center}.venc,.venc b,.venc td{color:#c00;font-weight:bold}.ass{margin-top:7mm;display:grid;grid-template-columns:1fr 1fr;gap:16mm;text-align:center}
.ass div{border-top:1px solid #000;padding-top:1px}.obs{height:16mm;vertical-align:top;white-space:pre-wrap}
@media print{body{background:#fff}.bar{display:none}.pg{margin:0;padding:0;width:auto;box-shadow:none}}`;

function rfPagina(p, instrumentos, hoje, logo) {
  const r = rifaDe(p) || rifaPadrao(p, null, hoje), data = r.data || hoje, D = rfDash, ck = r.check || {}, ds = r.desenhos || {};
  const f = (rot, v, span) => `<td${span ? ` colspan="${span}"` : ""}><i>${rot}</i><b>${D(v)}</b></td>`;
  const lin = (s, itens = CHECK_ITENS[s]) => itens.map(it => `<tr><td class="it">${rfEsc(it)}</td>${CHECK_VALORES.map(v => `<td class="x">${(ck[s] || {})[it] === v ? "x" : ""}</td>`).join("")}</tr>`).join("");
  const cg = `<colgroup><col><col class="cx"><col class="cx"><col class="cx"></colgroup>`, cab = `<tr class="hd"><td></td><td>SIM</td><td>NÃO</td><td>N/A</td></tr>`;
  const bloco = (s, des) => `<table>${cg}<tr><th colspan="4">${CHECK_TITULOS[s]}</th></tr><tr><td colspan="4"><i>Desenho</i><b>${D(des)}</b></td></tr>${cab}${lin(s)}</table>`;
  const emb = Array.from({ length: EMBUTIDOS_MAX }, (_, i) => (Array.isArray(r.embutidosTab) && r.embutidosTab[i]) || {});
  const seg = CHECK_ITENS.seguranca, meio = Math.ceil(seg.length / 2);
  const segTab = itens => `<table>${cg}${cab}${lin("seguranca", itens)}</table>`;
  const am = [["Data", rfData(p.DATA)], ["Nota fiscal / Nº caminhão", p.NOTA], ["Água retida na betoneira", rfNum(p["ÁGUA RETIDA"])], ["Água adicionada", rfNum(p["ÁGUA ADICIONADA"])],
    ["Horário de saída da usina", p["HORA SAÍDA USINA"]], ["Chegada na obra", p["HORA CHEGADA OBRA"]], ["Início de lançamento", p["HORA INÍCIO LANÇAMENTO"]], ["Término", p["HORA TÉRMINO"]],
    ["Moldagem", p["HORA MOLDAGEM"]], ["Volume da carga (m³)", rfNum(p["VOLUME NOTA (m³)"])], ["Fornecedor", p.CONCRETEIRA], ["Identificação betoneira", vazio(p.BETONEIRA) ? "" : "BT " + p.BETONEIRA],
    ["FCK de projeto (Mpa)", rfNum(p["FCK PROJETO"])], ["Slump de projeto (mm)", p["SLUMP NOTA"]], ["Slump betoneira (mm)", p["SLUMP LOCAL"]], ["Clima", r.clima],
    ["Tipo de lançamento", r.tipoLancamento], ["Responsável moldagem", r.respMoldagem], ["Quantidade de CP's", r.qtdCps]];
  while (am.length % 5) am.push(["", ""]);
  const amLin = Array.from({ length: am.length / 5 }, (_, i) => `<tr>${am.slice(i * 5, i * 5 + 5).map(([a, v]) => f(a, v)).join("")}</tr>`).join("");
  const cps = linhasCp(p).map(c => `<tr class="v"><td>${D(c.cp)}</td><td>${D(c.idade)}</td><td>${D(rfData(c.data))}</td><td>${c.altura}</td><td>${c.diametro}</td><td>${D(rfNum(c.carga))}</td><td>${D(c.resist === "" ? "" : String(Math.round(c.resist * 100) / 100).replace(".", ","))}</td><td>${c.tensao}</td><td>${D(c.resp)}</td></tr>`).join("");
  const tags = Array.isArray(r.instrumentos) && r.instrumentos.length ? r.instrumentos : [""];
  const ins = tags.map(t => {
    const i = (instrumentos || []).find(x => x.TAG === t), venc = instrumentoVencido(i, data);
    return `<tr class="v${venc ? " venc" : ""}"><td>${D(i ? i.EQUIPAMENTO : t)}</td><td>${D(i && i.CERTIFICADO)}</td><td>${D(t)}</td><td>${D(i && rfData(i.VENCIMENTO))}${venc ? " (VENCIDO)" : ""}</td></tr>`;
  }).join("");
  const aco = Array.isArray(r.aco) ? r.aco.slice(0, ACO_MAX) : [];
  const acoLin = Array.from({ length: Math.max(3, aco.length) }, (_, i) => `<tr class="v"><td>${D((aco[i] || {}).bitola)}</td><td>${D((aco[i] || {}).certificado)}</td><td>${D((aco[i] || {}).nota)}</td></tr>`).join("");
  return `<section class="pg">
<table class="cab"><tr><td class="lg"><img src="${rfEsc(logo)}" alt=""></td><td class="tit">RELATÓRIO GERAL DE INSPEÇÃO DE FORMAS, ARMADURAS E EMBUTIDOS</td>
<td class="mt"><table><tr>${f("Nº Relatório", r.numero)}</tr><tr>${f("Data", rfData(data))}</tr><tr>${f("Rev", r.rev)}</tr></table></td></tr></table>
<table class="t"><tr>${f("Cliente", r.cliente, 3)}${f("Desenho/Rev", r.desenhoRev, 2)}${f("Nº Plannix", p.PLANNIX)}</tr>
<tr>${f("Obra/Projeto", p.OBRA, 3)}${f("Peça à ser concretada", [p["NOME DA PEÇA"], p["PARTE CONCRETADA"]].filter(x => !vazio(x)).join(" – "), 2)}${f("Carga", p.CARGA)}</tr>
<tr>${f("Local/Área", p.LOCAL, 3)}${f("Natureza do serviço", r.natureza, 3)}</tr></table>
<div class="g3">${bloco("formas", ds.formas)}${bloco("armacao", ds.armacao)}<div>${bloco("embutidos", ds.embutidos)}
<table class="sp"><tr class="hd"><td>TAG</td><td>QTD</td><td>REF</td></tr>${emb.map(e => `<tr class="v"><td>${D(e.tag)}</td><td>${D(e.qtd)}</td><td>${D(e.ref)}</td></tr>`).join("")}</table></div></div>
<table class="t"><tr><th>${CHECK_TITULOS.seguranca}</th></tr></table>
<div class="g2" style="margin-top:0">${segTab(seg.slice(0, meio))}${segTab(seg.slice(meio))}</div>
<table class="t"><tr><th colspan="5">DADOS DA AMOSTRAGEM</th></tr>${amLin}</table>
<table class="t"><tr class="hd"><td>CP</td><td>IDADE</td><td>DATA RUPTURA</td><td>ALTURA (cm)</td><td>DIÂMETRO (cm)</td><td>CARGA</td><td>RESISTÊNCIA</td><td>TENSÃO MAX</td><td>RESPONSÁVEL</td></tr>${cps}</table>
<table class="t"><tr><th colspan="4">INSTRUMENTAÇÃO</th></tr><tr class="hd"><td>INSTRUMENTO</td><td>CERTIFICADO</td><td>TAG</td><td>VENCIMENTO</td></tr>${ins}</table>
<div class="g2"><table><tr><th colspan="3">OUTRAS RASTREABILIDADES — Rastreabilidade aço</th></tr><tr class="hd"><td>BITOLA (mm)</td><td>NÚMERO DO CERTIFICADO</td><td>Nº NOTA</td></tr>${acoLin}</table>
<table><tr><th>OBSERVAÇÃO</th></tr><tr><td class="obs">${rfEsc(r.obs)}</td></tr></table></div>
<div class="ass"><div>Inspetor de Qualidade</div><div>Responsável</div></div>
</section>`;
}
function htmlRelatorio(peca, instrumentos, hoje, logo = "icon-192.png") {
  const lista = [].concat(peca), n = lista.length === 1 ? (rifaDe(lista[0]) || {}).numero : "";
  const titulo = "RIFA-MCP" + (n ? " " + String(n).replace("/", "-") : lista.length > 1 ? " (" + lista.length + " relatórios)" : "");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${rfEsc(titulo)}</title><style>${RF_CSS}</style></head><body>
<div class="bar"><button onclick="print()">Imprimir / Salvar PDF</button><span>A4 retrato · no diálogo de impressão escolha "Salvar como PDF"</span></div>
${lista.map(p => rfPagina(p, instrumentos, hoje, logo)).join("\n")}</body></html>`;
}

if (typeof module !== "undefined") module.exports = { resistencia, somaDias, diasEntre, datasRompimento, statusPeca, statusInstrumento, rompimentos, agendaRompimentos, duplicarPeca, ordenarInstrumentos, resumoObras, abasQualidade, conforme, resistDe,
  COLUNAS_PECAS, COLUNAS_INSTRUMENTOS, COLUNAS_EXCEL_PECAS, GRUPOS_PECAS, SITUACOES_INSTRUMENTO,
  CHECK_ITENS, CHECK_TITULOS, CHECK_VALORES, CLIMAS, NATUREZA_PADRAO, ACO_MAX, EMBUTIDOS_MAX, RIFA_COPIA, dadosPeca, rifaDe, proximoNumeroRifa, numeroRifaDuplicado, linhasCp, ultimoRifaDaObra, rifaPadrao, instrumentoVencido, htmlRelatorio };
