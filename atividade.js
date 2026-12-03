// Painel "O que a equipe fez" (ADMIN e visitante): regras puras. Roda no navegador e no Node (teste/testar_atividade.js).
// Cada item vem do servidor como {data "yyyy-MM-ddTHH:mm", usuario, perfil, modulo, acao, resumo}.
const PERFIL_ATIV = { APONTADOR: ["👤", "Apontador"], FROTAS: ["🚛", "Frotas"], QUALIDADE: ["🛡️", "Qualidade"], ENGENHARIA: ["📐", "Engenharia"], ADMIN: ["⭐", "Admin"] };
const perfilAtiv = p => PERFIL_ATIV[p] || ["👤", p || ""];
const plAtiv = (n, s, p) => n + " " + (n === 1 ? s : p);
const juntarAtiv = l => (l.length > 1 ? l.slice(0, -1).join(", ") + " e " + l[l.length - 1] : l[0] || "");
const unicosAtiv = (its, re) => [...new Set(its.map(i => (re.exec(i.resumo) || [])[1]).filter(Boolean))];

// ação -> frase que junta todos os itens dessa ação (já do mesmo usuário e módulo)
const FRASE_ATIV = {
  salvarDia: its => { const d = unicosAtiv(its, /(\d{2}\/\d{2})/); return d.length <= 3 && d.length ? "salvou " + juntarAtiv(d) : "salvou " + plAtiv(its.length, "apontamento", "apontamentos"); },
  salvarTabela: its => { const t = unicosAtiv(its, /cadastro de (.+)$/); return "atualizou cadastros" + (t.length ? " (" + t.join(", ") + ")" : ""); },
  setGrupoFuncao: its => plAtiv(its.length, "grupo de função ajustado", "grupos de função ajustados"),
  salvarFrotaDia: its => "apontou veículos em " + plAtiv(unicosAtiv(its, /em (\d{2}\/\d{2})$/).length || its.length, "dia", "dias"),
  salvarVeiculo: its => plAtiv(its.length, "veículo atualizado", "veículos atualizados"),
  salvarMotorista: its => plAtiv(its.length, "motorista salvo", "motoristas salvos"),
  salvarCusto: its => plAtiv(its.length, "custo", "custos"),
  salvarConcreto: its => {
    const m = its.reduce((s, i) => s + (parseFloat(((/lançou ([\d.,]+) m³/.exec(i.resumo) || [])[1] || "0").replace(/\./g, "").replace(",", ".")) || 0), 0);
    return "lançou " + (Math.round(m * 100) / 100 + "").replace(".", ",") + " m³ de concreto";
  },
  salvarInstrumento: its => plAtiv(its.length, "instrumento", "instrumentos"),
  salvarPeca: its => plAtiv(its.length, "peça", "peças"),
  salvarUsuario: its => plAtiv(its.length, "usuário salvo", "usuários salvos"),
  criarConvite: its => plAtiv(its.length, "convite criado", "convites criados"),
  aceitarConvite: () => "criou a própria conta",
  excluir: its => plAtiv(its.length, "exclusão", "exclusões"),
  importar: () => "importou dados",
};
const chaveAtiv = a => (/^excluir/.test(a) ? "excluir" : /^importar/.test(a) ? "importar" : a);

// Uma linha por pessoa (a mais recente primeiro) com os módulos: [{usuario, perfil, ultima, modulos: [{modulo, texto}]}]
function resumirAtividades(itens) {
  const pessoas = new Map();
  [...itens].sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0)).forEach(i => {
    const p = pessoas.get(i.usuario) || pessoas.set(i.usuario, { usuario: i.usuario, semNome: !!i.semNome, perfil: i.perfil, ultima: i.data, mods: new Map() }).get(i.usuario);
    const m = p.mods.get(i.modulo) || p.mods.set(i.modulo, new Map()).get(i.modulo), k = chaveAtiv(i.acao);
    (m.get(k) || m.set(k, []).get(k)).push(i);
  });
  return [...pessoas.values()].map(p => ({ usuario: p.usuario, semNome: p.semNome, perfil: p.perfil, ultima: p.ultima,
    modulos: [...p.mods].map(([modulo, acoes]) => ({ modulo, texto: [...acoes].map(([k, its]) => (FRASE_ATIV[k] || (x => plAtiv(x.length, "ação", "ações")))(its)).join(" · ") })) }));
}

// Selos dos cartões: Cadastros e Usuários contam no Apontamento. porModulo = {Logística: 3, ...}
function selosAtiv(porModulo) {
  const s = {};
  Object.entries(porModulo || {}).forEach(([m, n]) => { const k = m === "Cadastros" || m === "Usuários" ? "Apontamento" : m; s[k] = (s[k] || 0) + n; });
  return s;
}

// Para o "Ver tudo": itens (já do mais novo ao mais velho) agrupados por dia [{dia "yyyy-MM-dd", itens}]
function agruparPorDia(itens) {
  const d = new Map();
  itens.forEach(i => { const k = i.data.slice(0, 10); (d.get(k) || d.set(k, []).get(k)).push(i); });
  return [...d].map(([dia, its]) => ({ dia, itens: its }));
}

if (typeof module !== "undefined") module.exports = { resumirAtividades, selosAtiv, agruparPorDia, perfilAtiv };
