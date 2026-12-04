// Módulo Logística (frota): regras puras (aluguel imputado, rateio do mês, abas do Excel). Roda no navegador e no Node.
const SEM_APONTAMENTO = "SEM APONTAMENTO", PATIO = "PÁTIO / PARADO", CUSTO_POS_VENDA = "CUSTO APÓS A VENDA";
const TIPOS_CUSTO = ["Combustível", "Manutenção", "Pneus", "Seguro", "IPVA/Licenciamento", "Outros"];
const CATEGORIAS_FROTA = ["Cavalo mecânico", "Carreta", "Caminhão", "Caminhão munck", "Guindaste", "Empilhadeira", "Retroescavadeira", "Veículo leve", "Outro"];

// Campos específicos por tipo de equipamento (guardados em DADOS, JSON {chave: valor}): chave -> [rótulo, tipo, opções].
// Tipos: t texto, s lista (texto), n número >= 0, d data (yyyy-mm-dd). O servidor (FROTA_DADOS em Code.gs) tem as mesmas chaves e tipos: um teste compara.
const CAMPOS_FROTA = {
  chassi: ["Chassi", "t"], renavam: ["Renavam", "t"], marca: ["Marca", "t"], modelo: ["Modelo", "t"], anoModelo: ["Ano/modelo", "t"], cor: ["Cor", "t"],
  combustivel: ["Combustível", "s", ["Gasolina", "Etanol", "Flex", "Diesel", "Elétrico", "Híbrido", "GNV"]],
  seguradora: ["Seguradora / apólice", "t"], rastreador: ["Rastreador", "t"], kmAtual: ["Km atual", "n"],
  vencLicenciamento: ["Vencimento do licenciamento (CRLV)", "d"], vencSeguro: ["Vencimento do seguro", "d"],
  proxRevisaoData: ["Próxima revisão (data)", "d"], proxRevisaoKm: ["Próxima revisão (km)", "n"],
  tracao: ["Tração", "s", ["4x2", "6x2", "6x4", "8x4"]], cmt: ["CMT (t)", "n"],
  tipoCarreta: ["Tipo de carreta", "s", ["Prancha", "Prancha rebaixada", "Extensível", "Baú", "Graneleira", "Sider", "Tanque", "Outra"]],
  eixos: ["Eixos", "n"], capacidadeCarga: ["Capacidade de carga (t)", "n"], comprimento: ["Comprimento (m)", "n"],
  capacidadeTm: ["Capacidade (t·m)", "n"], alcanceLanca: ["Alcance da lança (m)", "n"], numSerie: ["Nº de série", "t"],
  validadeLaudo: ["Validade do laudo / ART (NR-11/NR-12)", "d"], ultimaInspecao: ["Última inspeção", "d"],
  horimetro: ["Horímetro (h)", "n"], capacidade: ["Capacidade (t)", "n"], combustivelMaq: ["Combustível da máquina", "s", ["GLP", "Diesel", "Elétrica", "Gasolina"]],
  proxRevisaoHoras: ["Próxima revisão (h)", "n"], alturaElevacao: ["Altura de elevação (m)", "n"],
  dataVenda: ["Data da venda", "d"], valorVenda: ["Valor da venda (R$)", "n"], comprador: ["Comprador", "t"],
};
// grupo "Venda": vale para toda categoria e só aparece com Situação = Vendido (fora de camposDaCategoria)
const CAMPOS_VENDA = ["dataVenda", "valorVenda", "comprador"];
const _VEIC = ["chassi", "renavam", "marca", "modelo", "anoModelo", "cor", "combustivel", "kmAtual", "vencLicenciamento", "seguradora", "vencSeguro", "rastreador", "proxRevisaoData", "proxRevisaoKm"];
const _MAQ = ["numSerie", "horimetro", "capacidade", "combustivelMaq", "validadeLaudo", "proxRevisaoHoras"], _ICAMBO = ["numSerie", "validadeLaudo", "ultimaInspecao"];
const CAMPOS_POR_CATEGORIA = {
  "Veículo leve": _VEIC, "Caminhão": _VEIC, "Outro": _VEIC,
  "Cavalo mecânico": [..._VEIC, "tracao", "cmt"],
  "Carreta": ["chassi", "renavam", "marca", "modelo", "anoModelo", "vencLicenciamento", "seguradora", "vencSeguro", "rastreador", "tipoCarreta", "eixos", "capacidadeCarga", "comprimento"],
  "Caminhão munck": [..._VEIC, "capacidadeTm", "alcanceLanca", ..._ICAMBO], "Guindaste": [..._VEIC, "capacidadeTm", "alcanceLanca", ..._ICAMBO],
  "Empilhadeira": [..._MAQ, "alturaElevacao"], "Retroescavadeira": _MAQ,
};
// chaves visíveis para a categoria (sem diferenciar caixa); categoria fora da lista não tem campos
const camposDaCategoria = cat => CAMPOS_POR_CATEGORIA[CATEGORIAS_FROTA.find(c => c.toLowerCase() === String(cat || "").trim().toLowerCase())] || [];
// DADOS (texto JSON da planilha) -> objeto; qualquer coisa inválida vira {}
const dadosDe = v => { try { const o = JSON.parse(v && v.DADOS); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch (e) { return {}; } };
// Resumo para o cartão do veículo: até 2 fatos (Km, horímetro...) e alertas de vencimento (data anterior a `hoje`, yyyy-mm-dd)
function fatosVeiculo(v, hoje) {
  const d = dadosDe(v), n = k => (d[k] !== undefined && d[k] !== "" && Number.isFinite(Number(d[k])) ? Number(d[k]).toLocaleString("pt-BR") : "");
  const fatos = [["kmAtual", "Km ", ""], ["horimetro", "Horímetro ", " h"], ["capacidadeTm", "Capacidade ", " t·m"], ["capacidade", "Capacidade ", " t"]]
    .filter(([k]) => n(k)).map(([k, a, b]) => a + n(k) + b).slice(0, 2);
  const vencido = k => /^\d{4}-\d{2}-\d{2}$/.test(d[k] || "") && d[k] < hoje;
  return { fatos, alertas: [...(vencido("vencLicenciamento") ? ["Licenciamento vencido"] : []), ...(vencido("validadeLaudo") ? ["Laudo vencido"] : [])] };
}

// ---- Completude do cadastro (barra "Cadastro 70%", banner e modo guiado "Completar agora") ----
// REGRAS EM UM LUGAR: _ITENS define cada item (rótulo + teste) e _CHECK diz quais itens cada categoria exige, além de _BASE.
// Chave do item: nome da coluna do veículo, "IDENT" / "AQUISICAO" (itens compostos) ou "d:<campo>" (campo de DADOS, rótulo vem de CAMPOS_FROTA).
// Só vale para veículo ativo (ATIVO diferente de NÃO e VENDIDO, como lgAtivo na tela); inativo e vendido devolvem null e são ignorados.
const _tem = x => x !== undefined && x !== null && String(x).trim() !== "";
const _ehData = x => /^\d{4}-\d{2}-\d{2}/.test(String(x || ""));
// Alugado: EMPRESA é locadora, ou valor de aquisição 0 com aluguel > 0 (veículo que não é nosso: não há o que informar de compra). null = item não se aplica.
const _alugado = v => /locadora|loca[cç][aã]o|aluguel/i.test(String(v.EMPRESA || "")) || (!(Number(v["VALOR AQUISIÇÃO"]) > 0) && Number(v["ALUGUEL MENSAL"]) > 0);
const _ITENS = {
  FOTO: ["Foto", v => _tem(v.FOTO)], "DESCRIÇÃO": ["Descrição", v => _tem(v["DESCRIÇÃO"])], CATEGORIA: ["Categoria", v => _tem(v.CATEGORIA)], EMPRESA: ["Empresa", v => _tem(v.EMPRESA)],
  IDENT: ["Código ou placa", v => _tem(v["CÓDIGO"]) || _tem(v.PLACA)], ANO: ["Ano", v => _tem(v.ANO)], "ALUGUEL MENSAL": ["Aluguel mensal", v => Number(v["ALUGUEL MENSAL"]) > 0],
  PLACA: ["Placa", v => _tem(v.PLACA)], "PREÇO FIPE": ["Preço FIPE", v => Number(v["PREÇO FIPE"]) > 0],
  AQUISICAO: ["Aquisição (valor e data)", v => (_alugado(v) ? null : Number(v["VALOR AQUISIÇÃO"]) > 0 && _ehData(v["DATA AQUISIÇÃO"]))],
};
const _BASE = ["FOTO", "DESCRIÇÃO", "CATEGORIA", "EMPRESA", "IDENT", "ANO", "ALUGUEL MENSAL"];
const _RODOVIARIO = ["PLACA", "PREÇO FIPE", "AQUISICAO", "d:chassi", "d:renavam", "d:marca", "d:modelo", "d:vencLicenciamento"], _MAQUINA = ["AQUISICAO", "d:numSerie", "d:horimetro"];
const _CHECK = {
  "Veículo leve": _RODOVIARIO, "Caminhão": _RODOVIARIO, "Cavalo mecânico": [..._RODOVIARIO, "d:tracao"], "Caminhão munck": [..._RODOVIARIO, "d:capacidadeTm", "d:validadeLaudo"],
  "Carreta": ["PLACA", "PREÇO FIPE", "AQUISICAO", "d:chassi", "d:renavam", "d:tipoCarreta", "d:eixos"], // sem marca/modelo
  "Guindaste": ["AQUISICAO", "d:numSerie", "d:capacidadeTm", "d:validadeLaudo"], // não é rodoviário: sem placa/FIPE/renavam/licenciamento
  "Empilhadeira": [..._MAQUINA, "d:validadeLaudo"], "Retroescavadeira": _MAQUINA, "Outro": [],
};
function pendenciasVeiculo(v) {
  if (!v || v.ATIVO === "NÃO" || v.ATIVO === "VENDIDO") return null;
  const cat = CATEGORIAS_FROTA.find(c => c.toLowerCase() === String(v.CATEGORIA || "").trim().toLowerCase()) || "Outro", d = dadosDe(v);
  const chaves = [..._BASE.filter(k => k !== "IDENT" || !_CHECK[cat].includes("PLACA")), ..._CHECK[cat]]; // veículo rodoviário já exige a placa: sem "Código ou placa" repetido
  const itens = chaves.map(k => { const [rot, ok] = k.startsWith("d:") ? [CAMPOS_FROTA[k.slice(2)][0], () => _tem(d[k.slice(2)])] : _ITENS[k]; return { chave: k, rotulo: rot, ok: ok(v) }; }).filter(i => i.ok !== null);
  const faltando = itens.filter(i => !i.ok).map(({ chave, rotulo }) => ({ chave, rotulo })), feitos = itens.length - faltando.length;
  return { total: itens.length, feitos, pct: faltando.length ? Math.min(99, Math.round(feitos / itens.length * 100)) : 100, faltando };
}
// Frota inteira (só ativos): % geral, itens mais faltantes (n veículos) e os incompletos do menos para o mais completo
function resumoPendencias(veiculos) {
  const ps = veiculos.map(v => ({ v, p: pendenciasVeiculo(v) })).filter(x => x.p), cont = {};
  ps.forEach(({ p }) => p.faltando.forEach(f => { (cont[f.chave] ||= { chave: f.chave, rotulo: f.rotulo, n: 0 }).n++; }));
  const total = ps.reduce((s, x) => s + x.p.total, 0), feitos = ps.reduce((s, x) => s + x.p.feitos, 0), incompletos = ps.filter(x => x.p.faltando.length);
  return { ativos: ps.length, pct: incompletos.length ? Math.min(99, Math.round(feitos / total * 100)) : 100, itens: Object.values(cont).sort((a, b) => b.n - a.n), incompletos: incompletos.sort((a, b) => a.p.pct - b.p.pct) };
}

// data da venda (yyyy-mm-dd) só se a situação é VENDIDO; "" caso contrário
const dataVenda = v => (v && v.ATIVO === "VENDIDO" && /^\d{4}-\d{2}-\d{2}$/.test(dadosDe(v).dataVenda || "") ? dadosDe(v).dataVenda : "");
const _centavos = x => Math.round((Number(x) || 0) * 100);
const _idxMes = m => { const [a, b] = String(m).split("-").map(Number); return a * 12 + b - 1; };
const _mesDe = i => Math.floor(i / 12) + "-" + String(i % 12 + 1).padStart(2, "0");
const _dataAq = v => /^\d{4}-\d{2}/.test(String(v["DATA AQUISIÇÃO"] || "")) ? String(v["DATA AQUISIÇÃO"]).slice(0, 7) : "";
// meses inteiros desde o mês da aquisição (0 no próprio mês); null se não há data
const _k = (v, mes) => { const a = _dataAq(v); return a ? _idxMes(mes) - _idxMes(a) : null; };

// Aluguel imputado: valor fixo por mês até quitar o valor de aquisição (V). V vazio/0 = sem limite.
// Centavos inteiros evitam que 0,1+0,2 deixe resíduo no último mês.
function aluguelDoMes(v, mes) {
  const R = _centavos(v["ALUGUEL MENSAL"]), V = _centavos(v["VALOR AQUISIÇÃO"]), k = _k(v, mes);
  const dv = dataVenda(v);
  if (R <= 0 || (k !== null && k < 0) || (dv && mes > dv.slice(0, 7))) return 0; // vendido: o mês da venda ainda é cobrado
  if (V <= 0) return R / 100; // sem limite (inclui veículo sem data de aquisição, ex.: alugado de terceiros)
  return k === null ? 0 : Math.min(R, Math.max(0, V - R * k)) / 100;
}
function saldoAmortizar(v, mes) {
  const R = _centavos(v["ALUGUEL MENSAL"]), V = _centavos(v["VALOR AQUISIÇÃO"]), k = _k(v, mes);
  if (V <= 0 || k === null) return V / 100;
  return Math.max(0, V - R * (k + 1)) / 100;
}
// último mês com cobrança; "" se não há como calcular (sem valor, sem aluguel ou sem data)
function mesQuitacao(v) {
  const R = _centavos(v["ALUGUEL MENSAL"]), V = _centavos(v["VALOR AQUISIÇÃO"]), a = _dataAq(v);
  return V <= 0 || R <= 0 || !a ? "" : _mesDe(_idxMes(a) + Math.ceil(V / R) - 1);
}

// Rateio do mês: cada dia com apontamento vale 1, dividido por igual entre as obras do dia.
// Carreta (VINCULADO A) usa os apontamentos do cavalo. Sem apontamento no mês: 100% em SEM APONTAMENTO.
// id do veículo -> data -> Set(obras) dos apontamentos do mês (dia sem obra não conta)
function _diasDoMes(apontamentos, mes) {
  const dias = {};
  apontamentos.filter(a => String(a.DATA).startsWith(mes)).forEach(a => {
    const d = ((dias[a["VEÍCULO"]] ||= {})[a.DATA] ||= new Set());
    String(a.OBRAS || "").split(";").map(s => s.trim()).filter(Boolean).forEach(o => d.add(o));
  });
  return dias;
}
const _doCavaloDe = veiculos => { const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v])); return v => { for (let i = 0; i < 5 && v["VINCULADO A"] && porId[v["VINCULADO A"]]; i++) v = porId[v["VINCULADO A"]]; return v; }; };
const _diasComObra = (dias, doCavalo, v) => Object.values(dias[String(doCavalo(v).ID)] || {}).filter(o => o.size).length;
// semAluguel = true: veículo (não inativo) sem aluguel mensal mas com apontamento no mês também gera linhas (aluguel 0, extra: true) para o detalhe do Excel
function rateioMes(veiculos, apontamentos, custos, mes, semAluguel) {
  const dias = _diasDoMes(apontamentos, mes), doCavalo = _doCavaloDe(veiculos);
  const saida = [];
  veiculos.forEach(v => {
    const dv = dataVenda(v);
    const posVenda = dv && mes > dv.slice(0, 7); // depois do mês da venda: sem aluguel; só custo lançado aparece, numa linha própria
    const al = aluguelDoMes(v, mes), cu = custos.filter(c => String(c.DATA).startsWith(mes) && String(c["VEÍCULO"]) === String(v.ID)).reduce((s, c) => s + (Number(c.VALOR) || 0), 0);
    const extra = !(al + cu > 0) && semAluguel && v.ATIVO !== "NÃO" && !posVenda && !(_centavos(v["ALUGUEL MENSAL"]) > 0) && _diasComObra(dias, doCavalo, v) > 0;
    if (!(al + cu > 0) && !extra) return;
    const porObra = {}; let total = 0;
    Object.values(dias[String(doCavalo(v).ID)] || {}).forEach(obras => {
      if (!obras.size) return;
      total++;
      obras.forEach(o => { porObra[o] = (porObra[o] || 0) + 1 / obras.size; });
    });
    const lista = total && !posVenda ? Object.entries(porObra).sort((a, b) => a[0].localeCompare(b[0], "pt-BR")) : [[posVenda ? CUSTO_POS_VENDA : SEM_APONTAMENTO, 0]];
    if (posVenda) total = 0;
    lista.forEach(([obra, d]) => {
      const fracao = total ? d / total : 1;
      saida.push({ veiculo: v.ID, obra, dias: d, fracao, aluguel: al * fracao, custos: cu * fracao, total: (al + cu) * fracao, ...(extra ? { extra: true } : {}) });
    });
  });
  return saida;
}

// Arredonda para centavos: por veículo, as linhas somam exatamente o aluguel e os custos dele
// (a diferença de centavos vai para a maior linha). total = aluguel + custos, em centavos.
function arredondarRateio(linhas) {
  const grupos = {};
  linhas.forEach(l => (grupos[l.veiculo] ||= []).push({ ...l }));
  return Object.values(grupos).flatMap(g => {
    const maior = g.reduce((m, l) => (l.fracao > m.fracao ? l : m), g[0]);
    ["aluguel", "custos"].forEach(c => {
      const alvo = _centavos(g.reduce((s, l) => s + l[c], 0));
      g.forEach(l => { l[c] = _centavos(l[c]); });
      maior[c] += alvo - g.reduce((s, l) => s + l[c], 0);
    });
    g.forEach(l => { l.total = (l.aluguel + l.custos) / 100; l.aluguel /= 100; l.custos /= 100; });
    return g;
  });
}

// Resumo por obra a partir de linhas já arredondadas
function resumoPorObra(linhas) {
  const m = {};
  linhas.forEach(l => { const o = (m[l.obra] ||= { obra: l.obra, aluguel: 0, custos: 0, total: 0 }); o.aluguel += l.aluguel; o.custos += l.custos; o.total += l.total; });
  const lista = Object.values(m).map(o => ({ obra: o.obra, aluguel: _centavos(o.aluguel) / 100, custos: _centavos(o.custos) / 100, total: _centavos(o.total) / 100 }));
  return lista.sort((a, b) => (a.obra === SEM_APONTAMENTO) - (b.obra === SEM_APONTAMENTO) || a.obra.localeCompare(b.obra, "pt-BR"));
}

const SITUACAO = { "NÃO": "Inativo", VENDIDO: "Vendido" }, vendido = v => v.ATIVO === "VENDIDO";
const _r2 = x => Math.round(x * 100) / 100;
const _soma = (l, c) => _r2(l.reduce((s, x) => s + x[c], 0));
// "012-ARN-2026 - VALE VERDE — SUPER ESTRUTURAS" -> { codigo, obra, etapa } (valor completo no programa, colunas separadas no Excel)
function partesCentro(valor) {
  const i = String(valor).indexOf(" — "), ob = (i < 0 ? String(valor) : String(valor).slice(0, i)).trim(), et = i < 0 ? "" : String(valor).slice(i + 3).trim();
  const m = /^(\d{3}-[A-Z]{2,6}-\d{4})\s*-\s*(.+)$/.exec(ob);
  return { codigo: m ? m[1] : "", obra: m ? m[2].trim() : ob, etapa: et };
}
// ATIVIDADES do servidor = texto livre de cada local, na ordem de OBRAS. Novo: JSON ["texto", ""]; antigo: "a, b; c" (cada grupo vira "a, b").
// n (opcional) fixa o tamanho do resultado. Posição = posição em OBRAS.
function lerAtividadesFrota(txt, n) {
  const s = String(txt || "").trim();
  let a = null;
  if (s.startsWith("[")) { try { a = JSON.parse(s); } catch (e) { /* cai no formato antigo */ } }
  if (!Array.isArray(a)) a = s.split(";").map(g => g.split(",").map(x => x.trim()).filter(Boolean).join(", "));
  a = a.map(x => String(x == null ? "" : x).trim());
  if (n != null) { a.length = Math.min(a.length, n); while (a.length < n) a.push(""); }
  return a;
}
// ["texto", ""] -> string para a coluna ATIVIDADES ("" se tudo vazio)
const gravarAtividadesFrota = arr => (arr.some(x => String(x || "").trim()) ? JSON.stringify(arr.map(x => String(x || "").trim())) : "");
// Linha de apontamento -> "LOCAL: texto | LOCAL2: texto2" (locais sem atividade ficam de fora; centro com o texto completo)
function textoAtividades(a) {
  const g = lerAtividadesFrota(a.ATIVIDADES);
  return String(a.OBRAS || "").split(";").map((o, i) => (g[i] ? o.trim() + ": " + g[i] : "")).filter(Boolean).join(" | ");
}
// Abas do Excel para a controladoria (entrada de gerarXlsx)
function abasRateio(veiculos, apontamentos, custos, mes) {
  const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v]));
  const cod = id => (porId[id] ? porId[id]["CÓDIGO"] : id), pl = id => (porId[id] ? porId[id].PLACA : "");
  const mesAp = apontamentos.filter(a => String(a.DATA).startsWith(mes)), mesCu = custos.filter(c => String(c.DATA).startsWith(mes));
  const ratDet = arredondarRateio(rateioMes(veiculos, apontamentos, custos, mes, true)), rat = ratDet.filter(l => !l.extra); // o resumo não ganha centros com R$ 0
  const obras = resumoPorObra(rat), totalGeral = _soma(obras, "total");
  const det = ratDet.map(l => ({ ...l, v: porId[l.veiculo] })).sort((a, b) => a.obra.localeCompare(b.obra, "pt-BR") || String(a.v["CÓDIGO"]).localeCompare(String(b.v["CÓDIGO"]), "pt-BR", { numeric: true }));
  return [
    { nome: "Resumo por Centro de Custo", cabecalho: ["Código", "Centro de custo / Obra", "Etapa", "Aluguel imputado", "Custos", "Total", "% do total"], larguras: [16, 28, 24, 18, 16, 16, 12],
      linhas: obras.map(o => { const p = partesCentro(o.obra); return [p.codigo, p.obra, p.etapa, o.aluguel, o.custos, o.total, totalGeral ? o.total / totalGeral : 0]; }),
      formatos: { 3: "moeda", 4: "moeda", 5: "moeda", 6: "pct" }, totais: ["TOTAL", "", "", _soma(obras, "aluguel"), _soma(obras, "custos"), totalGeral, totalGeral ? 1 : 0] },
    { nome: "Rateio Detalhado", cabecalho: ["Código", "Centro de custo / Obra", "Etapa", "Código veículo", "Placa", "Descrição", "Categoria", "Empresa", "Dias", "%", "Aluguel", "Custos", "Total", "Observação"],
      larguras: [16, 28, 24, 12, 11, 32, 20, 20, 8, 9, 15, 15, 15, 24],
      linhas: det.map(l => { const p = partesCentro(l.obra); return [p.codigo, p.obra, p.etapa, l.v["CÓDIGO"], l.v.PLACA, l.v["DESCRIÇÃO"], l.v.CATEGORIA, l.v.EMPRESA, l.dias, l.fracao, l.aluguel, l.custos, l.total, !(_centavos(l.v["ALUGUEL MENSAL"]) > 0) && l.v.ATIVO !== "NÃO" && l.obra !== SEM_APONTAMENTO && l.obra !== CUSTO_POS_VENDA ? "⚠ sem aluguel cadastrado" : ""]; }),
      formatos: { 8: "num1", 9: "pct", 10: "moeda", 11: "moeda", 12: "moeda" }, totais: ["TOTAL", "", "", "", "", "", "", "", "", "", _soma(det, "aluguel"), _soma(det, "custos"), _soma(det, "total"), ""] },
    { nome: "Veículos", cabecalho: ["Código", "Placa", "Descrição", "Categoria", "Empresa", "Ano", "Preço FIPE", "Valor aquisição", "Data aquisição", "Aluguel mensal", "Vinculado a", "Situação", "Data da venda", "Valor da venda", "Aluguel do mês", "Saldo a amortizar", "Quitação prevista", "Observações"],
      larguras: [12, 11, 32, 20, 20, 7, 15, 16, 14, 15, 12, 10, 14, 15, 15, 16, 16, 30],
      linhas: veiculos.map(v => [v["CÓDIGO"], v.PLACA, v["DESCRIÇÃO"], v.CATEGORIA, v.EMPRESA, v.ANO, v["PREÇO FIPE"], v["VALOR AQUISIÇÃO"], v["DATA AQUISIÇÃO"], v["ALUGUEL MENSAL"],
        v["VINCULADO A"] ? cod(v["VINCULADO A"]) : "", SITUACAO[v.ATIVO] || "Ativo", dataVenda(v), vendido(v) && dadosDe(v).valorVenda ? Number(dadosDe(v).valorVenda) : "",
        aluguelDoMes(v, mes), vendido(v) ? "" : saldoAmortizar(v, mes), vendido(v) ? "" : mesQuitacao(v), v["OBSERVAÇÕES"]]),
      formatos: { 6: "moeda", 7: "moeda", 8: "data", 9: "moeda", 12: "data", 13: "moeda", 14: "moeda", 15: "moeda" } },
    { nome: "Apontamentos", cabecalho: ["Data", "Código", "Placa", "Centros de custo / Obras", "Motorista", "Local", "Observação", "Atividades"], larguras: [12, 12, 11, 40, 26, 26, 36, 50],
      linhas: mesAp.slice().sort((a, b) => a.DATA.localeCompare(b.DATA) || String(cod(a["VEÍCULO"])).localeCompare(String(cod(b["VEÍCULO"])), "pt-BR", { numeric: true }))
        .map(a => [a.DATA, cod(a["VEÍCULO"]), pl(a["VEÍCULO"]), a.OBRAS, a.MOTORISTA, a.LOCAL || "", a["OBSERVAÇÃO"], textoAtividades(a)]), formatos: { 0: "data" } },
    { nome: "Custos", cabecalho: ["Data", "Código", "Placa", "Tipo", "Descrição", "Valor"], larguras: [12, 12, 11, 22, 40, 15],
      linhas: mesCu.slice().sort((a, b) => a.DATA.localeCompare(b.DATA)).map(c => [c.DATA, cod(c["VEÍCULO"]), pl(c["VEÍCULO"]), c.TIPO, c["DESCRIÇÃO"], Number(c.VALOR) || 0]),
      formatos: { 0: "data", 5: "moeda" }, totais: ["TOTAL", "", "", "", "", _r2(mesCu.reduce((s, c) => s + (Number(c.VALOR) || 0), 0))] },
    fichaTecnica(veiculos),
    abaPendencias(veiculos, apontamentos, mes),
  ];
}
function abaPendencias(veiculos, apontamentos, mes) {
  const dias = _diasDoMes(apontamentos, mes), doCavalo = _doCavaloDe(veiculos);
  const ls = veiculos.map(v => ({ v, p: pendenciasVeiculo(v) })).filter(x => x.p && x.p.faltando.length).map(x => ({ ...x, semAl: !(_centavos(x.v["ALUGUEL MENSAL"]) > 0), d: _diasComObra(dias, doCavalo, x.v) }))
    .sort((a, b) => b.semAl - a.semAl || a.p.pct - b.p.pct || String(a.v["CÓDIGO"] || a.v.PLACA).localeCompare(String(b.v["CÓDIGO"] || b.v.PLACA), "pt-BR", { numeric: true }));
  return { nome: "Pendências", cabecalho: ["Grupo", "Código", "Placa", "Descrição", "Categoria", "Cadastro (%)", "Sem aluguel (SIM/NÃO)", "Dias apontados no mês", "Itens faltando"], larguras: [14, 12, 11, 32, 20, 12, 12, 14, 70],
    linhas: ls.map(({ v, p, semAl, d }) => [_ROT_GRUPO[grupoFrota(v.CATEGORIA)], v["CÓDIGO"], v.PLACA, v["DESCRIÇÃO"], v.CATEGORIA, p.pct / 100, semAl ? "SIM" : "NÃO", d, p.faltando.map(f => f.rotulo).join(", ")]),
    formatos: { 5: "pct", 7: "num1" } };
}

// Ficha técnica: uma coluna por campo do catálogo que tenha valor em pelo menos um veículo
function fichaTecnica(veiculos) {
  const dados = veiculos.map(dadosDe), ks = Object.keys(CAMPOS_FROTA).filter(k => dados.some(d => d[k] !== undefined && d[k] !== ""));
  const val = (d, k) => (d[k] === undefined || d[k] === "" ? "" : CAMPOS_FROTA[k][1] === "n" && Number.isFinite(Number(d[k])) ? Number(d[k]) : d[k]);
  return { nome: "Ficha técnica", cabecalho: ["Código", "Placa", "Descrição", "Categoria", ...ks.map(k => CAMPOS_FROTA[k][0])], larguras: [12, 11, 32, 20, ...ks.map(() => 20)],
    linhas: veiculos.map((v, i) => [v["CÓDIGO"], v.PLACA, v["DESCRIÇÃO"], v.CATEGORIA, ...ks.map(k => val(dados[i], k))]),
    formatos: Object.fromEntries(ks.flatMap((k, i) => (CAMPOS_FROTA[k][1] === "d" ? [[i + 4, "data"]] : []))) };
}

// Sugestão do dia: centros de custo e motoristas do dia anterior mais recente (até DIAS_SUGESTAO dias antes) em que o veículo
// (ou o cavalo, se estiver engatado: `veiculos` opcional) foi apontado; `ativ` = texto da atividade de cada centro (alinhadas a `obras`). `apontamentos` = linhas do servidor ({DATA, VEÍCULO, OBRAS "a; b", MOTORISTA}), em qualquer ordem.
// MOTORISTA do servidor ("A; B", ou um nome só nas linhas antigas) -> ["A", "B"], sem vazios nem repetidos; no máximo MAX_MOTORISTAS por veículo/dia
const MAX_MOTORISTAS = 5;
const listaMotoristas = t => [...new Set(String(t == null ? "" : t).split(";").map(s => s.trim()).filter(Boolean))];
const rotuloMotoristas = lista => (lista.length > 1 ? "Motoristas" : "Motorista");
// opções de um select de motorista: tira quem já foi escolhido em outro select do mesmo cartão (o próprio valor atual fica)
const opcoesMotorista = (nomes, escolhidos, atual) => nomes.filter(n => n === atual || !escolhidos.includes(n));
const DIAS_SUGESTAO = 45;
const _dia = d => Date.parse(d + "T00:00:00Z") / 864e5;
function sugestaoDoDia(veiculoId, dataISO, apontamentos, veiculos) {
  const v = (veiculos || []).find(x => x.ID === veiculoId), dv = dataVenda(v);
  if (dv && dataISO > dv) return null; // vendido: sem sugestão depois da venda
  const id = v && v["VINCULADO A"] ? v["VINCULADO A"] : veiculoId;
  let melhor = null;
  for (const a of apontamentos) {
    const raw = String(a.OBRAS || "").split(";").map(s => s.trim()), g = lerAtividadesFrota(a.ATIVIDADES, raw.length), obras = raw.filter(Boolean);
    if (a["VEÍCULO"] !== id || !obras.length || !(a.DATA < dataISO) || _dia(dataISO) - _dia(a.DATA) > DIAS_SUGESTAO || (melhor && a.DATA <= melhor.data)) continue;
    melhor = { obras, ativ: raw.map((o, i) => (o ? g[i] : null)).filter(x => x !== null), motoristas: listaMotoristas(a.MOTORISTA), data: a.DATA };
  }
  return melhor;
}
// meses (yyyy-mm) que cobrem os DIAS_SUGESTAO dias anteriores a dataISO, do mais recente ao mais antigo
const mesesParaSugestao = dataISO => [...new Set(Array.from({ length: DIAS_SUGESTAO }, (_, i) => new Date((_dia(dataISO) - 1 - i) * 864e5).toISOString().slice(0, 7)))];

// Continuidade: atividade em aberto = STATUS "A", INICIO e sem FIM; fica na linha do dia em que começou e pode ser encerrada até DIAS_ABERTA dias depois.
// Devolve as de dias ANTERIORES a dataISO (de `apontamentos`, qualquer ordem) com `dias` desde o início: noPrazo (dias <= DIAS_ABERTA) e vencidas (alerta).
// Veículo vendido antes de dataISO não entra (o dia da venda ainda entra); veículo desconhecido ou carreta vinculada também não.
const DIAS_ABERTA = 7;
function atividadesAbertas(dataISO, apontamentos, veiculos) {
  const S = v => String(v == null ? "" : v).trim(), porId = Object.fromEntries((veiculos || []).map(v => [v.ID, v])), vistos = new Set(), r = { noPrazo: [], vencidas: [] };
  [...(apontamentos || [])].sort((a, b) => S(a.DATA).localeCompare(S(b.DATA))).forEach(a => {
    const d = S(a.DATA).slice(0, 10), v = porId[a["VEÍCULO"]], dv = v && dataVenda(v), k = d + "|" + a["VEÍCULO"];
    if (!v || v["VINCULADO A"] || !(d < dataISO) || S(a.STATUS) !== "A" || !S(a.INICIO) || S(a.FIM) || (dv && dataISO > dv) || vistos.has(k)) return;
    vistos.add(k);
    const dias = _dia(dataISO) - _dia(d);
    (dias > DIAS_ABERTA ? r.vencidas : r.noPrazo).push({ ...a, DATA: d, dias });
  });
  return r;
}

// ---- Resumo da frota no dia (aba RESUMO): onde está cada veículo, em Pesados / Equipamentos / Leves ----
const ST_OPER = "EM OPERAÇÃO", ST_PARADO = "PARADO", ST_MANUT = "MANUTENÇÃO";
const _GRUPO = { "cavalo mecânico": "PESADOS", "carreta": "PESADOS", "caminhão": "PESADOS", "caminhão munck": "PESADOS", "veículo leve": "LEVES" };
const grupoFrota = cat => _GRUPO[String(cat || "").trim().toLowerCase()] || "EQUIPAMENTOS"; // Carreta só aparece sozinha (sem cavalo) em PESADOS
// Tipo de motorista: pesados (cavalo, carreta, caminhão, munck) pedem PROFISSIONAL; o resto, LEVE. Tipo vazio ou desconhecido conta como LEVE.
const tipoMotoristaPara = cat => (grupoFrota(cat) === "PESADOS" ? "PROFISSIONAL" : "LEVE");
const tipoMotorista = m => (m && m.TIPO === "PROFISSIONAL" ? "PROFISSIONAL" : "LEVE");
// Dois grupos [{tipo, motoristas}] com o tipo preferido primeiro; a ordem dentro de cada grupo é a da lista recebida.
const ordenarMotoristas = (lista, tipoPreferido) => ["PROFISSIONAL", "LEVE"].sort((a, b) => (b === tipoPreferido) - (a === tipoPreferido)).map(tipo => ({ tipo, motoristas: lista.filter(m => tipoMotorista(m) === tipo) }));
const _ORD_ST = { [ST_OPER]: 0, [ST_PARADO]: 1, [ST_MANUT]: 2, [SEM_APONTAMENTO]: 3 };
const _ddmm = d => String(d).slice(8, 10) + "/" + String(d).slice(5, 7);
const _nomeV = v => [v["CÓDIGO"], v.PLACA].filter(Boolean).join(" · ");
// linhasDoDia: getFrotaDia(dia). Ativos + vendidos até a data da venda; vinculados vão junto do cavalo ("carreta").
function resumoFrotaDia(veiculos, linhasDoDia, dia, anteriores = []) {
  const ab = atividadesAbertas(dia, anteriores, veiculos), alertaDe = id => [...ab.noPrazo.filter(a => a["VEÍCULO"] === id).map(a => "Em andamento desde " + _ddmm(a.DATA) + " às " + String(a.INICIO).trim()),
    ...ab.vencidas.filter(a => a["VEÍCULO"] === id).map(a => "Em andamento (aberta há " + a.dias + " dias)")].join(" · ");
  const grupos = { PESADOS: [], EQUIPAMENTOS: [], LEVES: [] };
  const totais = { total: 0, [ST_OPER]: 0, [ST_PARADO]: 0, [ST_MANUT]: 0, [SEM_APONTAMENTO]: 0 };
  const linha = Object.fromEntries(linhasDoDia.map(l => [l["VEÍCULO"], l]));
  veiculos.filter(v => !v["VINCULADO A"] && v.ATIVO !== "NÃO" && (v.ATIVO !== "VENDIDO" || dataVenda(v) >= dia)).forEach(v => {
    const l = linha[v.ID], raw = l ? String(l.OBRAS || "").split(";").map(s => s.trim()) : [], g = l ? lerAtividadesFrota(l.ATIVIDADES, raw.length) : [];
    const centros = raw.map((c, i) => (c ? { centro: c, atividade: g[i] } : null)).filter(Boolean), cs = centros.map(c => c.centro.toUpperCase()).join("|");
    const status = !centros.length ? SEM_APONTAMENTO : cs.includes("MANUTENÇÃO") ? ST_MANUT : /PÁTIO|PARADO/.test(cs) ? ST_PARADO : ST_OPER;
    const carreta = veiculos.filter(x => x["VINCULADO A"] === v.ID && x.ATIVO !== "NÃO").map(x => x.PLACA || x["CÓDIGO"]).join(", ");
    grupos[grupoFrota(v.CATEGORIA)].push({ id: v.ID, foto: v.FOTO || "", nome: _nomeV(v), descricao: v["DESCRIÇÃO"] || "", carreta, motorista: l ? listaMotoristas(l.MOTORISTA).join(", ") : "", centros, local: l ? l.LOCAL || "" : "", obs: l ? l["OBSERVAÇÃO"] || "" : "", alerta: alertaDe(v.ID), vencida: ab.vencidas.some(a => a["VEÍCULO"] === v.ID), status });
    totais.total++; totais[status]++;
  });
  Object.values(grupos).forEach(a => a.sort((x, y) => _ORD_ST[x.status] - _ORD_ST[y.status] || x.nome.localeCompare(y.nome, "pt-BR", { numeric: true })));
  return { grupos, totais };
}

// ---- Exportação por período e veículos (aba EXPORTAR): dados brutos para filtrar no Excel; o rateio em R$ fica no RATEIO ----
const _ROT_GRUPO = { PESADOS: "Pesados", EQUIPAMENTOS: "Equipamentos", LEVES: "Leves" }, _ORD_GRUPO = ["PESADOS", "EQUIPAMENTOS", "LEVES"];
// idsSelecionados: IDs dos veículos (qualquer situação). Carreta vinculada usa as linhas do cavalo nos dias, rotuladas com a carreta.
function abasExportacao(veiculos, apontamentos, custos, de, ate, idsSelecionados) {
  const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v])), sel = new Set(idsSelecionados.map(String));
  const noPeriodo = x => String(x.DATA).slice(0, 10) >= de && String(x.DATA).slice(0, 10) <= ate;
  const ordCod = (a, b) => String(a["CÓDIGO"] || a.PLACA).localeCompare(String(b["CÓDIGO"] || b.PLACA), "pt-BR", { numeric: true });
  const vs = veiculos.filter(v => sel.has(String(v.ID))).sort((a, b) => _ORD_GRUPO.indexOf(grupoFrota(a.CATEGORIA)) - _ORD_GRUPO.indexOf(grupoFrota(b.CATEGORIA)) || ordCod(a, b));
  const doCavalo = v => { for (let i = 0; i < 5 && v["VINCULADO A"] && porId[v["VINCULADO A"]]; i++) v = porId[v["VINCULADO A"]]; return v; };
  const dias = {}; // id do veículo -> data -> linhas do servidor
  apontamentos.filter(noPeriodo).forEach(a => ((dias[a["VEÍCULO"]] ||= {})[String(a.DATA).slice(0, 10)] ||= []).push(a));
  const un = l => [...new Set(l.map(x => String(x || "").trim()).filter(Boolean))].join(" / ");
  const ap = []; // uma linha por veículo x dia x centro
  vs.forEach(v => Object.entries(dias[String(doCavalo(v).ID)] || {}).forEach(([data, rows]) => {
    const cs = []; // centros do dia sem repetir, com as atividades de cada um (alinhadas a OBRAS em cada linha)
    rows.forEach(a => { const g = lerAtividadesFrota(a.ATIVIDADES); String(a.OBRAS || "").split(";").forEach((o, i) => {
      o = o.trim(); if (!o) return;
      const c = cs.find(x => x.centro === o) || (cs.push({ centro: o, ativ: [] }), cs[cs.length - 1]);
      if (g[i] && !c.ativ.includes(g[i])) c.ativ.push(g[i]);
    }); });
    const mot = [...new Set(rows.flatMap(a => listaMotoristas(a.MOTORISTA)))].join(" / "), loc = un(rows.map(a => a.LOCAL)), obs = un(rows.map(a => a["OBSERVAÇÃO"]));
    cs.forEach(c => ap.push({ data, v, ...partesCentro(c.centro), centro: c.centro, ativ: c.ativ.join(" / "), fracao: 1 / cs.length, mot, loc, obs }));
  }));
  ap.sort((a, b) => a.data.localeCompare(b.data) || vs.indexOf(a.v) - vs.indexOf(b.v));
  const gr = v => _ROT_GRUPO[grupoFrota(v.CATEGORIA)];
  const porVC = new Map(); // veículo + centro -> dias
  ap.forEach(a => { const k = a.v.ID + "|" + a.centro; porVC.set(k, { ...(porVC.get(k) || { a, dias: 0 }), dias: (porVC.get(k)?.dias || 0) + a.fracao }); });
  const totalV = {}; porVC.forEach(x => { totalV[x.a.v.ID] = (totalV[x.a.v.ID] || 0) + x.dias; });
  const dc = [...porVC.values()].sort((x, y) => vs.indexOf(x.a.v) - vs.indexOf(y.a.v) || x.a.centro.localeCompare(y.a.centro, "pt-BR"));
  const cu = custos.filter(c => noPeriodo(c) && sel.has(String(c["VEÍCULO"]))).sort((a, b) => String(a.DATA).localeCompare(String(b.DATA)));
  return [
    { nome: "Apontamentos", cabecalho: ["Data", "Grupo", "Código veículo", "Placa", "Descrição", "Motorista", "Local", "Código", "Centro de custo / Obra", "Etapa", "Atividades", "Fração do dia", "Observação"],
      larguras: [12, 14, 12, 11, 32, 26, 26, 16, 28, 24, 44, 10, 36], formatos: { 0: "data", 11: "num1" },
      linhas: ap.map(a => [a.data, gr(a.v), a.v["CÓDIGO"], a.v.PLACA, a.v["DESCRIÇÃO"], a.mot, a.loc, a.codigo, a.obra, a.etapa, a.ativ, a.fracao, a.obs]) },
    { nome: "Dias por centro de custo", cabecalho: ["Grupo", "Código veículo", "Placa", "Descrição", "Código", "Centro de custo / Obra", "Etapa", "Dias", "% do veículo"], larguras: [14, 12, 11, 32, 16, 28, 24, 8, 12],
      linhas: dc.map(({ a, dias: d }) => [gr(a.v), a.v["CÓDIGO"], a.v.PLACA, a.v["DESCRIÇÃO"], a.codigo, a.obra, a.etapa, d, d / totalV[a.v.ID]]), formatos: { 7: "num1", 8: "pct" },
      totais: ["TOTAL", "", "", "", "", "", "", dc.reduce((s, x) => s + x.dias, 0), ""] },
    { nome: "Custos", cabecalho: ["Data", "Código veículo", "Placa", "Tipo", "Descrição", "Valor"], larguras: [12, 12, 11, 22, 40, 15], formatos: { 0: "data", 5: "moeda" },
      linhas: cu.map(c => [String(c.DATA).slice(0, 10), porId[c["VEÍCULO"]]?.["CÓDIGO"] ?? c["VEÍCULO"], porId[c["VEÍCULO"]]?.PLACA || "", c.TIPO, c["DESCRIÇÃO"], Number(c.VALOR) || 0]),
      totais: ["TOTAL", "", "", "", "", _r2(cu.reduce((s, c) => s + (Number(c.VALOR) || 0), 0))] },
    { nome: "Veículos", cabecalho: ["Grupo", "Código", "Placa", "Descrição", "Categoria", "Empresa", "Situação"], larguras: [14, 12, 11, 32, 20, 20, 10],
      linhas: vs.map(v => [gr(v), v["CÓDIGO"], v.PLACA, v["DESCRIÇÃO"], v.CATEGORIA, v.EMPRESA, SITUACAO[v.ATIVO] || "Ativo"]) },
  ];
}

function lerDetalhesFrota(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  try { const o = JSON.parse(raw); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch (e) { return {}; }
}
const _identVeic = v => (!v ? "" : [v.PLACA || v["CÓDIGO"], v["DESCRIÇÃO"]].filter(Boolean).join(" · "));
const _temManut = obras => String(obras || "").split(";").some(x => x.trim().toUpperCase() === ST_MANUT);

function gerarRelatorioFrotaDia(dataISO, { veiculos = [], apontamentosDia = [], apontamentosHist = [], custosDia = [], solicitacoesDia = [], usuario = "", empresa = "ARN" } = {}) {
  const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v]));
  const colaboradores = [...new Set(apontamentosDia.flatMap(a => listaMotoristas(a.MOTORISTA)))].join(", ");
  const atividades = [], indisponiveis = [], ocorrencias = [];
  const histPorV = {};
  apontamentosHist.forEach(a => { const k = String(a["VEÍCULO"]); (histPorV[k] ||= []).push(a); });
  Object.values(histPorV).forEach(l => l.sort((a, b) => String(a.DATA).localeCompare(String(b.DATA))));

  let liberados = 0;
  apontamentosDia.forEach(a => {
    const id = String(a["VEÍCULO"]), v = porId[id], nomeV = _identVeic(v) || id;
    const obs = String(a["OBSERVAÇÃO"] || "").trim(), loc = String(a.LOCAL || "").trim(), mot = listaMotoristas(a.MOTORISTA).join(", ");
    const det = lerDetalhesFrota(a.DETALHES), ats = lerAtividadesFrota(a.ATIVIDADES);
    if (det.ocorrencia || det.acao) {
      ocorrencias.push({ descricao: (nomeV ? nomeV + ": " : "") + (det.ocorrencia || "Ocorrência"), acao: det.acao || "" });
    }
    const obras = String(a.OBRAS || "").split(";").map(x => x.trim()).filter(Boolean);
    const manut = obras.some(o => o.toUpperCase() === ST_MANUT);
    const prevRows = (histPorV[id] || []).filter(x => String(x.DATA) < dataISO);
    const ant = prevRows[prevRows.length - 1];
    if (!manut && ant && _temManut(ant.OBRAS)) liberados++;

    obras.forEach((ob, idx) => {
      const up = ob.toUpperCase(), atv = String(ats[idx] || "").trim();
      if (up === ST_MANUT) {
        let dataParada = dataISO;
        for (let i = prevRows.length - 1; i >= 0 && _temManut(prevRows[i].OBRAS); i--) dataParada = prevRows[i].DATA;
        const cManut = custosDia.filter(c => String(c["VEÍCULO"]) === id && /manuten/i.test(String(c.TIPO || ""))).map(c => c["DESCRIÇÃO"]).filter(Boolean).join("; ");
        indisponiveis.push({ veiculo: nomeV, motivo: [atv, obs, cManut].filter(Boolean).join(" — ") || "Manutenção", dataParada, previsao: det.previsao || "", responsavel: mot || usuario });
        return;
      }
      if (up === PATIO && !atv && !obs) return;
      const desc = [ob, loc, atv, obs].filter(Boolean).join(" — ");
      atividades.push({ horario: det.horario || "", veiculo: nomeV, descricao: desc, executante: mot, status: ["C", "A", "P"].includes(det.status) ? det.status : "C" });
    });
  });

  const solicitacoes = solicitacoesDia.length
    ? solicitacoesDia.map(s => ({ material: String(s.MATERIAL || "").trim(), veiculo: _identVeic(porId[String(s["VEÍCULO"])]) || "Frota geral", numero: String(s.NUMERO || "").trim(), prioridade: s.PRIORIDADE || "média", status: s.STATUS || "Solicitado" }))
    : custosDia.filter(c => /manuten|pneu/i.test(String(c.TIPO || ""))).map(c => ({
        material: String(c["DESCRIÇÃO"] || c.TIPO || "").trim(), veiculo: _identVeic(porId[String(c["VEÍCULO"])]) || "", numero: "", prioridade: "média", status: "Solicitado",
      }));
  const pendencias = [
    ...atividades.filter(a => a.status === "A" || a.status === "P").map(a => ({ atividade: a.veiculo + ": " + a.descricao, responsavel: a.executante, prazo: "", prioridade: a.status === "P" ? "alta" : "média" })),
    ...indisponiveis.map(i => ({ atividade: "Liberação " + i.veiculo + (i.motivo ? " (" + i.motivo + ")" : ""), responsavel: i.responsavel, prazo: i.previsao || "", prioridade: "alta" })),
    ...solicitacoes.filter(s => (s.prioridade === "alta" || s.prioridade === "urgente") && !/conclu|entreg/i.test(s.status || "")).map(s => ({ atividade: "Solicitação " + s.material + (s.veiculo ? " (" + s.veiculo + ")" : ""), responsavel: usuario || "", prazo: "", prioridade: s.prioridade })),
  ];
  const temFoto = apontamentosDia.some(a => _tem((porId[String(a["VEÍCULO"])] || {}).FOTO));
  return {
    data: dataISO, empresa: empresa || "ARN", responsavel: usuario || "", colaboradores,
    atividades, indisponiveis, semIndisponibilidade: indisponiveis.length === 0,
    solicitacoes, semSolicitacoes: solicitacoes.length === 0,
    ocorrencias, pendencias, liberados,
    fotosStatus: temFoto ? "Enviados ao grupo" : "Não se aplica", visto: "",
  };
}

function resumoRelatorioFrota(rel) {
  const ats = Array.isArray(rel && rel.atividades) ? rel.atividades : [];
  const ind = Array.isArray(rel && rel.indisponiveis) ? rel.indisponiveis : [];
  return {
    total: ats.length,
    concluidas: ats.filter(a => a.status === "C").length,
    andamento: ats.filter(a => a.status === "A").length,
    pendentes: ats.filter(a => a.status === "P").length,
    indisponiveis: ind.length,
    liberados: Number(rel && rel.liberados) || 0,
  };
}

const _RF_CSS = `@page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}
body{margin:0;font:10px/1.3 Arial,Helvetica,sans-serif;color:#111;background:#d9dde2;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{position:sticky;top:0;background:#1f2933;color:#fff;padding:8px 12px;display:flex;gap:10px;align-items:center;font-size:13px}.bar button{font:inherit;padding:6px 14px;cursor:pointer}
.pg{width:210mm;margin:10px auto;padding:10mm;background:#fff;box-shadow:0 1px 6px #0004}.pg+.pg{break-before:page}
.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1f3a5f;padding-bottom:4px;margin-bottom:8px}
.top h1{margin:0;font-size:14px;color:#1f3a5f}.top small{color:#555;font-size:9px}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;margin-bottom:8px;font-size:10px}.meta .full{grid-column:1/-1}.meta div{border-bottom:1px solid #bbb;padding:2px 0}
h2{margin:10px 0 3px;font-size:11px;color:#1f3a5f;text-transform:uppercase;border-left:3px solid #1f3a5f;padding-left:6px}
.sub{margin:0 0 4px;font-size:9px;color:#444}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:4px}th,td{border:1px solid #333;padding:3px 5px;vertical-align:middle;overflow-wrap:anywhere}
th{background:#e8eef5;font-size:9px;text-align:left}td{height:6.5mm;font-size:9.5px}.c{text-align:center}
.leg{font-size:9px;color:#333;margin:3px 0 6px;display:flex;gap:14px;flex-wrap:wrap;align-items:center}
.chk{display:inline-flex;align-items:center;gap:4px}.box{width:11px;height:11px;border:1px solid #000;display:inline-flex;align-items:center;justify-content:center;font-size:9px;line-height:1}
.res td{text-align:center;font-size:13px;font-weight:bold;height:9mm}.res th{text-align:center}
.ass{margin-top:16mm;display:grid;grid-template-columns:1fr 1fr;gap:18mm;text-align:center;font-size:10px}.ass div{border-top:1px solid #000;padding-top:3px}
@media print{body{background:#fff}.bar{display:none}.pg{margin:0;padding:0;width:auto;box-shadow:none}}`;
const _rfE = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const _rfD = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : iso || "");
function htmlRelatorioFrota(rel) {
  const r = rel || {}, res = resumoRelatorioFrota(r);
  const pad = (arr, min, fn) => Array.from({ length: Math.max(min, (arr || []).length) }, (_, i) => fn((arr && arr[i]) || {}));
  const chk = (on, rot) => `<span class="chk"><span class="box">${on ? "✓" : ""}</span> ${rot}</span>`;
  const dataBr = _rfD(r.data);
  const ats = pad(r.atividades, 8, a => `<tr><td class="c">${_rfE(a.horario)}</td><td>${_rfE(a.veiculo)}</td><td>${_rfE(a.descricao)}</td><td>${_rfE(a.executante)}</td><td class="c"><b>${_rfE(a.status)}</b></td></tr>`).join("");
  const ind = pad(r.indisponiveis, 3, i => `<tr><td>${_rfE(i.veiculo)}</td><td>${_rfE(i.motivo)}</td><td class="c">${_rfE(_rfD(i.dataParada))}</td><td class="c">${_rfE(_rfD(i.previsao))}</td><td>${_rfE(i.responsavel)}</td></tr>`).join("");
  const sol = pad(r.solicitacoes, 3, s => `<tr><td>${_rfE(s.material)}</td><td>${_rfE(s.veiculo)}</td><td class="c">${_rfE(s.numero)}</td><td class="c">${_rfE(s.prioridade)}</td><td class="c">${_rfE(s.status)}</td></tr>`).join("");
  const oco = pad(r.ocorrencias, 3, o => `<tr><td>${_rfE(o.descricao)}</td><td>${_rfE(o.acao)}</td></tr>`).join("");
  const pen = pad(r.pendencias, 4, p => `<tr><td>${_rfE(p.atividade)}</td><td>${_rfE(p.responsavel)}</td><td class="c">${_rfE(_rfD(p.prazo))}</td><td class="c">${_rfE(p.prioridade)}</td></tr>`).join("");
  const css = _RF_CSS;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relatório Diário Frotas ${_rfE(dataBr)}</title><style>${css}</style></head><body>
<div class="bar"><button onclick="print()">Imprimir / Salvar PDF</button><span>A4 retrato (2 páginas) · no diálogo de impressão escolha "Salvar como PDF"</span></div>
<section class="pg">
  <div class="top"><div><h1>RELATÓRIO DIÁRIO DE ATIVIDADES – FROTAS</h1><small>Formulário de registro operacional</small></div><small>1 de 2</small></div>
  <div class="meta">
    <div><b>Data:</b> ${_rfE(dataBr)}</div><div><b>Responsável pelo relatório:</b> ${_rfE(r.responsavel)}</div>
    <div class="full"><b>Colaboradores presentes:</b> ${_rfE(r.colaboradores)}</div>
  </div>
  <h2>1. ATIVIDADES REALIZADAS</h2>
  <p class="sub">Registrar o serviço executado, o equipamento, o responsável e a situação de cada atividade.</p>
  <table><colgroup><col style="width:14%"><col style="width:22%"><col><col style="width:17%"><col style="width:7%"></colgroup>
    <tr><th>Início / fim</th><th>Veículo / equipamento<br><small>Placa ou ID</small></th><th>Descrição detalhada da atividade</th><th>Executante</th><th class="c">Status</th></tr>${ats}
  </table>
  <div class="leg"><span>Status: <b>C</b> = Concluída &nbsp;|&nbsp; <b>A</b> = Em andamento &nbsp;|&nbsp; <b>P</b> = Pendente</span></div>
  <h2>2. VEÍCULOS E EQUIPAMENTOS INDISPONÍVEIS</h2>
  <table><colgroup><col style="width:22%"><col><col style="width:14%"><col style="width:15%"><col style="width:17%"></colgroup>
    <tr><th>Veículo / placa ou ID</th><th>Motivo da indisponibilidade</th><th class="c">Data da parada</th><th class="c">Previsão de liberação</th><th>Responsável</th></tr>${ind}
  </table>
  <div class="leg">${chk(r.semIndisponibilidade, "Não houve indisponibilidade a registrar.")}</div>
</section>
<section class="pg">
  <div class="top"><div><h1>RELATÓRIO DIÁRIO DE ATIVIDADES – FROTAS</h1><small>Formulário de registro operacional</small></div><small>2 de 2</small></div>
  <div class="meta" style="grid-template-columns:1fr 1fr 1fr">
    <div><b>Empresa:</b> ${_rfE(r.empresa)}</div><div><b>Data:</b> ${_rfE(dataBr)}</div><div><b>Responsável:</b> ${_rfE(r.responsavel)}</div>
  </div>
  <h2>3. SOLICITAÇÕES DE COMPRAS E SERVIÇOS</h2>
  <table><colgroup><col><col style="width:22%"><col style="width:14%"><col style="width:12%"><col style="width:14%"></colgroup>
    <tr><th>Material / serviço solicitado</th><th>Veículo / equipamento</th><th class="c">Nº solicitação</th><th class="c">Prioridade</th><th class="c">Status</th></tr>${sol}
  </table>
  <div class="leg"><span>Prioridade: baixa / média / alta / urgente.</span> ${chk(r.semSolicitacoes, "Sem solicitações no dia.")}</div>
  <h2>4. OCORRÊNCIAS E DIFICULDADES DO DIA</h2>
  <p class="sub">Registrar imprevistos, falta de materiais, atrasos, riscos e necessidade de apoio da gestão.</p>
  <table><colgroup><col style="width:55%"><col></colgroup><tr><th>Descrição da ocorrência / dificuldade</th><th>Ação tomada ou apoio necessário</th></tr>${oco}</table>
  <h2>5. PENDÊNCIAS E PROGRAMAÇÃO PARA O PRÓXIMO DIA</h2>
  <table><colgroup><col><col style="width:22%"><col style="width:14%"><col style="width:14%"></colgroup>
    <tr><th>Atividade / motivo da pendência</th><th>Responsável</th><th class="c">Prazo</th><th class="c">Prioridade</th></tr>${pen}
  </table>
  <h2>6. RESUMO DIÁRIO</h2>
  <table class="res">
    <tr><th>Atividades registradas</th><th>Concluídas</th><th>Em andamento</th><th>Pendentes</th><th>Equip. indisponíveis</th><th>Equip. liberados</th></tr>
    <tr><td>${res.total}</td><td>${res.concluidas}</td><td>${res.andamento}</td><td>${res.pendentes}</td><td>${res.indisponiveis}</td><td>${res.liberados}</td></tr>
  </table>
  <div class="leg"><b>Registros fotográficos:</b> ${chk(r.fotosStatus === "Enviados ao grupo", "Enviados ao grupo")} ${chk(r.fotosStatus === "Não se aplica", "Não se aplica")} ${chk(r.fotosStatus === "Pendentes", "Pendentes")}</div>
  <h2>7. VALIDAÇÃO</h2>
  <div class="ass">
    <div><b>${_rfE(r.responsavel || "")}</b>${r.responsavel ? "<br>" : ""}Responsável pelo preenchimento</div>
    <div><b>${_rfE(r.visto || "")}</b>${r.visto ? "<br>" : ""}Visto da supervisão</div>
  </div>
</section></body></html>`;
}

// ---- RDA – Relatório Diário de Atividades (Frotas): preenchimento automático + impressão ----
// Mesmas listas de RDA_PRIORIDADES / RDA_STATUS_SOL em Code.gs (teste/testar_frota_rda.js compara).
const RDA_PRIORIDADES = ["baixa", "média", "alta", "urgente"], RDA_STATUS_SOL = ["Solicitado", "Em cotação", "Comprado", "Entregue", "Cancelado"];
const _diaMais = (d, n) => new Date((_dia(d) + n) * 864e5).toISOString().slice(0, 10);
const _vazioRDA = { empresa: "RB", responsavel: "", colaboradores: "", semSolicitacoes: false, solicitacoes: [], ocorrencias: [], pendencias: [], fotos: {}, supervisao: "", existe: false };
// linhasDia: getFrotaDia(dia); anteriores: linhas de dias anteriores (só para achar a data da parada); manual: getRDA(dia).
// Automático: colaboradores, seções 1, 2 e 6. Manual (salvo no dia): empresa, seções 3 a 5, fotos e visto. Sugestão: pendência "Manutenção: ...".
function montarRDA(dataISO, { veiculos = [], linhasDia = [], anteriores = [], usuario = "", manual = null } = {}) {
  const m = { ..._vazioRDA, ...(manual || {}) }, porId = Object.fromEntries(veiculos.map(v => [v.ID, v]));
  const comDesc = v => [_nomeV(v), v["DESCRIÇÃO"]].filter(Boolean).join(" · "); // "CÓDIGO · PLACA · Descrição" (RDAs salvos só guardam o que o cadastro tinha: o nome é recalculado aqui)
  const nomeV = id => { const v = porId[id]; return v ? [comDesc(v) || id, ...veiculos.filter(x => x["VINCULADO A"] === id && x.ATIVO !== "NÃO").map(comDesc)].join(" + ") : id; };
  const ordem = (a, b) => nomeV(a["VEÍCULO"]).localeCompare(nomeV(b["VEÍCULO"]), "pt-BR", { numeric: true });
  const linhas = linhasDia.filter(l => l.DATA == null || String(l.DATA).slice(0, 10) === dataISO).sort(ordem), S = v => String(v == null ? "" : v).trim();
  const atividades = [], indisponiveis = [], pendSug = [];
  const textoAtiv = l => { const obras = S(l.OBRAS).split(";").map(S).filter(Boolean), g = lerAtividadesFrota(l.ATIVIDADES, S(l.OBRAS).split(";").length).filter(Boolean);
    return g.length ? [g.join("; "), obras.length ? "Obra: " + obras.join("; ") : "", S(l.LOCAL) ? "Fora de obra: " + S(l.LOCAL) : "", S(l["OBSERVAÇÃO"]) ? "Obs.: " + S(l["OBSERVAÇÃO"]) : ""].filter(Boolean).join(" — ") : ""; };
  linhas.forEach(l => {
    const obras = S(l.OBRAS).split(";").map(S).filter(Boolean), veic = nomeV(l["VEÍCULO"]), descricao = textoAtiv(l);
    if (descricao) {
      const ini = S(l.INICIO), fim = S(l.FIM), aberta = S(l.STATUS) === "A" && ini && !fim;
      atividades.push({ veiculo: veic, inicio: ini, fim, horario: S(l.FIM_DIA_SEGUINTE) === "SIM" && ini && fim ? ini + " → " + fim + " (+1)" : ini || fim ? (ini || "") + " – " + (fim || "") : "", fimDiaSeguinte: S(l.FIM_DIA_SEGUINTE) === "SIM", executante: listaMotoristas(l.MOTORISTA).join(", "), status: ["C", "A", "P"].includes(S(l.STATUS)) ? S(l.STATUS) : "",
        descricao: descricao + (aberta ? " (em andamento)" : "") });
    }
    if (S(l.INDISP_MOTIVO)) {
      const id = l["VEÍCULO"], dias = new Set(anteriores.filter(a => a["VEÍCULO"] === id && S(a.INDISP_MOTIVO)).map(a => String(a.DATA).slice(0, 10)));
      let parada = dataISO; // dias seguidos já indisponíveis: a parada é do primeiro deles
      for (let i = 0; i < 400 && dias.has(_diaMais(parada, -1)); i++) parada = _diaMais(parada, -1);
      indisponiveis.push({ veiculo: veic, motivo: S(l.INDISP_MOTIVO), dataParada: parada, previsao: S(l.INDISP_PREVISAO), responsavel: S(l.INDISP_RESP) || listaMotoristas(l.MOTORISTA).join(", ") });
    }
    if (obras.some(o => o.toUpperCase() === ST_MANUT)) pendSug.push({ atividade: "Manutenção: " + veic + ", prazo a definir", responsavel: "", prazo: "", prioridade: "média" });
  });
  // continuidade: o que terminou hoje mas começou antes (continuação) e o que segue aberto além do prazo (alerta)
  anteriores.filter(a => S(a.DATA).slice(0, 10) < dataISO && S(a.STATUS) === "C" && S(a.INICIO) && S(a.FIM) && S(a.DATA_FIM) === dataISO && textoAtiv(a)).sort(ordem).forEach(a => {
    atividades.push({ veiculo: nomeV(a["VEÍCULO"]), inicio: S(a.INICIO), fim: S(a.FIM), horario: "continuação de " + _ddmm(S(a.DATA)) + ", início " + S(a.INICIO) + " → fim " + S(a.FIM), fimDiaSeguinte: true,
      executante: listaMotoristas(a.MOTORISTA).join(", "), status: "C", descricao: textoAtiv(a) });
  });
  atividadesAbertas(dataISO, anteriores, veiculos).vencidas.filter(textoAtiv).sort(ordem).forEach(a => {
    atividades.push({ veiculo: nomeV(a["VEÍCULO"]), inicio: S(a.INICIO), fim: "", horario: "desde " + _ddmm(a.DATA) + ", " + S(a.INICIO) + " –", fimDiaSeguinte: false, executante: listaMotoristas(a.MOTORISTA).join(", "), status: "A",
      descricao: textoAtiv(a) + " — Em andamento (aberta há " + a.dias + " dias)" });
  });
  const ativo = id => { const v = porId[id]; return !!v && v.ATIVO !== "NÃO" && v.ATIVO !== "VENDIDO"; };
  const liberados = linhas.filter(l => ativo(l["VEÍCULO"]) && !S(l.INDISP_MOTIVO)).length;
  const cont = st => atividades.filter(a => a.status === st).length;
  const colab = [...new Set(linhas.flatMap(l => listaMotoristas(l.MOTORISTA)))].join(", ");
  return {
    data: dataISO, empresa: m.empresa || "RB", responsavel: m.responsavel || usuario, colaboradores: m.existe && m.colaboradores ? m.colaboradores : colab,
    atividades, indisponiveis, semIndisponibilidade: !indisponiveis.length,
    solicitacoes: m.solicitacoes, semSolicitacoes: !!m.semSolicitacoes, ocorrencias: m.ocorrencias, pendencias: m.existe ? m.pendencias : pendSug,
    fotos: { enviados: !!m.fotos.enviados, naoSeAplica: !!m.fotos.naoSeAplica, pendentes: !!m.fotos.pendentes }, supervisao: m.supervisao || "",
    resumo: { registradas: atividades.length, concluidas: cont("C"), andamento: cont("A"), pendentes: cont("P"), indisponiveis: indisponiveis.length, liberados },
  };
}

// Seções 1 a 6 em cartões com barra numerada; cabeçalho nunca sozinho no fim da página.
const _RDA_CSS = `.sc{border:1.5px solid #1f3a5f;border-radius:4px;overflow:hidden;margin:0 0 5mm;break-inside:avoid;background:#fff}.sc .sh{margin:0;padding:4px 8px;background:#1f3a5f;color:#fff;font-size:10.5px;letter-spacing:.03em;border:0;break-after:avoid}.sc .sb{padding:5px 7px}.sc .sb table{margin:0 0 4px}.sc .leg{margin:4px 0 1px}h2{break-after:avoid}.sc.fx{break-inside:auto}tbody.oc,tr{break-inside:avoid}.ft{height:auto;padding:2mm 4px}.ft img{display:inline-block;vertical-align:top;width:35mm;height:25mm;object-fit:cover;margin-right:2mm;border:1px solid #999}`;
const _RDA_JPG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,45000}$/; // fotos das ocorrências vêm do nosso servidor; só JPEG válido entra no src
// HTML A4 para imprimir (abrir em janela nova, como a RIFA da Qualidade). Todo texto passa por _rfE.
function htmlRDA(d, cor) { // cor: destaque opcional (#rrggbb) das barras do cabeçalho
  const css = /^#[0-9a-f]{6}$/i.test(cor) ? `.sc .sh{background:${cor}}.top{border-color:${cor}}.top h1,h2{color:${cor}}h2{border-left-color:${cor}}` : "";
  d = d || {};
  const L = k => (Array.isArray(d[k]) ? d[k] : []), r = d.resumo || {}, f = d.fotos || {}, dataBr = _rfD(d.data);
  const chk = (on, rot) => `<span class="chk"><span class="box">${on ? "✓" : ""}</span> ${rot}</span>`;
  const tab = (cab, larg, linhas, vazio) => `<table><colgroup>${larg.map(w => `<col${w ? ` style="width:${w}%"` : ""}>`).join("")}</colgroup><tr>${cab.map(c => `<th>${c}</th>`).join("")}</tr>${
    linhas.length ? linhas.map(l => "<tr>" + l.map((c, i) => `<td${c[1] ? ' class="c"' : ""}>${_rfE(c[0])}</td>`).join("") + "</tr>").join("") : `<tr><td colspan="${cab.length}" class="c">${vazio}</td></tr>`}</table>`;
  const T = (v, c) => [v, c];
  const S = (n, tit, corpo, cls = "") => `<div class="sc${cls}"><h2 class="sh">${n} · ${tit}</h2><div class="sb">${corpo}</div></div>`;
  const ats = L("atividades").map(a => [T(a.horario, 1), T(a.veiculo), T(a.descricao), T(a.executante), T(a.status, 1)]);
  const ind = L("indisponiveis").map(i => [T(i.veiculo), T(i.motivo), T(_rfD(i.dataParada), 1), T(_rfD(i.previsao), 1), T(i.responsavel)]);
  const sol = L("solicitacoes").map(s => [T(s.material), T(s.veiculo), T(s.numero, 1), T(s.prioridade, 1), T(s.status, 1)]);
  const fotosDe = o => { const a = (d.fotosOcorrencias || {})[o.id]; return Array.isArray(a) ? a.map(x => x && x.foto).filter(x => typeof x === "string" && _RDA_JPG.test(x)).slice(0, 3) : []; };
  const ocFotos = L("ocorrencias").map(fotosDe);
  const ocTab = `<table><colgroup><col style="width:55%"><col></colgroup><thead><tr><th>Descrição da ocorrência / dificuldade</th><th>Ação tomada ou apoio necessário</th></tr></thead>${ // uma tbody por ocorrência: texto + fotos não se separam entre páginas
    ocFotos.length ? L("ocorrencias").map((o, i) => `<tbody class="oc"><tr><td>${_rfE(o.descricao)}</td><td>${_rfE(o.acao)}</td></tr>${ocFotos[i].length ? `<tr><td colspan="2" class="ft">${ocFotos[i].map(f => `<img src="${_rfE(f)}" alt="">`).join("")}</td></tr>` : ""}</tbody>`).join("") : '<tr><td colspan="2" class="c">Nenhum registro.</td></tr>'}</table>`;
  const pen = L("pendencias").map(p => [T(p.atividade), T(p.responsavel), T(_rfD(p.prazo), 1), T(p.prioridade, 1)]);
  const cab = n => `<div class="top"><div><h1>RELATÓRIO DIÁRIO DE ATIVIDADES – FROTAS</h1><small>Formulário de registro operacional</small></div><small>${n} de 2</small></div>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RDA Frotas ${_rfE(dataBr)}</title><style>${_RF_CSS}${_RDA_CSS}${css}</style></head><body>
<div class="bar"><button onclick="print()">Imprimir / Salvar PDF</button><span>A4 retrato · no diálogo de impressão escolha "Salvar como PDF"</span></div>
<section class="pg">${cab(1)}
  <div class="meta"><div><b>Data:</b> ${_rfE(dataBr)}</div><div><b>Responsável pelo relatório:</b> ${_rfE(d.responsavel)}</div>
    <div class="full"><b>Colaboradores presentes:</b> ${_rfE(d.colaboradores)}</div></div>
  ${S(1, "ATIVIDADES REALIZADAS", tab(["Início / fim", "Veículo / equipamento<br><small>Placa ou ID</small>", "Descrição detalhada da atividade", "Executante", "Status"], [14, 22, 0, 17, 7], ats, "Nenhuma atividade registrada no dia.") + `<div class="leg"><span>Status: <b>C</b> = Concluída &nbsp;|&nbsp; <b>A</b> = Em andamento &nbsp;|&nbsp; <b>P</b> = Pendente</span></div>`)}
  ${S(2, "VEÍCULOS E EQUIPAMENTOS INDISPONÍVEIS", tab(["Veículo / placa ou ID", "Motivo da indisponibilidade", "Data da parada", "Previsão de liberação", "Responsável"], [22, 0, 14, 15, 17], ind, "Nenhum registro.") + `<div class="leg">${chk(!ind.length, "Não houve indisponibilidade a registrar.")}</div>`)}
</section>
<section class="pg">${cab(2)}
  <div class="meta" style="grid-template-columns:1fr 1fr 1fr"><div><b>Empresa:</b> ${_rfE(d.empresa)}</div><div><b>Data:</b> ${_rfE(dataBr)}</div><div><b>Responsável:</b> ${_rfE(d.responsavel)}</div></div>
  ${S(3, "SOLICITAÇÕES DE COMPRAS E SERVIÇOS", tab(["Material / serviço solicitado", "Veículo / equipamento", "Nº solicitação", "Prioridade", "Status"], [0, 22, 14, 12, 14], sol, "Nenhum registro.") + `<div class="leg"><span>Prioridade: baixa / média / alta / urgente.</span> ${chk(d.semSolicitacoes, "Sem solicitações no dia.")}</div>`)}
  ${S(4, "OCORRÊNCIAS E DIFICULDADES DO DIA", ocTab, ocFotos.some(x => x.length) ? " fx" : "")}
  ${S(5, "PENDÊNCIAS E PROGRAMAÇÃO PARA O PRÓXIMO DIA", tab(["Atividade / motivo da pendência", "Responsável", "Prazo", "Prioridade"], [0, 22, 14, 14], pen, "Nenhum registro."))}
  ${S(6, "RESUMO DIÁRIO", `<table class="res"><tr><th>Atividades registradas</th><th>Concluídas</th><th>Em andamento</th><th>Pendentes</th><th>Equip. indisponíveis</th><th>Equip. liberados</th></tr>
    <tr>${["registradas", "concluidas", "andamento", "pendentes", "indisponiveis", "liberados"].map(k => `<td>${_rfE(r[k] || 0)}</td>`).join("")}</tr></table>
  <div class="leg"><b>Registros fotográficos:</b> ${chk(f.enviados, "Enviados ao grupo")} ${chk(f.naoSeAplica, "Não se aplica")} ${chk(f.pendentes, "Pendentes")}</div>`)}
  <h2>7. VALIDAÇÃO</h2>
  <div class="ass"><div><b>${_rfE(d.responsavel)}</b>${d.responsavel ? "<br>" : ""}Responsável pelo preenchimento</div><div><b>${_rfE(d.supervisao)}</b>${d.supervisao ? "<br>" : ""}Visto da supervisão</div></div>
</section></body></html>`;
}

// Carregamento visível: conta as chamadas em andamento; `mostrar` só dispara se a espera passar de `atraso` ms e `esconder` quando a última termina.
function criarCarga(mostrar, esconder, atraso = 250, agendar = setTimeout, cancelar = clearTimeout) {
  let n = 0, t = null, visivel = false;
  return {
    inicio() { if (n++ === 0) t = agendar(() => { t = null; visivel = true; mostrar(); }, atraso); },
    fim() { if (n > 0 && --n === 0) { if (t != null) cancelar(t); t = null; if (visivel) { visivel = false; esconder(); } } },
    pendentes: () => n,
  };
}

// ---- Atividades do dia (coluna ATIV = JSON; as colunas antigas continuam sendo gravadas, derivadas) ----
// Atividade: {atividade, centros:[...], inicio, fim, fimDiaSeguinte, motoristas:[...], status, obs?, textos?}. Só atividade e centros são obrigatórios na prática.
// textos (opcional) = texto de cada centro, só para linha antiga com texto diferente por centro; sem ele, o texto da atividade vale para todos os seus centros.
// O rateio NÃO muda: o dia continua dividido igualmente entre a união dos centros. Horários são histórico.
const _S = v => String(v == null ? "" : v).trim();
function _normAtiv(a) {
  a = a && typeof a === "object" ? a : {};
  const centros = (Array.isArray(a.centros) ? a.centros : []).map(_S).filter(Boolean);
  const o = { atividade: _S(a.atividade), centros, inicio: _S(a.inicio), fim: _S(a.fim), fimDiaSeguinte: a.fimDiaSeguinte === true || a.fimDiaSeguinte === "SIM",
    motoristas: listaMotoristas((Array.isArray(a.motoristas) ? a.motoristas : []).join(";")), status: _S(a.status) };
  if (_S(a.obs)) o.obs = _S(a.obs);
  if (Array.isArray(a.textos) && a.textos.length === centros.length && centros.length > 1) o.textos = a.textos.map(_S);
  return o;
}
// Linha do servidor -> lista de atividades. Com ATIV, lê o JSON; sem ATIV (linha antiga), UMA atividade montada das colunas OBRAS/ATIVIDADES/MOTORISTA/INICIO/FIM/STATUS.
function atividadesDaLinha(l) {
  const s = _S(l && l.ATIV);
  if (s.startsWith("[")) { try { const a = JSON.parse(s); if (Array.isArray(a)) return a.map(_normAtiv); } catch (e) { /* JSON ruim: cai na leitura das colunas antigas */ } }
  const raw = String((l && l.OBRAS) || "").split(";").map(x => x.trim()), g = lerAtividadesFrota(l && l.ATIVIDADES, raw.length);
  const textos = raw.map((o, i) => (o ? g[i] : null)).filter(x => x !== null);
  return [_normAtiv({ atividade: [...new Set(textos.filter(Boolean))].join(", "), centros: raw.filter(Boolean), textos, inicio: l && l.INICIO, fim: l && l.FIM,
    fimDiaSeguinte: _S(l && l.FIM_DIA_SEGUINTE) === "SIM", motoristas: listaMotoristas(l && l.MOTORISTA), status: l && l.STATUS })];
}
// Atividades -> colunas antigas (mesma regra de frotaDerivar em Code.gs; teste/testar_frota_atividades.js compara as duas).
// OBRAS = união dos centros (ordem de aparição); MOTORISTA = união "a; b"; ATIVIDADES = JSON alinhado a OBRAS (centro repetido junta os textos);
// INICIO = menor início; FIM = maior fim (dia seguinte vale mais); STATUS = o da última atividade.
function derivarColunas(ativ) {
  const A = (ativ || []).map(_normAtiv), centros = [...new Set(A.flatMap(a => a.centros))];
  const textos = centros.map(c => [...new Set(A.flatMap(a => { const i = a.centros.indexOf(c), t = i < 0 ? "" : a.textos ? a.textos[i] : a.atividade; return t ? [t] : []; }))].join(", "));
  const topo = A.filter(a => a.fim).reduce((m, a) => (!m || (a.fimDiaSeguinte ? "1" : "0") + a.fim >= (m.fimDiaSeguinte ? "1" : "0") + m.fim ? a : m), null);
  let inicio = A.map(a => a.inicio).filter(Boolean).sort()[0] || "";
  if (topo && topo.fimDiaSeguinte && inicio && topo.fim >= inicio) inicio = topo.inicio || inicio; // senão o dia ficaria "termina no dia seguinte" com fim >= início
  return { OBRAS: centros.join("; "), MOTORISTA: [...new Set(A.flatMap(a => a.motoristas))].join("; "), ATIVIDADES: textos.some(Boolean) ? JSON.stringify(textos) : "",
    INICIO: inicio, FIM: topo ? topo.fim : "", FIM_DIA_SEGUINTE: topo && topo.fimDiaSeguinte ? "SIM" : "", STATUS: A.length ? A[A.length - 1].status : "" };
}

if (typeof module !== "undefined") module.exports = { atividadesDaLinha, derivarColunas, pendenciasVeiculo, resumoPendencias, abaPendencias, abasExportacao, lerAtividadesFrota, gravarAtividadesFrota, textoAtividades, partesCentro, aluguelDoMes, saldoAmortizar, mesQuitacao, rateioMes, arredondarRateio, resumoPorObra, abasRateio, SEM_APONTAMENTO, PATIO, TIPOS_CUSTO, CATEGORIAS_FROTA, CAMPOS_FROTA, camposDaCategoria, CAMPOS_VENDA, dataVenda, dadosDe, fatosVeiculo, sugestaoDoDia, mesesParaSugestao, MAX_MOTORISTAS, listaMotoristas, rotuloMotoristas, opcoesMotorista, DIAS_SUGESTAO, grupoFrota, tipoMotoristaPara, tipoMotorista, ordenarMotoristas, resumoFrotaDia, atividadesAbertas, DIAS_ABERTA, ST_OPER, ST_PARADO, ST_MANUT, lerDetalhesFrota, gerarRelatorioFrotaDia, resumoRelatorioFrota, htmlRelatorioFrota, RDA_PRIORIDADES, RDA_STATUS_SOL, montarRDA, htmlRDA, criarCarga };
