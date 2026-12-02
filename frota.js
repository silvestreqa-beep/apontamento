// Módulo Logística (frota): regras puras (aluguel imputado, rateio do mês, abas do Excel). Roda no navegador e no Node.
const SEM_APONTAMENTO = "SEM APONTAMENTO", PATIO = "PÁTIO / PARADO";
const TIPOS_CUSTO = ["Combustível", "Manutenção", "Pneus", "Seguro", "IPVA/Licenciamento", "Outros"];
const CATEGORIAS_FROTA = ["Cavalo mecânico", "Carreta", "Caminhão", "Caminhão munck", "Guindaste", "Empilhadeira", "Retroescavadeira", "Veículo leve", "Outro"];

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
  if (R <= 0 || (k !== null && k < 0)) return 0;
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
function rateioMes(veiculos, apontamentos, custos, mes) {
  const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v]));
  const dias = {}; // id -> data -> Set(obras)
  apontamentos.filter(a => String(a.DATA).startsWith(mes)).forEach(a => {
    const d = ((dias[a["VEÍCULO"]] ||= {})[a.DATA] ||= new Set());
    String(a.OBRAS || "").split(";").map(s => s.trim()).filter(Boolean).forEach(o => d.add(o));
  });
  const doCavalo = v => { for (let i = 0; i < 5 && v["VINCULADO A"] && porId[v["VINCULADO A"]]; i++) v = porId[v["VINCULADO A"]]; return v; };
  const saida = [];
  veiculos.forEach(v => {
    const al = aluguelDoMes(v, mes), cu = custos.filter(c => String(c.DATA).startsWith(mes) && String(c["VEÍCULO"]) === String(v.ID)).reduce((s, c) => s + (Number(c.VALOR) || 0), 0);
    if (!(al + cu > 0)) return;
    const porObra = {}; let total = 0;
    Object.values(dias[String(doCavalo(v).ID)] || {}).forEach(obras => {
      if (!obras.size) return;
      total++;
      obras.forEach(o => { porObra[o] = (porObra[o] || 0) + 1 / obras.size; });
    });
    const lista = total ? Object.entries(porObra).sort((a, b) => a[0].localeCompare(b[0], "pt-BR")) : [[SEM_APONTAMENTO, 0]];
    lista.forEach(([obra, d]) => {
      const fracao = total ? d / total : 1;
      saida.push({ veiculo: v.ID, obra, dias: d, fracao, aluguel: al * fracao, custos: cu * fracao, total: (al + cu) * fracao });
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

const _r2 = x => Math.round(x * 100) / 100;
const _soma = (l, c) => _r2(l.reduce((s, x) => s + x[c], 0));
// Abas do Excel para a controladoria (entrada de gerarXlsx)
function abasRateio(veiculos, apontamentos, custos, mes) {
  const porId = Object.fromEntries(veiculos.map(v => [String(v.ID), v]));
  const cod = id => (porId[id] ? porId[id]["CÓDIGO"] : id), pl = id => (porId[id] ? porId[id].PLACA : "");
  const mesAp = apontamentos.filter(a => String(a.DATA).startsWith(mes)), mesCu = custos.filter(c => String(c.DATA).startsWith(mes));
  const rat = arredondarRateio(rateioMes(veiculos, apontamentos, custos, mes));
  const obras = resumoPorObra(rat), totalGeral = _soma(obras, "total");
  const det = rat.map(l => ({ ...l, v: porId[l.veiculo] })).sort((a, b) => a.obra.localeCompare(b.obra, "pt-BR") || String(a.v["CÓDIGO"]).localeCompare(String(b.v["CÓDIGO"]), "pt-BR", { numeric: true }));
  return [
    { nome: "Resumo por Obra", cabecalho: ["Obra", "Aluguel imputado", "Custos", "Total", "% do total"], larguras: [28, 18, 16, 16, 12],
      linhas: obras.map(o => [o.obra, o.aluguel, o.custos, o.total, totalGeral ? o.total / totalGeral : 0]),
      formatos: { 1: "moeda", 2: "moeda", 3: "moeda", 4: "pct" }, totais: ["TOTAL", _soma(obras, "aluguel"), _soma(obras, "custos"), totalGeral, totalGeral ? 1 : 0] },
    { nome: "Rateio Detalhado", cabecalho: ["Obra", "Código", "Placa", "Descrição", "Categoria", "Empresa", "Dias", "%", "Aluguel", "Custos", "Total"],
      larguras: [28, 12, 11, 32, 20, 20, 8, 9, 15, 15, 15],
      linhas: det.map(l => [l.obra, l.v["CÓDIGO"], l.v.PLACA, l.v["DESCRIÇÃO"], l.v.CATEGORIA, l.v.EMPRESA, l.dias, l.fracao, l.aluguel, l.custos, l.total]),
      formatos: { 6: "num1", 7: "pct", 8: "moeda", 9: "moeda", 10: "moeda" }, totais: ["TOTAL", "", "", "", "", "", "", "", _soma(det, "aluguel"), _soma(det, "custos"), _soma(det, "total")] },
    { nome: "Veículos", cabecalho: ["Código", "Placa", "Descrição", "Categoria", "Empresa", "Ano", "Preço FIPE", "Valor aquisição", "Data aquisição", "Aluguel mensal", "Vinculado a", "Ativo", "Aluguel do mês", "Saldo a amortizar", "Quitação prevista", "Observações"],
      larguras: [12, 11, 32, 20, 20, 7, 15, 16, 14, 15, 12, 8, 15, 16, 16, 30],
      linhas: veiculos.map(v => [v["CÓDIGO"], v.PLACA, v["DESCRIÇÃO"], v.CATEGORIA, v.EMPRESA, v.ANO, v["PREÇO FIPE"], v["VALOR AQUISIÇÃO"], v["DATA AQUISIÇÃO"], v["ALUGUEL MENSAL"],
        v["VINCULADO A"] ? cod(v["VINCULADO A"]) : "", v.ATIVO === "NÃO" ? "NÃO" : "SIM", aluguelDoMes(v, mes), saldoAmortizar(v, mes), mesQuitacao(v), v["OBSERVAÇÕES"]]),
      formatos: { 6: "moeda", 7: "moeda", 8: "data", 9: "moeda", 12: "moeda", 13: "moeda" } },
    { nome: "Apontamentos", cabecalho: ["Data", "Código", "Placa", "Obras", "Motorista", "Observação"], larguras: [12, 12, 11, 40, 26, 36],
      linhas: mesAp.slice().sort((a, b) => a.DATA.localeCompare(b.DATA) || String(cod(a["VEÍCULO"])).localeCompare(String(cod(b["VEÍCULO"])), "pt-BR", { numeric: true }))
        .map(a => [a.DATA, cod(a["VEÍCULO"]), pl(a["VEÍCULO"]), a.OBRAS, a.MOTORISTA, a["OBSERVAÇÃO"]]), formatos: { 0: "data" } },
    { nome: "Custos", cabecalho: ["Data", "Código", "Placa", "Tipo", "Descrição", "Valor"], larguras: [12, 12, 11, 22, 40, 15],
      linhas: mesCu.slice().sort((a, b) => a.DATA.localeCompare(b.DATA)).map(c => [c.DATA, cod(c["VEÍCULO"]), pl(c["VEÍCULO"]), c.TIPO, c["DESCRIÇÃO"], Number(c.VALOR) || 0]),
      formatos: { 0: "data", 5: "moeda" }, totais: ["TOTAL", "", "", "", "", _r2(mesCu.reduce((s, c) => s + (Number(c.VALOR) || 0), 0))] },
  ];
}

if (typeof module !== "undefined") module.exports = { aluguelDoMes, saldoAmortizar, mesQuitacao, rateioMes, arredondarRateio, resumoPorObra, abasRateio, SEM_APONTAMENTO, PATIO, TIPOS_CUSTO, CATEGORIAS_FROTA };
